// Postgres storage for the store (used on Netlify, see netlify/functions/app.mjs).
//
// Every record is one row of the `records` table (netlify/database/migrations): its kind (user, session,
// tournament, registration, solo), its id and its data as JSON. A request runs like this, in one transaction:
//   1. Requests that change things (anything but GET) take a lock first, so they run one at a time. That keeps
//      sign-ups from overwriting each other or slipping past the player cap.
//   2. Load every record into the store, run the app as usual, then write back only the records that changed
//      (and delete the ones that went away).
// A GET that turns out to change something (rare) is rolled back and run again with the lock.
const store = require('./store');

const KINDS = { user: 'users', tournament: 'tournaments', registration: 'registrations', solo: 'solos' };
const LOCK = 727001; // any fixed number: the app's write lock

// Every record as kind → id → JSON text, for spotting what changed.
function flatten(d) {
  const out = new Map();
  Object.entries(KINDS).forEach(([kind, key]) => d[key].forEach((x) => out.set(kind + '\u0000' + x.id, JSON.stringify(x))));
  Object.entries(d.sessions).forEach(([token, uid]) => out.set('session\u0000' + token, JSON.stringify(uid)));
  return out;
}

async function load(client) {
  const { rows } = await client.query('SELECT kind, id, data::text AS data FROM records ORDER BY seq');
  const d = { users: [], sessions: {}, tournaments: [], registrations: [], solos: [] };
  rows.forEach((r) => {
    const data = JSON.parse(r.data); // as text, so every driver hands back the same thing
    if (r.kind === 'session') d.sessions[r.id] = data;
    else if (KINDS[r.kind]) d[KINDS[r.kind]].push(data);
  });
  return d;
}

async function write(client, before, after) {
  let n = 0;
  for (const [key, json] of after) {
    if (before.get(key) === json) continue;
    const [kind, id] = key.split('\u0000');
    await client.query('INSERT INTO records (kind, id, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (kind, id) DO UPDATE SET data = EXCLUDED.data', [kind, id, json]);
    n++;
  }
  for (const key of before.keys()) {
    if (after.has(key)) continue;
    const [kind, id] = key.split('\u0000');
    await client.query('DELETE FROM records WHERE kind = $1 AND id = $2', [kind, id]);
    n++;
  }
  return n;
}

// Runs fn() (one request) against the data in Postgres. `writes`: the request may change things.
// Calls are queued so only one request uses the store at a time in this process.
let queue = Promise.resolve();
function run(pool, writes, fn) {
  const go = () => attempt(pool, writes, fn).then((r) => (r.retry ? attempt(pool, true, fn) : r)).then((r) => r.value);
  const p = queue.then(go, go);
  queue = p.catch(() => {});
  return p;
}

async function attempt(pool, locked, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (locked) await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const d = await load(client);
    const before = flatten(d);
    store.replace(d);
    const value = await fn();
    const after = flatten(store.snapshot());
    const changed = [...after].some(([k, v]) => before.get(k) !== v) || [...before.keys()].some((k) => !after.has(k));
    if (changed && !locked) {
      await client.query('ROLLBACK');
      return { retry: true };
    }
    if (changed) await write(client, before, after);
    await client.query('COMMIT');
    return { value };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { run };
