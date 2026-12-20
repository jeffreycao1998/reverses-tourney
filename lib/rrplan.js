// The round robin schedule, built ahead of time. The organizer builds every round robin round at once (who plays on
// which court and team, and who sits out), players can see it on the Courts tab, and "Start round N" plays the next
// planned round. Each round is made the same way as on the day (lib/schedule.js nextRound: fewest games first, then
// whoever sat out most recently, as few repeat teammates and opponents as possible); several whole schedules are
// tried and the one with the fewest repeats overall is kept.
//
// t.rrPlan = { from, rounds: [{ courts, sitting, split }], units, courts, rr, builtAt }: `from` is the index of its first
// round (rounds already played before it was built), `units` the confirmed pair ids it was built for (sorted, joined),
// `courts` and `rr` the format it was built for. It goes stale when any of those change, or when a played round
// differs from it; "Start round" then builds the rest again from the rounds played so far.

const sched = require('./schedule');
const { roundPlan } = require('../public/schedule');

const ATTEMPTS = 12;
const unitsKey = (pairIds) => pairIds.slice().sort().join(',');
const sameRound = (a, b) => JSON.stringify([a.courts, a.sitting]) === JSON.stringify([b.courts, b.sitting]);

// Repeat teammates (counted double) and opponents over a set of rounds: lower is better.
function repeats(units, rounds) {
  const { mates, opps } = sched.history(units, rounds);
  const extra = (m) => Object.values(m).reduce((s, c) => s + (c * (c - 1)) / 2, 0);
  return extra(mates) * 2 + extra(opps);
}

// Builds the rest of the round robin after the rounds played so far. Returns null when there's nothing left to plan.
function build(t, pairIds, played) {
  const split = t.partners === 'split';
  const rr = roundPlan(t).rr;
  const count = rr - played.length;
  if (count < 1 || pairIds.length < 2) return null;
  const units = split ? pairIds.flatMap((id) => [id + ':guy', id + ':girl']) : pairIds;
  let best = null, bestCost = Infinity;
  for (let a = 0; a < ATTEMPTS; a++) {
    const rounds = played.slice();
    for (let k = 0; k < count; k++) {
      const { courts, sitting } = sched.nextRound(pairIds, t.courts, rounds, split);
      rounds.push({ courts, sitting, split });
    }
    const cost = repeats(units, rounds);
    if (cost < bestCost) { best = rounds.slice(played.length); bestCost = cost; if (!cost) break; }
  }
  return { from: played.length, rounds: best, units: unitsKey(pairIds), courts: t.courts, rr, builtAt: new Date().toISOString() };
}

// Whether the stored schedule still fits: 'none' (no schedule), 'ok', 'done' (every planned round has started),
// 'brackets' (the round robin is over), or why it went stale: 'people', 'format' or 'changed' (a played round differs).
function status(t, pairIds) {
  const p = t.rrPlan;
  if (!p || !p.rounds) return 'none';
  const rounds = t.rounds || [];
  if (t.brackets) return 'brackets';
  if (p.courts !== t.courts || p.rr !== roundPlan(t).rr) return 'format';
  if (rounds.length < p.from) return 'changed';
  if (rounds.slice(p.from).some((r, i) => !p.rounds[i] || !sameRound(r, p.rounds[i]))) return 'changed';
  if (p.units !== unitsKey(pairIds)) return 'people';
  return rounds.length >= p.from + p.rounds.length ? 'done' : 'ok';
}

// Planned rounds that haven't started yet, each with its round index.
function upcoming(t) {
  const p = t.rrPlan, n = (t.rounds || []).length;
  return p.rounds.map((r, i) => Object.assign({ index: p.from + i }, r)).filter((r) => r.index >= n);
}

// The next round robin round from the schedule, building the rest again first if it went stale.
// Returns { round, plan } (plan: the schedule to store, if it was rebuilt) or null when there's no schedule.
function next(t, pairIds, played) {
  if (!t.rrPlan) return null;
  const st = status(Object.assign({}, t, { rounds: played }), pairIds);
  let plan = null;
  let p = t.rrPlan;
  if (st !== 'ok') {
    plan = p = build(t, pairIds, played);
    if (!p) return null;
  }
  const r = p.rounds[played.length - p.from];
  return { round: { courts: r.courts, sitting: r.sitting, split: r.split, startedAt: new Date().toISOString() }, plan };
}

module.exports = { build, status, upcoming, next };
