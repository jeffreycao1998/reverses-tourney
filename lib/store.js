// The data store. Everything lives in one object (users, sessions, tournaments, registrations, solos) that the
// rest of the app reads and changes directly through the functions below.
//   - Locally (npm start / npm run dev) it's kept in data/db.json and saved on every change.
//   - On Netlify, lib/pgstore.js loads it from Postgres at the start of each request (useExternal() + replace())
//     and saves whatever changed at the end, in one transaction.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function empty() {
  return { users: [], sessions: {}, tournaments: [], registrations: [], solos: [] };
}

// Fix-ups for data saved by earlier versions.
function upgrade(d) {
  d.tournaments.forEach((t) => {
    if (t.partners === 'split') t.allowSolo = true; // solo sign-ups are always on when partners split up to play
    if (t.status === 'closed') t.status = 'open'; // registration can't be closed by hand any more; it closes after the date
  });
  return d;
}

let external = false;
let db = empty();
if (fs.existsSync(DB_FILE)) db = upgrade(Object.assign(empty(), JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))));

function save() {
  if (external) return; // saved by lib/pgstore.js at the end of the request
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// For lib/pgstore.js: stop saving to the file, and swap the data in and out around each request.
function useExternal() { external = true; db = empty(); }
const snapshot = () => db;
function replace(d) { db = upgrade(Object.assign(empty(), d)); }

const id = () => crypto.randomBytes(6).toString('hex');

function slugify(name) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'tournament';
  let slug = base, n = 2;
  while (db.tournaments.some((t) => t.slug === slug)) slug = base + '-' + n++;
  return slug;
}

// ---- users & sessions
const scrypt = (password, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))));

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + (await scrypt(password, salt)).toString('hex');
}
async function checkPassword(password, stored) {
  const [, saltHex, hashHex] = String(stored || 'scrypt$00$00').split('$');
  const got = await scrypt(password, Buffer.from(saltHex, 'hex'));
  const want = Buffer.from(hashHex, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const DUMMY_HASH = 'scrypt$' + '0'.repeat(32) + '$' + '0'.repeat(128);

function newSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = user.id;
  save();
  return token;
}

const findUserByEmail = (email) => db.users.find((u) => u.email === email.trim().toLowerCase()) || null;

// Returns a session token, or null if that email already has an account.
async function createAccount(name, email, password, gender = '') {
  email = email.trim().toLowerCase();
  let user = findUserByEmail(email);
  if (user && user.passwordHash) return null;
  const passwordHash = await hashPassword(password);
  if (!user) {
    user = { id: id(), email, name: '', createdAt: new Date().toISOString() };
    db.users.push(user);
  }
  user.name = name;
  user.gender = gender;
  user.passwordHash = passwordHash;
  return newSession(user);
}

// Returns a session token, or null if the email or password is wrong.
async function logIn(email, password) {
  const user = findUserByEmail(email);
  // Hash even when there's no such user, so the response time doesn't reveal which emails exist.
  const ok = await checkPassword(password, user && user.passwordHash ? user.passwordHash : DUMMY_HASH);
  return ok && user && user.passwordHash ? newSession(user) : null;
}

// Name and gender, used to fill in your own details when you sign up to play.
function updateAccount(user, { name, gender }) {
  user.name = name;
  user.gender = gender;
  save();
  return user;
}
const userName = (uid) => { const u = db.users.find((x) => x.id === uid); return u ? u.name || '' : ''; };

function userForToken(token) {
  const uid = token && db.sessions[token];
  return uid ? db.users.find((u) => u.id === uid) || null : null;
}
function signOut(token) {
  delete db.sessions[token];
  save();
}

// ---- tournaments
// A tournament is over once its date has passed (this computer's time zone). Sign-ups close then.
// The tournament has started once the first round is on.
const hasStarted = (t) => (t.rounds || []).length > 0;

function isPast(t) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return !!t.date && t.date < today;
}

// Every published tournament on the site (for the public leaderboard).
const publicTournaments = () => db.tournaments.filter((t) => t.status !== 'draft');

function tournamentsFor(userId) {
  return db.tournaments.filter((t) => t.ownerId === userId).sort((a, b) => (a.date < b.date ? 1 : -1));
}
const getTournament = (tid) => db.tournaments.find((t) => t.id === tid) || null;
const getTournamentBySlug = (slug) => db.tournaments.find((t) => t.slug === slug) || null;

function createTournament(ownerId, fields) {
  const t = Object.assign({ id: id(), ownerId, slug: slugify(fields.name), createdAt: new Date().toISOString() }, fields);
  db.tournaments.push(t);
  save();
  return t;
}
function updateTournament(t, fields) {
  Object.assign(t, fields);
  save();
  return t;
}

function deleteTournament(t) {
  db.tournaments = db.tournaments.filter((x) => x.id !== t.id);
  db.registrations = db.registrations.filter((r) => r.tournamentId !== t.id);
  db.solos = db.solos.filter((s) => s.tournamentId !== t.id);
  save();
}

// ---- registrations
// Confirmed vs waitlist is worked out from sign-up order, so removing a pair promotes the next one.
function registrationsFor(t) {
  const regs = db.registrations.filter((r) => r.tournamentId === t.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return regs.map((r, i) => Object.assign({}, r, {
    guyPaid: !!(r.guyPaid ?? r.paid), girlPaid: !!(r.girlPaid ?? r.paid),
    position: i + 1,
    confirmed: i < t.maxPairs,
    waitPos: i < t.maxPairs ? 0 : i - t.maxPairs + 1
  }));
}
function addRegistration(t, fields) {
  const r = Object.assign({ id: id(), tournamentId: t.id, guyPaid: false, girlPaid: false, createdAt: new Date().toISOString() }, fields);
  db.registrations.push(r);
  save();
  return registrationsFor(t).find((x) => x.id === r.id);
}
const getRegistration = (rid) => db.registrations.find((r) => r.id === rid) || null;
// Payment is tracked per player, since partners don't always pay together.
function setPaid(r, who, paid) {
  if (r.paid !== undefined) { r.guyPaid = r.girlPaid = !!r.paid; delete r.paid; }
  r[who + 'Paid'] = paid;
  save();
}
function removeRegistration(r) {
  db.registrations = db.registrations.filter((x) => x.id !== r.id);
  save();
}

// ---- people signing up on their own
// Each guy is paired with the girl who has been waiting longest (and vice versa). The new pair
// joins the list at the moment they're matched.
function solosFor(t) {
  return db.solos.filter((s) => s.tournamentId === t.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}
const getSolo = (sid) => db.solos.find((s) => s.id === sid) || null;

function addSolo(t, fields) {
  const now = new Date().toISOString();
  const partner = solosFor(t).find((s) => s.gender !== fields.gender);
  if (!partner) {
    const solo = Object.assign({ id: id(), tournamentId: t.id, paid: false, createdAt: now }, fields);
    db.solos.push(solo);
    save();
    return { solo };
  }
  db.solos = db.solos.filter((s) => s.id !== partner.id);
  const me = Object.assign({ paid: false }, fields);
  const [guy, girl] = fields.gender === 'guy' ? [me, partner] : [partner, me];
  const r = {
    id: id(), tournamentId: t.id, createdAt: now, matched: true,
    guyName: guy.name, guyEmail: guy.email || '', guyPaid: !!guy.paid,
    girlName: girl.name, girlEmail: girl.email || '', girlPaid: !!girl.paid,
    addedByOrganizer: !!(guy.addedByOrganizer && girl.addedByOrganizer)
  };
  db.registrations.push(r);
  save();
  return { pair: registrationsFor(t).find((x) => x.id === r.id), partner };
}
// Remove one person from a pair. If someone of the same gender is waiting for a partner, they take
// the spot (the pair keeps its place in line). Otherwise the partner goes back to looking for one.
function removePerson(r, who) {
  const t = db.tournaments.find((x) => x.id === r.tournamentId);
  if (r.paid !== undefined) { r.guyPaid = r.girlPaid = !!r.paid; delete r.paid; }
  const sub = solosFor(t).find((s) => s.gender === who);
  if (sub) {
    db.solos = db.solos.filter((s) => s.id !== sub.id);
    Object.assign(r, { [who + 'Name']: sub.name, [who + 'Email']: sub.email || '', [who + 'Paid']: !!sub.paid, matched: true });
    save();
    return { replacedBy: sub.name };
  }
  const other = who === 'guy' ? 'girl' : 'guy';
  db.registrations = db.registrations.filter((x) => x.id !== r.id);
  db.solos.push({
    id: id(), tournamentId: r.tournamentId, gender: other, name: r[other + 'Name'], email: r[other + 'Email'] || '',
    paid: !!r[other + 'Paid'], addedByOrganizer: !!r.addedByOrganizer, createdAt: new Date().toISOString()
  });
  save();
  return {};
}

function setSoloPaid(s, paid) {
  s.paid = paid;
  save();
}
function removeSolo(s) {
  db.solos = db.solos.filter((x) => x.id !== s.id);
  save();
}

module.exports = {
  useExternal, snapshot, replace,
  solosFor, getSolo, addSolo, setSoloPaid, removeSolo, removePerson,
  createAccount, updateAccount, userName, logIn, userForToken, signOut,
  tournamentsFor, publicTournaments, isPast, hasStarted, getTournament, getTournamentBySlug, createTournament, updateTournament, deleteTournament,
  registrationsFor, addRegistration, getRegistration, setPaid, removeRegistration
};
