// Picks the next round when the organizer starts it: who plays on which court, on which team,
// and who sits out. Each court is 6v6 = two teams of three pairs. Pairs with the fewest games
// play first (then whoever sat out most recently), and teams are shuffled to avoid repeat
// teammates and opponents, so everyone gets about the same court time however many rounds there are.

const TEAM_NAMES = [
  ['Coral', '#f26b5b'], ['Teal', '#19b39a'], ['Gold', '#f2b632'], ['Indigo', '#6c5ce7'],
  ['Lime', '#8bc34a'], ['Plum', '#a05195'], ['Sky', '#4aa8e8'], ['Rose', '#e86aa0'],
  ['Sand', '#c9a86a'], ['Slate', '#6b7a8f'], ['Mint', '#5fd3b3'], ['Ruby', '#c0392b']
];

const { courtName } = require('../public/schedule');

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// How many courts and pairs fit in one round.
function capacity(pairCount, courts) {
  if (pairCount < 2) return { courtsUsed: 0, perCourt: 0 };
  // Under 6: an even number, so both teams are the same size (one sits out when it's odd).
  if (pairCount < 6) return { courtsUsed: 1, perCourt: pairCount - (pairCount % 2) };
  return { courtsUsed: Math.min(courts, Math.floor(pairCount / 6)), perCourt: 6 };
}

const key = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

// Games played, teammate and opponent counts so far. Games are only counted from round `gamesFrom`
// (playoffs count from the split, so everyone in a bracket starts level).
function history(pairIds, rounds, gamesFrom = 0) {
  const games = {}, lastSat = {}, mates = {}, opps = {};
  pairIds.forEach((id) => { games[id] = 0; lastSat[id] = -1; });
  rounds.forEach((round, idx) => {
    round.courts.forEach(([a, b]) => {
      [a, b].forEach((team) => team.forEach((p, i) => {
        if (p in games && idx >= gamesFrom) games[p]++;
        team.slice(i + 1).forEach((q) => { mates[key(p, q)] = (mates[key(p, q)] || 0) + 1; });
      }));
      a.forEach((p) => b.forEach((q) => { opps[key(p, q)] = (opps[key(p, q)] || 0) + 1; }));
    });
    round.sitting.forEach((p) => { if (p in lastSat) lastSat[p] = idx; });
  });
  return { games, lastSat, mates, opps };
}

// split = false: whole pairs go on teams (3 pairs a side).
// split = true: partners are split up and each team gets 3 guys + 3 girls picked individually.
// Player ids in split mode are "<pairId>:guy" and "<pairId>:girl".
function nextRound(pairIds, courts, prevRounds, split = false) {
  const groups = split
    ? [pairIds.map((id) => id + ':guy'), pairIds.map((id) => id + ':girl')]
    : [pairIds.slice()];
  return roundFromGroups(groups, courts, prevRounds, split);
}

// groups: one list of units per side of the gender split ([pairIds], or [guyKeys, girlKeys]).
// Every team takes the same number from each group. Used directly for upper/lower brackets.
function roundFromGroups(groups, courts, prevRounds, split = false, gamesFrom = 0) {
  const all = [].concat(...groups);
  const { games, lastSat, mates, opps } = history(all, prevRounds, gamesFrom);
  const size = Math.min(...groups.map((g) => g.length));
  const { courtsUsed, perCourt } = capacity(size, courts);
  if (!courtsUsed) return { courts: [], sitting: all, startedAt: new Date().toISOString() };

  // From each group, the ones with the fewest games (then who sat out most recently) play.
  const playing = [], sitting = [];
  groups.forEach((g) => {
    const order = shuffle(g).sort((x, y) => games[x] - games[y] || lastSat[y] - lastSat[x]);
    playing.push(order.slice(0, courtsUsed * perCourt));
    sitting.push(...order.slice(courtsUsed * perCourt));
  });

  // Try many shuffles; keep the one with the fewest repeat teammates / opponents.
  let best = null, bestCost = Infinity;
  for (let attempt = 0; attempt < 400; attempt++) {
    const shuffled = playing.map(shuffle);
    const cs = [];
    let cost = 0;
    for (let c = 0; c < courtsUsed; c++) {
      const a = [], b = [];
      shuffled.forEach((g) => {
        const chunk = g.slice(c * perCourt, (c + 1) * perCourt);
        const half = Math.ceil(chunk.length / 2);
        a.push(...chunk.slice(0, half));
        b.push(...chunk.slice(half));
      });
      [a, b].forEach((team) => team.forEach((p, i) => team.slice(i + 1).forEach((q) => { cost += (mates[key(p, q)] || 0) * 2; })));
      a.forEach((p) => b.forEach((q) => { cost += opps[key(p, q)] || 0; }));
      // When splitting, keep partners on different teams where possible.
      if (split) [a, b].forEach((team) => team.forEach((p) => { if (p.endsWith(':guy') && team.includes(p.slice(0, -4) + ':girl')) cost += 3; }));
      cs.push([a, b]);
    }
    if (cost < bestCost) { best = cs; bestCost = cost; if (cost === 0) break; }
  }
  return { courts: best, sitting, split, startedAt: new Date().toISOString() };
}

// Teams are named for their court and side: A1 vs A2 on court A, B1 vs B2 on court B. Colours tell them apart at a glance.
function teamName(courtIdx, side) {
  const [, color] = TEAM_NAMES[(courtIdx * 2 + side) % TEAM_NAMES.length];
  return { name: courtName(courtIdx) + (side + 1), color };
}

module.exports = { nextRound, roundFromGroups, teamName, history };
