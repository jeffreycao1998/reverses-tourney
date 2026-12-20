const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const store = require('./lib/store');
const views = require('./lib/views');
const schedule = require('./lib/schedule');
const standings = require('./lib/standings');
const brackets = require('./lib/brackets');
const rrplan = require('./lib/rrplan');
const plan = require('./public/schedule');

const PORT = Number(process.env.PORT) || 8899;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- helpers
function send(res, status, body, headers = {}) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, headers));
  res.end(body);
}
const redirect = (res, to, headers = {}) => send(res, 303, '', Object.assign({ Location: to }, headers));
const notFound = (res, user) => send(res, 404, views.notFound(user));

function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 100_000) { reject(new Error('Body too large')); req.destroy(); }
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(data))));
    req.on('error', reject);
  });
}

const int = (v, lo, hi, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const str = (v, max = 200) => String(v || '').trim().slice(0, max);

function tournamentFields(b) {
  const f = {
    name: str(b.name, 80),
    venue: str(b.venue, 120),
    fee: str(b.fee, 40),
    date: /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : '',
    start: int(b.start, 0, 23 * 60, 18 * 60),
    // Equal playing time on: length and players come from the format picked ("4|30"). Off: set freely.
    equalTime: b.equalTime === 'on',
    hours: int(b.equalTime === 'on' && /^\d+\|\d+$/.test(b.format || '') ? b.format.split('|')[0] : b.hours, 1, 12, 4),
    courts: int(b.courts, 1, 6, 2),
    // After the round robin: split into brackets (halfway by default, after a set round, or not at all),
    // and a final as the last round (on by default). Rounds follow from the length (see public/schedule.js).
    splitAfter: b.split === 'none' ? null : b.split === 'custom' ? int(b.splitAfter, 1, 40, 5) : 'half',
    final: b.final !== 'no',
    // Courts per bracket, Upper first ("2+1"); checked against the courts below. Blank: one each.
    bracketCourts: /^\d(\+\d)+$/.test(b.bracketCourts || '') ? b.bracketCourts.split('+').map(Number) : null,
    // Bracket sizes: 'full' (the Upper bracket never sits out; the default) or 'even' (sized by courts, everyone shares the sitting).
    bracketSizes: b.bracketSizes === 'even' ? 'even' : 'full',
    // Settings from earlier versions of the form, cleared on save.
    playoffFormat: undefined, playoffRounds: undefined, totalRounds: undefined, pointsTo: undefined, minPerPoint: undefined,
    // Spots are counted in players but kept as pairs, so guys and girls stay even.
    maxPairs: Math.floor(int(b.equalTime === 'on' && /^\d+\|\d+$/.test(b.format || '') ? b.format.split('|')[1] : b.maxPlayers, 4, 120, 30) / 2),
    partners: b.partners === 'split' ? 'split' : 'together',
    // Solo sign-ups are always on when partners split up to play: a partner only matters for keeping guys and girls even.
    allowSolo: b.partners === 'split' || b.allowSolo === 'on',
    waitlist: b.waitlist === 'on',
    // Hide the format from players until it's settled (it still runs as set); they see the date, player count and how to sign up.
    hideFormat: b.hideFormat === 'on', hideBrackets: undefined,
    payment: str(b.payment, 400),
    prize: str(b.prize, 200),
    contact: str(b.contact, 120)
  };
  if (f.bracketCourts && f.bracketCourts.reduce((x, y) => x + y, 0) !== f.courts) f.bracketCourts = null;
  const errors = [];
  if (!f.name) errors.push('Give the tournament a name.');
  if (!f.date) errors.push('Pick a date.');
  return { f, errors };
}

// With equal playing time on, the player count must give everyone the same number of round robin games.
// Returns an error or ''.
function evenCapError(f) {
  if (!f.equalTime) return '';
  const rr = plan.roundPlan(f).rr;
  if (plan.gamesSplit(f.maxPairs, f.courts, rr).even && f.maxPairs >= f.courts * 6) return '';
  const ok = plan.evenCounts(f.courts, rr);
  return `With ${f.courts} court${f.courts > 1 ? 's' : ''} and ${rr} round robin round${rr > 1 ? 's' : ''}, ${f.maxPairs * 2} players can't all get the same number of games. Pick ${ok.slice(0, 5).join(', ')}${ok.length > 5 ? ' or more' : ''}, or turn off "Ensure equal playing time".`;
}

// Confirmed and waitlisted pairs right now, for the cap rules on the edit form.
function capInfo(t) {
  const regs = store.registrationsFor(t);
  const confirmedPairs = regs.filter((r) => r.confirmed).length;
  return { confirmedPairs, waitingPairs: regs.length - confirmedPairs };
}

function csvCell(v) {
  const s = String(v ?? '');
  // Guard against spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replace(/"/g, '""') + '"';
}

// Login throttling: 5 wrong passwords for an email from one address blocks it for 15 minutes.
const failures = new Map();
function throttled(key) {
  const f = failures.get(key);
  if (f && f.until < Date.now()) { failures.delete(key); return false; }
  return !!(f && f.count >= 5);
}
function noteFailure(key) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count++;
  f.until = Date.now() + 15 * 60 * 1000;
  failures.set(key, f);
}

// ---------- routes
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;
  const token = cookies(req).session;
  const user = store.userForToken(token);

  if (method === 'GET' && p.startsWith('/public/')) {
    const file = path.normalize(path.join(PUBLIC, p.slice('/public/'.length)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) return notFound(res, user);
    // no-cache: browsers check back every time (a quick 304 when unchanged), so a new version shows up straight away.
    const etag = '"' + fs.statSync(file).mtimeMs.toString(36) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
    return send(res, 200, fs.readFileSync(file), { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag });
  }

  // ----- organizer auth
  if (p === '/') return redirect(res, '/tournaments');
  if (p === '/tournaments' && method === 'GET') {
    return send(res, 200, views.publicTournaments(user, store.publicTournaments().map((t) => ({ t, regs: store.registrationsFor(t) }))));
  }
  const sessionCookie = (t) => ({ 'Set-Cookie': `session=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` });
  if ((p === '/signin' || p === '/signup') && method === 'GET') {
    if (user) return redirect(res, '/dashboard');
    return send(res, 200, p === '/signin' ? views.logIn({}) : views.signUp({}));
  }
  if (p === '/signup' && method === 'POST') {
    const b = await readBody(req);
    const name = str(b.name, 60), email = str(b.email, 200).toLowerCase(), password = String(b.password || '');
    const gender = b.gender === 'guy' || b.gender === 'girl' ? b.gender : '';
    const errors = [];
    if (!name) errors.push('Enter your full name.');
    if (!gender) errors.push('Pick guy or girl.');
    if (!EMAIL_RE.test(email)) errors.push('Enter a valid email address.');
    if (password.length < 8) errors.push('Use a password of at least 8 characters.');
    if (password.length > 200) errors.push('That password is too long.');
    if (!errors.length) {
      const t = await store.createAccount(name, email, password, gender);
      if (t) return redirect(res, '/dashboard', sessionCookie(t));
      errors.push('There\'s already an account with that email. Log in instead.');
    }
    return send(res, 400, views.signUp({ name, email, gender, errors }));
  }
  if (p === '/signin' && method === 'POST') {
    const b = await readBody(req);
    const email = str(b.email, 200).toLowerCase(), password = String(b.password || '').slice(0, 200);
    const key = email + '|' + req.socket.remoteAddress;
    if (throttled(key)) return send(res, 429, views.logIn({ email, error: 'Too many tries. Wait 15 minutes and try again.' }));
    const t = EMAIL_RE.test(email) && password ? await store.logIn(email, password) : null;
    if (t) { failures.delete(key); return redirect(res, '/dashboard', sessionCookie(t)); }
    noteFailure(key);
    return send(res, 400, views.logIn({ email, error: 'That email and password don\'t match.' }));
  }
  if (p === '/account' && user) {
    if (method === 'POST') {
      const b = await readBody(req);
      const name = str(b.name, 60), gender = b.gender === 'guy' || b.gender === 'girl' ? b.gender : '';
      const errors = [];
      if (!name) errors.push('Enter your full name.');
      if (!gender) errors.push('Pick guy or girl.');
      if (errors.length) return send(res, 400, views.account(user, { name, gender, errors }));
      store.updateAccount(user, { name, gender });
      const back = typeof b.back === 'string' && /^\/t\/[a-z0-9-]+$/.test(b.back) ? b.back + '#signup' : '/account?saved=1';
      return redirect(res, back);
    }
    return send(res, 200, views.account(user, { saved: url.searchParams.has('saved'), back: url.searchParams.get('back') || '' }));
  }
  if (p === '/signout' && method === 'POST') {
    if (token) store.signOut(token);
    return redirect(res, '/signin', { 'Set-Cookie': 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
  }

  // ----- the tournament page: the same for everyone; the organizer also gets the controls.
  const tournamentPage = (t, extra = {}) => {
    const regs = store.registrationsFor(t);
    // Brackets with no plan for their rounds (split before plans existed) or one that no longer fits (people changed):
    // plan the rest now and keep it, so everyone sees the same bracket rounds and "Start round" plays them.
    const rounds = t.rounds || [];
    if (t.brackets && brackets.finalIndex(t) < 0 && rounds.length >= t.brackets.at && !brackets.plannedRounds(t, regs).length) {
      const plan = brackets.planRounds(t, regs, rounds);
      if (plan) store.updateTournament(t, { brackets: Object.assign({}, t.brackets, { plan }) });
    }
    // Site-wide totals by email, same as the public leaderboard (this tournament counts even while it's a draft).
    const pool = store.publicTournaments().filter((x) => x.id !== t.id).concat([t]);
    const overallMap = standings.overall(pool.map((x) => ({ t: x, regs: x.id === t.id ? regs : store.registrationsFor(x) })));
    const admin = !!user && user.id === t.ownerId;
    return views.tournamentPage(user, t, regs, store.solosFor(t), `http://${req.headers.host}/t/${t.slug}`, Object.assign({
      admin, overallMap, preview: t.status === 'draft',
      saved: admin && url.searchParams.has('saved'), notice: admin ? url.searchParams.get('notice') || '' : '',
      moved: admin ? Math.max(0, parseInt(url.searchParams.get('moved'), 10) || 0) : 0
    }, extra));
  };
  let m = p.match(/^\/t\/([a-z0-9-]+)$/);
  if (m && method === 'GET') {
    const t = store.getTournamentBySlug(m[1]);
    if (!t || (t.status === 'draft' && (!user || user.id !== t.ownerId))) return notFound(res, user);
    const regs = store.registrationsFor(t), solos = store.solosFor(t);
    const done = url.searchParams.get('registered'), soloId = url.searchParams.get('solo');
    return send(res, 200, tournamentPage(t, {
      done: done && regs.find((r) => r.id === done),
      waiting: soloId && solos.find((s) => s.id === soloId),
      matchedWith: url.searchParams.get('with') || '',
      asSolo: t.allowSolo && url.searchParams.get('as') === 'solo',
    }));
  }
  m = p.match(/^\/t\/([a-z0-9-]+)\/register$/);
  if (m && method === 'POST') {
    const t = store.getTournamentBySlug(m[1]);
    if (!t || t.status === 'draft') return notFound(res, user);
    const b = await readBody(req);
    const regs = store.registrationsFor(t), solos = store.solosFor(t);
    const lower = (x) => String(x || '').trim().toLowerCase();
    const full = regs.length >= t.maxPairs;
    if (b.mode === 'solo' && t.allowSolo) {
      const form = { name: str(b.name, 80), email: str(b.email, 200).toLowerCase(), gender: b.gender === 'girl' ? 'girl' : b.gender === 'guy' ? 'guy' : '' };
      const errors = [];
      if (store.isPast(t)) errors.push('This tournament has finished, so sign-ups are closed.');
      else if (store.hasStarted(t)) errors.push('This tournament has started, so sign-ups are closed.');
      if (!t.waitlist && full) errors.push('Sorry, this tournament is full.');
      if (!form.name) errors.push('Enter your name.');
      if (!form.gender) errors.push('Pick guy or girl, so we can pair you up.');
      if (form.email && !EMAIL_RE.test(form.email)) errors.push('Check the email address: it doesn\'t look right. You can also leave it blank.');
      const emails = regs.flatMap((r) => [r.guyEmail, r.girlEmail]).concat(solos.map((s) => s.email));
      const names = regs.flatMap((r) => [r.guyName, r.girlName]).concat(solos.map((s) => s.name)).map(lower);
      if (form.email && emails.includes(form.email)) errors.push('That email is already signed up for this tournament.');
      else if (names.includes(lower(form.name))) errors.push('Someone with that name is already signed up. Add a last initial if it\'s a different person.');
      if (errors.length) return send(res, 400, tournamentPage(t, { errors, soloForm: form, asSolo: true }));
      const out = store.addSolo(t, form);
      return redirect(res, out.pair
        ? `/t/${t.slug}?registered=${out.pair.id}&with=${encodeURIComponent(out.partner.name)}#done`
        : `/t/${t.slug}?solo=${out.solo.id}#done`);
    }
    const form = {
      guyName: str(b.guyName, 80), guyEmail: str(b.guyEmail, 200).toLowerCase(),
      girlName: str(b.girlName, 80), girlEmail: str(b.girlEmail, 200).toLowerCase()
    };
    const errors = [];
    if (store.isPast(t)) errors.push('This tournament has finished, so sign-ups are closed.');
      else if (store.hasStarted(t)) errors.push('This tournament has started, so sign-ups are closed.');
    if (!t.waitlist && full) errors.push('Sorry, this tournament is full.');
    if (!form.guyName || !form.girlName) errors.push('Enter both players\' names.');
    // Emails are optional. They're how a player's stats are tracked across tournaments.
    if ([form.guyEmail, form.girlEmail].some((e) => e && !EMAIL_RE.test(e))) errors.push('Check the email addresses: one doesn\'t look right. You can also leave them blank.');
    else if (form.guyEmail && form.guyEmail === form.girlEmail) errors.push('Each player needs their own email.');
    const given = [form.guyEmail, form.girlEmail].filter(Boolean);
    if (regs.some((r) => [r.guyEmail, r.girlEmail].some((e) => e && given.includes(e)))) errors.push('One of these emails is already signed up for this tournament.');
    else if (regs.some((r) => lower(r.guyName) === lower(form.guyName) && lower(r.girlName) === lower(form.girlName))) errors.push('This pair is already signed up.');
    if (errors.length) return send(res, 400, tournamentPage(t, { errors, form }));
    const r = store.addRegistration(t, {
      guyName: form.guyName, guyEmail: form.guyEmail, girlName: form.girlName, girlEmail: form.girlEmail
    });
    return redirect(res, `/t/${t.slug}?registered=${r.id}#done`);
  }

  if (p === '/leaderboard' && method === 'GET') {
    const list = store.publicTournaments().map((t) => ({ t, regs: store.registrationsFor(t) }));
    return send(res, 200, views.leaderboard(user, standings.overall(list), list.length));
  }

  // ----- everything below needs an organizer
  if (!user) return redirect(res, '/signin');
  const mine = store.tournamentsFor(user.id);
  const own = (tid) => {
    const t = store.getTournament(tid);
    return t && t.ownerId === user.id ? t : null;
  };

  if (p === '/dashboard' && method === 'GET') {
    return send(res, 200, views.tournamentList(user, mine, (t) => {
      const regs = store.registrationsFor(t);
      const confirmed = regs.filter((r) => r.confirmed).length;
      return { confirmed, waiting: regs.length - confirmed };
    }));
  }
  m = p.match(/^\/dashboard\/([a-f0-9]+)$/);
  if (m && method === 'GET') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    return redirect(res, `/t/${t.slug}${url.search}`);
  }

  if (p === '/new' && method === 'GET') return send(res, 200, views.tournamentForm(user, null, {}));
  if (p === '/tournaments' && method === 'POST') {
    const b = await readBody(req);
    const { f, errors } = tournamentFields(b);
    const capErr = evenCapError(f);
    if (capErr) errors.push(capErr);
    if (errors.length) return send(res, 400, views.tournamentForm(user, null, f, errors));
    const t = store.createTournament(user.id, Object.assign(f, { status: b.action === 'draft' ? 'draft' : 'open' }));
    return redirect(res, '/t/' + t.slug);
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/edit$/);
  if (m && method === 'GET') {
    const t = own(m[1]);
    return t ? send(res, 200, views.tournamentForm(user, t, t, null, capInfo(t))) : notFound(res, user);
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const { f, errors } = tournamentFields(b);
    if (t.brackets && f.partners !== t.partners) errors.push('The brackets have started. Undo them on the Courts tab before changing how partners play.');
    // The cap can go up (the waitlist moves up automatically) but never below who's already confirmed.
    const cap = capInfo(t);
    const capErr = evenCapError(f);
    if (capErr) errors.push(capErr);
    if (f.maxPairs < cap.confirmedPairs) errors.push(`${cap.confirmedPairs * 2} players are already confirmed, so the player count can't go below ${cap.confirmedPairs * 2}.`);
    if (errors.length) return send(res, 400, views.tournamentForm(user, t, f, errors, cap));
    if (b.action === 'publish') f.status = 'open';
    const moved = Math.max(0, Math.min(cap.waitingPairs, f.maxPairs - cap.confirmedPairs));
    store.updateTournament(t, f);
    return redirect(res, '/t/' + t.slug + '?saved=1' + (moved ? '&moved=' + moved * 2 : ''));
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/status$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    // The only status change left is publishing a draft.
    if (b.status === 'open') store.updateTournament(t, { status: 'open' });
    return redirect(res, '/t/' + t.slug);
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/delete$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    store.deleteTournament(t);
    return redirect(res, '/dashboard');
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/rounds\/(\d+)\/score$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const rounds = (t.rounds || []).slice();
    const idx = +m[2], court = +b.court;
    const round = rounds[idx];
    if (!round || !Number.isInteger(court) || !round.courts[court]) return redirect(res, `/t/${t.slug}#rounds`);
    const raw = [b.a, b.b].map((v) => String(v ?? '').trim());
    const scores = (round.scores || []).slice();
    if (!raw[0] && !raw[1]) scores[court] = null; // both blank clears the score
    else {
      const nums = raw.map((v) => (/^\d{1,3}$/.test(v) ? +v : NaN));
      if (nums.some((x) => !Number.isFinite(x) || x > 99)) {
        return redirect(res, `/t/${t.slug}?notice=${encodeURIComponent(`Round ${idx + 1}, court ${plan.courtName(court)}: enter both scores as whole numbers from 0 to 99.`)}#rounds`);
      }
      scores[court] = nums;
    }
    for (let i = 0; i < round.courts.length; i++) if (scores[i] === undefined) scores[i] = null;
    rounds[idx] = Object.assign({}, round, { scores });
    store.updateTournament(t, { rounds });
    return redirect(res, `/t/${t.slug}#round-${idx + 1}`);
  }
  // The round robin schedule: build (or rebuild) every round robin round still to play, or clear it.
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/rrplan$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const back = (msg) => redirect(res, `/t/${t.slug}${msg ? '?notice=' + encodeURIComponent(msg) : ''}#schedule`);
    if (b.action === 'clear') store.updateTournament(t, { rrPlan: null });
    else if (b.action === 'build' || b.action === 'reset-all') {
      const reset = b.action === 'reset-all';
      if (reset && (!t.rounds?.length || t.brackets || store.isPast(t) ||
          b.snapshot !== JSON.stringify(t.rounds.map(r => [r.startedAt, r.scores])))) {
        return back('The schedule has changed or can no longer be reset. Review the schedule first.');
      }
      const pairIds = store.registrationsFor(t).filter((r) => r.confirmed).map((r) => r.id);
      if (t.brackets) return back('The round robin is over, so there is nothing left to schedule.');
      if (pairIds.length < 2) return back('You need at least 2 guys and 2 girls confirmed to build the schedule.');
      const built = rrplan.build(t, pairIds, reset ? [] : (t.rounds || []));
      if (!built) return back('Every round robin round has been played.');
      store.updateTournament(t, reset ? { rounds: [], rrPlan: built } : { rrPlan: built });
    }
    return back();
  }
  if (p === '/players' && method === 'GET') return redirect(res, '/leaderboard');
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/brackets$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const back = (msg) => redirect(res, `/t/${t.slug}${msg ? '?notice=' + encodeURIComponent(msg) : ''}#brackets`);
    if (b.action === 'split' && !t.brackets) {
      const regs = store.registrationsFor(t);
      const out = brackets.makeBrackets(t, regs);
      if (out.error) return back(out.error);
      // Every regular bracket round is built now: they depend only on who's in each bracket.
      out.brackets.plan = brackets.planRounds(Object.assign({}, t, { brackets: out.brackets }), regs, t.rounds || []);
      store.updateTournament(t, { brackets: out.brackets });
    } else if (b.action === 'unsplit' && t.brackets) {
      if ((t.rounds || []).length > t.brackets.at) return back('Bracket rounds have been played, so the brackets stay as they are.');
      store.updateTournament(t, { brackets: null });
    }
    return back();
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/rounds$/);
  if (m && method === 'POST') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const rounds = (t.rounds || []).slice();
    const regs = store.registrationsFor(t);
    const pairIds = regs.filter((r) => r.confirmed).map((r) => r.id);
    const b2 = t.brackets;
    const back = (msg) => redirect(res, `/t/${t.slug}${msg ? '?notice=' + encodeURIComponent(msg) : ''}#rounds`);
    const update = {};
    // Round robin rounds come from the schedule when one has been built (rebuilt first if it went stale).
    const make = (prev, br, opts) => {
      if (br && prev.length >= br.at) {
        const tb = Object.assign({}, t, { brackets: br });
        if (opts.final) return brackets.nextBracketRound(tb, regs, prev, opts);
        // Bracket rounds come from the plan made at the split (planned again if people changed).
        const nx = brackets.nextPlanned(tb, regs, prev);
        if (nx.plan) update.brackets = Object.assign({}, br, { plan: nx.plan });
        return nx.round;
      }
      const planned = rrplan.next(t, pairIds, prev);
      if (planned) {
        if (planned.plan) update.rrPlan = planned.plan;
        return planned.round;
      }
      return schedule.nextRound(pairIds, t.courts, prev, t.partners === 'split');
    };
    if (b.action === 'next' && pairIds.length >= 2) {
      // Every court of the round that's on needs its score before the next one starts (rounds can't be undone).
      const last = rounds[rounds.length - 1];
      const missing = last ? last.courts.filter((_, c) => !(last.scores || [])[c]).length : 0;
      if (missing) return back(`Enter the score${missing > 1 ? 's' : ''} for round ${rounds.length} first: ${missing} court${missing > 1 ? 's' : ''} still need${missing > 1 ? '' : 's'} one.`);
      // The plan decides what comes next: the final when it's the last round, brackets once the round robin is over.
      const rp = plan.roundPlan(t);
      const final = rp.final && brackets.finalIndex(t) < 0 && rounds.length >= rp.total - 1;
      let br = b2;
      if (!br && (final || (rp.split && rounds.length >= rp.rr))) {
        const out = brackets.makeBrackets(t, regs, { auto: true });
        if (out.error) return back(out.error);
        out.brackets.plan = brackets.planRounds(Object.assign({}, t, { brackets: out.brackets }), regs, rounds);
        br = update.brackets = out.brackets;
      }
      rounds.push(make(rounds, br, { final }));
    }
    store.updateTournament(t, Object.assign({ rounds }, update));
    return redirect(res, `/t/${t.slug}#rounds`);
  }
  m = p.match(/^\/tournaments\/([a-f0-9]+)\/export\.csv$/);
  if (m && method === 'GET') {
    const t = own(m[1]);
    if (!t) return notFound(res, user);
    const rows = [['Name', 'Guy/Girl', 'Partner', 'Status', 'Email', 'Paid', 'Signed up', 'Added by organizer']];
    store.registrationsFor(t).forEach((r) => ['guy', 'girl'].forEach((w) => rows.push([
      r[w + 'Name'], w === 'guy' ? 'Guy' : 'Girl', r[(w === 'guy' ? 'girl' : 'guy') + 'Name'],
      r.confirmed ? 'Confirmed' : 'Waitlist #' + r.waitPos, r[w + 'Email'], r[w + 'Paid'] ? 'Yes' : 'No', r.createdAt, r.addedByOrganizer ? 'Yes' : 'No'
    ])));
    store.solosFor(t).forEach((s) => rows.push([
      s.name, s.gender === 'guy' ? 'Guy' : 'Girl', '', 'Looking for a partner', s.email, s.paid ? 'Yes' : 'No', s.createdAt, s.addedByOrganizer ? 'Yes' : 'No'
    ]));
    return send(res, 200, rows.map((row) => row.map(csvCell).join(',')).join('\r\n'), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${t.slug}-registrations.csv"`
    });
  }

  m = p.match(/^\/registrations\/([a-f0-9]+)\/(paid|remove)$/);
  if (m && method === 'POST') {
    const r = store.getRegistration(m[1]);
    const t = r && own(r.tournamentId);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    const who = b.who === 'girl' ? 'girl' : 'guy';
    if (m[2] === 'paid') store.setPaid(r, who, b.paid === '1');
    else if (b.who === 'both') store.removeRegistration(r);
    else store.removePerson(r, who);
    return redirect(res, '/t/' + t.slug + '#pairs');
  }
  m = p.match(/^\/solos\/([a-f0-9]+)\/(paid|remove)$/);
  if (m && method === 'POST') {
    const s = store.getSolo(m[1]);
    const t = s && own(s.tournamentId);
    if (!t) return notFound(res, user);
    const b = await readBody(req);
    if (m[2] === 'paid') store.setSoloPaid(s, b.paid === '1');
    else store.removeSolo(s);
    return redirect(res, '/t/' + t.slug + '#pairs');
  }

  return notFound(res, user);
}

module.exports = { handle, send };

// `npm start` / `npm run dev`: a plain Node server with the data in data/db.json.
// On Netlify, netlify/functions/app.mjs runs handle() for each request instead, with the data in Postgres.
if (require.main === module) {
  http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) send(res, 500, 'Something went wrong.');
    });
  }).listen(PORT, () => console.log(`Reverses Tourney running at http://localhost:${PORT}`));
}
