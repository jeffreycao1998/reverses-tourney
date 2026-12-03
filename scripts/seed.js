// Fills the local database with fake tournaments for testing: two finished events with round robin
// and playoff scores, one tonight mid-round-robin, one upcoming and one draft. Players repeat across
// events (matched by email), so the leaderboard has real numbers.
//
//   npm run seed                       seeds for the account that signed up most recently
//   npm run seed -- someone@example.com seeds for that account
//
// Seeded tournaments are tagged, and running this again replaces them. Nothing else is touched.
// Stop the server first (or restart it after), since it keeps the data in memory.

const store = require('../lib/store');
const schedule = require('../lib/schedule');
const brackets = require('../lib/brackets');
const plan = require('../public/schedule');

const GUYS = ['Mike Tran', 'Tom Hardy', 'Ben Ode', 'Raj Singh', 'Chris Pine', 'Sam Wu', 'Owen Hart', 'Leo Vance', 'Kai Ford', 'Max Cole',
  'Eli Grant', 'Zed Park', 'Noah Kim', 'Jake Long', 'Luis Ortega', 'Dev Patel', 'Marcus Reed', 'Ty Nguyen', 'Ollie Brooks', 'Andre Silva',
  'Ryan Choi', 'Felix Moreau', 'Jon Baptiste', 'Hugo Lam'];
const GIRLS = ['Sara Lopez', 'Amy Chen', 'Lia Park', 'Emma Stone', 'Zoe Lee', 'Nina Gold', 'Ivy Ross', 'Ruby Tran', 'Jade West', 'Ava Bell',
  'Lily Hu', 'Uma Rao', 'Maya Cruz', 'Chloe Dubois', 'Priya Shah', 'Hana Sato', 'Grace Kim', 'Elena Rossi', 'Tess Walker', 'Bea Santos',
  'Nora Quinn', 'Isla Murphy', 'Kira Novak', 'Mei Lin'];
// Two players skip the email, to show what that looks like (not tracked on the leaderboard).
const NO_EMAIL = new Set(['Hugo Lam', 'Mei Lin']);
const email = (name) => (NO_EMAIL.has(name) ? '' : name.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com');

// Deterministic randomness so every run looks the same.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
// A hidden skill per player, so some people really are better and the standings mean something.
const skill = {};
GUYS.concat(GIRLS).forEach((n) => { skill[n] = 0.5 + rand(); });

const iso = (date, minutes) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).toISOString();
};
const daysBefore = (date, days, minutes) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d - days, Math.floor(minutes / 60), minutes % 60).toISOString();
};

const owner = (() => {
  const users = JSON.parse(require('fs').readFileSync(require('path').join(process.env.DATA_DIR || require('path').join(__dirname, '..', 'data'), 'db.json'), 'utf8')).users.filter((u) => u.passwordHash);
  const want = process.argv[2] && process.argv[2].trim().toLowerCase();
  const u = want ? users.find((x) => x.email === want) : users.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  if (!u) { console.error(want ? `No account with the email ${want}. Sign up in the app first.` : 'No accounts yet. Sign up in the app first, then run this again.'); process.exit(1); }
  return u;
})();

// Remove the previous seed.
store.tournamentsFor(owner.id).concat(store.publicTournaments()).filter((t) => t.seeded).forEach((t) => store.deleteTournament(t));

function tournament(fields) {
  return store.createTournament(owner.id, Object.assign({
    venue: 'Volleydome', fee: '$20 per person', start: 18 * 60, hours: 4, courts: 2, maxPairs: 15,
    partners: 'together', allowSolo: false, waitlist: true, splitAfter: 'half', final: true,
    payment: `E-transfer to ${owner.email}. Partners can pay separately.`, prize: "The Upper final's winning team get their entry fee back",
    contact: owner.email, status: 'open', seeded: true
  }, fields));
}

function signUp(t, pairs, { paid = 0, from = 0 } = {}) {
  pairs.forEach(([g, h], i) => {
    store.addRegistration(t, {
      guyName: g, girlName: h, guyEmail: email(g), girlEmail: email(h),
      guyPaid: rand() < paid, girlPaid: rand() < paid,
      createdAt: daysBefore(t.date, 10 - Math.floor((i + from) / 4), 9 * 60 + ((i * 37) % 600))
    });
  });
}

// Units in rounds are pair ids or "<pairId>:guy" / "<pairId>:girl".
function playerName(t, unit) {
  const [rid, who] = unit.split(':');
  const r = store.registrationsFor(t).find((x) => x.id === rid);
  return who ? [r[who + 'Name']] : [r.guyName, r.girlName];
}
function score(t, team) {
  return team.flatMap((u) => playerName(t, u)).reduce((m, n) => m + (skill[n] || 1), 0);
}
// Games to 21. Winner gets 21; the closer the teams, the closer the score.
function playGame(t, [a, b]) {
  const sa = score(t, a), sb = score(t, b);
  const pA = 1 / (1 + Math.exp(-(sa - sb) * 1.6));
  const aWins = rand() < pA;
  const gap = Math.min(11, Math.round(2 + rand() * 5 + Math.abs(sa - sb) * 3));
  return aWins ? [21, 21 - gap] : [21 - gap, 21];
}

// Plays rounds the way the Courts tab does: brackets once the round robin is over, the final as the last round.
function playRounds(t, count, { scoreLast = true } = {}) {
  let rounds = t.rounds || [];
  const rp = plan.roundPlan(t);
  for (let k = 0; k < count; k++) {
    const final = rp.final && !rounds.some((r) => r.final) && rounds.length >= rp.total - 1;
    if (!t.brackets && (final || (rp.split && rounds.length >= rp.rr))) {
      const out = brackets.makeBrackets(t, store.registrationsFor(t), { auto: true });
      if (out.error) throw new Error(out.error);
      store.updateTournament(t, { brackets: Object.assign(out.brackets, { splitAt: iso(t.date, t.start + 10 + k * 21 - 2) }) });
    }
    const regs = store.registrationsFor(t);
    const round = t.brackets && rounds.length >= t.brackets.at
      ? brackets.nextBracketRound(t, regs, rounds, { final })
      : schedule.nextRound(regs.filter((r) => r.confirmed).map((r) => r.id), t.courts, rounds, t.partners === 'split');
    round.startedAt = iso(t.date, t.start + 10 + k * 21);
    const last = k === count - 1;
    round.scores = round.courts.map((c) => (last && !scoreLast ? null : playGame(t, c)));
    rounds = rounds.concat([round]);
    store.updateTournament(t, { rounds });
  }
}

// Shuffled, deterministic pairings for each event.
const pick = (list, n, offset) => list.map((x, i) => list[(i + offset) % list.length]).slice(0, n);
const pairsFor = (n, offset) => pick(GUYS, n, offset).map((g, i) => [g, pick(GIRLS, n, offset * 3)[i]]);

// About 21 minutes a round, first round 10 minutes after the start: 11 rounds fit in 4 hours.

// 1. Finished: partners stay together, 24 players, 10 round robin rounds + the final.
const fall = tournament({ name: 'Fall Classic (sample)', date: '2026-11-14', maxPairs: 12, splitAfter: null });
signUp(fall, pairsFor(12, 0), { paid: 1 });
playRounds(fall, 11);

// 2. Finished: partners split up, 36 players on 3 courts, 5 round robin rounds, 5 in brackets, then the final.
const nov = tournament({ name: 'November Split (sample)', date: '2026-11-21', courts: 3, maxPairs: 18, partners: 'split', start: 19 * 60 });
signUp(nov, pairsFor(18, 5), { paid: 1 });
playRounds(nov, 11);

// 3. Tonight: split mode, full with a waitlist, two people waiting for a partner, round 3 on now (no score yet).
const tonight = tournament({ name: 'Friday Night Reverses (sample)', date: '2026-12-02', partners: 'split', allowSolo: true, maxPairs: 15, start: 18 * 60 });
signUp(tonight, pairsFor(18, 9), { paid: 0.7 });
store.addSolo(tonight, { name: 'Jordan Blake', gender: 'guy', email: 'jordan.blake@example.com' });
store.addSolo(tonight, { name: 'Casey Morgan', gender: 'guy', email: 'casey.morgan@example.com' });
playRounds(tonight, 3, { scoreLast: false });

// 4. Upcoming: one court, half full, a few paid.
const bash = tournament({ name: 'Holiday Bash (sample)', date: '2026-12-19', courts: 1, maxPairs: 8, start: 13 * 60, fee: '' });
signUp(bash, pairsFor(5, 14), { paid: 0.4 });

// 5. A draft that isn't published yet.
tournament({ name: 'New Year Reverses (sample)', date: '2027-01-02', status: 'draft', maxPairs: 12, partners: 'split', allowSolo: true });

const mine = store.tournamentsFor(owner.id).filter((t) => t.seeded);
console.log(`Seeded ${mine.length} sample tournaments for ${owner.name || owner.email}:`);
mine.forEach((t) => console.log(`  ${t.name.padEnd(32)} ${t.status.padEnd(7)} ${store.registrationsFor(t).length * 2} players, ${(t.rounds || []).length} rounds${t.brackets ? ', brackets' : ''}`));
