// Brackets. When the round robin is over, the standings split everyone into brackets, each with its
// own courts from the court pattern (Upper first: 1+1+1 by default, or 2+1, 1+2, ...). A bracket gets
// 6 guys + 6 girls (or 6 pairs) per court, so nobody in it sits out; the last bracket takes everyone
// left (they take turns sitting out). With t.bracketSizes 'even', brackets are sized by their courts instead,
// so everyone takes turns sitting out and plays about as many games. Small events split in two: the top half (an even number, at most 6)
// and the rest. With one court the two brackets take turns on it.
// Teams keep being reshuffled every round, but only within each bracket. The last round can be a final:
// each court plays one game, best-ranked on the first court, on teams balanced by rank, and the winners
// on court 1 take the prize.
//
// t.brackets = { at, tiers: [[units], ...], courts: [per bracket] | null, auto, splitAt }: `at` is the first
// bracket round's index, tiers are in standings order. Rounds after the split carry `brackets` (the tier index per court)
// and the final has `final: true`. Older tournaments stored { upper, lower, upperCourts } and 'upper' / 'lower'.

const S = require('./standings');
const sched = require('./schedule');
const { roundPlan, patternOf, tierLabel, bracketLayout, sizesOf } = require('../public/schedule');

const isSplit = (t) => t.partners === 'split';
const PRIZE_PLACES = 3; // with no final: 3 guys + 3 girls, or 3 pairs

const tierName = tierLabel;
const tierIndex = (x) => (x === 'upper' ? 0 : x === 'lower' ? 1 : x);
const tiersOf = (b) => b.tiers || [b.upper, b.lower];

// Units currently confirmed: pair ids, or "<pairId>:guy" / "<pairId>:girl" when partners split up.
function confirmedUnits(t, regs) {
  const c = regs.filter((r) => r.confirmed);
  return isSplit(t) ? c.flatMap((r) => [r.id + ':guy', r.id + ':girl']) : c.map((r) => r.id);
}

// How a group splits into brackets: bracketLayout() in public/schedule.js (shared with the form's graphic).
const layout = bracketLayout;

// Split by the standings so far. Returns { brackets } or { error }.
function makeBrackets(t, regs, { auto = false } = {}) {
  const confirmed = regs.filter((r) => r.confirmed);
  if (confirmed.length < 4) return { error: 'You need at least 4 guys and 4 girls confirmed to split into brackets.' };
  if (!S.hasScores(t)) return { error: 'Enter the score of at least one round robin game first, so there are rankings to split by.' };
  const st = S.standings(t, confirmed);
  const n = st.split ? Math.min(st.guys.length, st.girls.length) : st.pairs.length;
  const lay = layout(n, t.courts, patternOf(t), sizesOf(t));
  const sizes = lay.sizes;
  const cut = (rows) => {
    const out = [];
    let i = 0;
    sizes.forEach((s) => { out.push(rows.slice(i, i + s).map((x) => x.unit)); i += s; });
    out.push(rows.slice(i).map((x) => x.unit));
    return out;
  };
  const tiers = st.split ? cut(st.guys).map((g, i) => g.concat(cut(st.girls)[i])) : cut(st.pairs);
  return { brackets: { at: (t.rounds || []).length, tiers, courts: lay.courts, auto, splitAt: new Date().toISOString() } };
}

// Bracket membership now: drops people who left; anyone new (e.g. moved up from the waitlist) joins the last bracket.
function members(t, regs) {
  const now = new Set(confirmedUnits(t, regs));
  const tiers = tiersOf(t.brackets).map((x) => x.filter((u) => now.has(u)));
  const known = new Set(tiers.flat());
  now.forEach((u) => { if (!known.has(u)) tiers[tiers.length - 1].push(u); });
  return tiers;
}

// Courts per bracket, or null when the brackets take turns (fewer courts than brackets).
function tierCourts(t) {
  const b = t.brackets;
  if (!b.tiers) {
    if (t.courts < 2) return null;
    const up = Math.min(t.courts - 1, b.upperCourts || Math.ceil(t.courts / 2));
    return [up, t.courts - up];
  }
  const c = b.courts === undefined ? b.tiers.map(() => 1) : b.courts;
  return c && c.reduce((x, y) => x + y, 0) <= t.courts ? c : null;
}

const groupsOf = (t, units) => (isSplit(t)
  ? [units.filter((u) => u.endsWith(':guy')), units.filter((u) => u.endsWith(':girl'))]
  : [units]);

// Teams balanced by rank: a snake draft (1st, 4th, 5th vs 2nd, 3rd, 6th), guys and girls separately.
// `groups` hold units in rank order.
function balancedTeams(groups) {
  const a = [], b = [];
  groups.forEach((g) => g.forEach((u, i) => ((i % 4 === 0 || i % 4 === 3) ? a : b).push(u)));
  return [a, b];
}

// A bracket's units in rank order for its final: by bracket games since the split, ties (and anyone
// unplayed) by the order they went in, which is the round robin rank.
function ordered(t, regs, units) {
  const from = t.brackets.at;
  if (!S.hasScores(t, from)) return units;
  const st = S.standings(t, regs, null, { from, units: new Set(units) });
  const rk = {};
  (st.split ? st.guys.concat(st.girls) : st.pairs).forEach((x) => { rk[x.unit] = x.rank == null ? 1e9 : x.rank; });
  const pos = new Map(units.map((u, i) => [u, i]));
  return units.slice().sort((a, b) => (rk[a] || 1e9) - (rk[b] || 1e9) || pos.get(a) - pos.get(b));
}

// The next round after the split: each bracket on its own court, Upper first. `final`: the final round,
// where each bracket's best 6 per group per court play one game on balanced teams and the rest (its bottom) sit out.
function nextBracketRound(t, regs, prevRounds, { final = false } = {}) {
  const tiers = members(t, regs);
  const tc = tierCourts(t);
  const split = isSplit(t);
  const regular = (units, courts) => sched.roundFromGroups(groupsOf(t, units), courts, prevRounds, split, t.brackets.at);
  // The final: a bracket's best 6 per group on its first court, the next 6 on the next, each on balanced teams.
  // A bracket with more people than its courts hold plays it with its best; its lowest-ranked sit out.
  const finalOf = (units, courts) => {
    const groups = groupsOf(t, ordered(t, regs, units));
    const sizes = groups.map((g) => g.length);
    if (Math.min(...sizes) < 2) return regular(units, courts);
    const chunks = Math.min(courts, Math.ceil(Math.max(...sizes) / 6));
    const cs = [];
    // An even number per court so the teams match; with an odd number the lowest-ranked sits out.
    const even = (x) => x.slice(0, x.length - (x.length % 2));
    for (let c = 0; c < chunks; c++) cs.push(balancedTeams(groups.map((g) => even(g.slice(c * 6, c * 6 + 6)))));
    const played = cs.filter(([a, b]) => a.length && b.length);
    const on = new Set(played.flat(2));
    return { courts: played, sitting: units.filter((u) => !on.has(u)) };
  };
  const play = final ? finalOf : regular;
  const parts = [];
  if (tc) tiers.forEach((u, i) => parts.push([i, play(u, tc[i])]));
  else {
    // Taking turns: one bracket a round, Upper first; the final is the Upper bracket's.
    const turn = final ? 0 : (prevRounds.length - t.brackets.at) % tiers.length;
    tiers.forEach((u, i) => parts.push([i, i === turn ? play(u, 1) : { courts: [], sitting: u }]));
  }
  const round = {
    courts: parts.flatMap(([, r]) => r.courts),
    brackets: parts.flatMap(([i, r]) => r.courts.map(() => i)),
    sitting: parts.flatMap(([, r]) => r.sitting),
    split,
    tiers: tiers.length,
    startedAt: new Date().toISOString()
  };
  if (final) round.final = true;
  return round;
}

// Index of the final round, or -1.
const finalIndex = (t) => (t.rounds || []).findIndex((r) => r.final);

// Who won the Upper bracket's first court in the final (empty until it has a score).
function finalWinners(r) {
  const c = (r.brackets || []).findIndex((x) => tierIndex(x) === 0);
  const sc = c >= 0 && (r.scores || [])[c];
  if (!sc || sc[0] === sc[1]) return new Set();
  return new Set(r.courts[c][sc[0] > sc[1] ? 0 : 1]);
}

// Ties broken by an earlier rank (the round robin): rows come in ranked; ranks stay shared only when both tie.
function breakTies(rows, prior) {
  const P = (u) => (prior[u] == null ? 1e9 : prior[u]);
  rows.sort((a, b) => (a.rank == null) - (b.rank == null) || (a.rank || 0) - (b.rank || 0) || P(a.unit) - P(b.unit));
  let prev = null;
  rows.forEach((r, i) => {
    if (r.rank == null) return;
    const same = prev && prev.rank0 === r.rank && P(prev.unit) === P(r.unit);
    r.rank0 = r.rank;
    r.rank = same ? prev.rank : i + 1;
    prev = r;
  });
  return rows;
}
const rowsOf = (st) => (st.split ? [st.guys, st.girls] : [st.pairs]);

// Each bracket's standings: `since` = bracket rounds before the final (null if it went straight to the final),
// `final` = the final game (null until it starts). The prize is marked in the Upper bracket: the winning team of
// its final, or with no final, the top 3 per group since the split, ties broken by round robin rank.
function bracketStandings(t, regs) {
  const tiers = members(t, regs);
  const b = t.brackets;
  const fi = finalIndex(t);
  const withFinal = fi >= 0 || roundPlan(t).final;
  const mix = S.standings(t, regs, null, { to: b.at });
  const prior = {};
  rowsOf(mix).forEach((rows) => rows.forEach((x) => { prior[x.unit] = x.rank; }));
  return tiers.map((units, i) => {
    const set = new Set(units);
    const since = fi === b.at ? null : S.standings(t, regs, null, { from: b.at, to: fi >= 0 ? fi : undefined, units: set });
    const final = fi >= 0 ? S.standings(t, regs, null, { from: fi, to: fi + 1, units: set }) : null;
    if (since) rowsOf(since).forEach((rows) => breakTies(rows, prior));
    if (i === 0 && withFinal && final) {
      const won = finalWinners(t.rounds[fi]);
      rowsOf(final).forEach((rows) => rows.forEach((x) => { x.prize = won.has(x.unit) || won.has(x.unit.split(':')[0]); }));
    }
    if (i === 0 && !withFinal && since) rowsOf(since).forEach((rows) => rows.forEach((x) => { x.prize = x.played > 0 && x.rank != null && x.rank <= PRIZE_PLACES; }));
    return { name: tierName(i, tiers.length), since, final };
  });
}

module.exports = { makeBrackets, layout, tierName, tierIndex, tiersOf, tierCourts, balancedTeams, nextBracketRound, bracketStandings, members, finalIndex, PRIZE_PLACES };
