// Shared by the server and the browser: time formatting, how many people fit on court, how many
// rounds fit in the time, and which player counts give everyone the same number of games.
(function (root) {
  function fmtTime(min) {
    const h = Math.floor(min / 60) % 24, m = min % 60;
    const ap = h >= 12 ? 'PM' : 'AM';
    return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + ' ' + ap;
  }

  // Timing assumptions (fixed, and shown on the form): a round is one game to 21, about 21 minutes
  // including rotating people on and off. The first round starts within 10 minutes of the start time,
  // and the last round may run up to 5 minutes past the end. So 3 hours fits 8 rounds and 4 hours 11.
  const POINTS_TO = 21, ROUND_MIN = 21;
  const START_BUFFER = 10, GRACE = 5;
  const minPerRound = () => ROUND_MIN;
  const roundsFor = (hours) => Math.max(1, Math.floor((hours * 60 - START_BUFFER + GRACE) / ROUND_MIN));
  const PER_COURT = 6; // per side of the split: 6 guys + 6 girls, or 6 pairs, on each court
  const MAX_PLAYERS = 120;

  // Spots on court each round for one group (guys, girls, or pairs) of size n. Matches lib/schedule.js capacity().
  function slots(n, courts) {
    if (n < 2) return 0;
    if (n < PER_COURT) return n - (n % 2);
    return Math.min(courts, Math.floor(n / PER_COURT)) * PER_COURT;
  }

  // Round robin games per person with n per group: everyone gets `low`, `extra` of each group get one more.
  function gamesSplit(n, courts, rounds) {
    const total = slots(n, courts) * rounds;
    return { low: Math.floor(total / n), extra: total % n, even: total % n === 0 };
  }

  // Player counts (always even: half guys, half girls) that fill every court and give everyone the same
  // number of round robin games. Filling every court exactly always qualifies, so the list is never empty.
  function evenCounts(courts, rounds, min = 0) {
    const out = [];
    for (let n = PER_COURT * courts; n * 2 <= MAX_PLAYERS; n++) {
      if (n * 2 >= min && gamesSplit(n, courts, rounds).even) out.push(n * 2);
    }
    return out;
  }

  // The night in up to three parts:
  //   1. Round robin: everyone mixed, fewest games first.
  //   2. Brackets (optional): split by the standings into one bracket per court (court 1 = Upper, for the prize),
  //      teams reshuffled within each bracket. Starts after round `splitAfter`: 'half' (the default) or a number.
  //   3. Final (optional, on by default): the last round; each bracket plays one game on teams balanced by rank.
  // Older tournaments only have playoffFormat: 'final' or 'none'.
  const SPLITS = [
    { id: 'none', label: 'No split' },
    { id: 'half', label: 'Halfway' },
    { id: 'custom', label: 'After round…' }
  ];
  const splitOf = (t) => (t.splitAfter == null ? 'none' : t.splitAfter === 'half' ? 'half' : 'custom');
  const hasFinal = (t) => (t.final != null ? !!t.final : t.playoffFormat !== 'none');

  // How the courts are shared out between brackets, Upper first: [1, 1, 1] (one each, the default), [2, 1], [1, 2]...
  // Each bracket gets 6 guys + 6 girls (6 pairs) per court; the last one takes everyone left.
  // All patterns up to 4 courts; with 5 or 6, up to 3 brackets (and one per court).
  function courtPatterns(courts) {
    if (courts < 2) return [];
    const out = [];
    const rec = (left, cur) => {
      if (!left) { if (cur.length >= 2) out.push(cur); return; }
      for (let k = left; k >= 1; k--) rec(left - k, cur.concat(k));
    };
    rec(courts, []);
    return out.filter((p) => courts <= 4 || p.length <= 3 || p.every((x) => x === 1)).sort((a, b) => b.length - a.length);
  }
  function patternOf(t) {
    const c = t.courts || 1, p = t.bracketCourts;
    if (c < 2) return [];
    if (Array.isArray(p) && p.length >= 2 && p.every((x) => x >= 1) && p.reduce((a, b) => a + b, 0) === c) return p;
    return Array(c).fill(1);
  }
  // How bracket sizes are picked: 'full' (the default) gives the Upper bracket (and any middle one) exactly
  // 6 per court so it never sits out, and the last bracket takes everyone left, so it does all the sitting.
  // 'even' sizes every bracket by its share of the courts, so everyone sits out about as much and plays about
  // as many games; the Upper bracket then sits out too, and its best play the final.
  const SIZES = [
    { id: 'full', label: 'Upper never sits out' },
    { id: 'even', label: 'Even games for everyone' }
  ];
  // Only with a split: with just a final, the Upper bracket is its top 6 per court either way.
  const sizesOf = (t) => (t.bracketSizes === 'even' && splitOf(t) !== 'none' ? 'even' : 'full');
  // How a group of n splits into brackets: `sizes` of every bracket but the last (which takes the rest), and
  // `courts` per bracket (null: the brackets take turns on one court). Each bracket gets 6 per court from the
  // court pattern; when there aren't enough people, the last brackets merge. Small events split in two: the
  // top half (an even number, at most 6) on court 1, the rest on the other courts. With `mode` 'even' and
  // more people than the courts hold, the sitting is shared out instead: every bracket fills its courts, and the
  // people who'll sit go one at a time to the bracket sitting out least, so everyone plays about as much. With one
  // court the two brackets are halves. Used by lib/brackets.js.
  function bracketLayout(n, courts, pattern, mode) {
    const even = mode === 'even';
    const half = Math.ceil(n / 2), small = Math.max(1, Math.min(6, half - (half % 2)));
    if (courts < 2) return { sizes: [even ? Math.max(small, Math.floor(n / 2)) : small], courts: null };
    let p = pattern.slice();
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    while (p.length > 1 && 6 * sum(p.slice(0, -1)) > n - 2) p = p.slice(0, -2).concat(p[p.length - 2] + p[p.length - 1]);
    if (p.length < 2) return { sizes: [small], courts: [1, courts - 1] };
    const total = sum(p);
    if (!even || n <= 6 * total) return { sizes: p.slice(0, -1).map((c) => 6 * c), courts: p };
    // Fill every court, then hand out the people who'll sit one at a time, each to the bracket that sits out the
    // least so far (the biggest share of its group on court; ties go to the lower bracket).
    const sizes = p.map((c) => 6 * c);
    for (let left = n - 6 * total; left > 0; left--) {
      let pick = 0;
      sizes.forEach((sz, i) => { if ((6 * p[i]) / sz >= (6 * p[pick]) / sizes[pick]) pick = i; });
      sizes[pick]++;
    }
    return { sizes: sizes.slice(0, -1), courts: p };
  }
  // Everyone in each bracket, Upper first, per group (guys, girls or pairs): [7, 8].
  function bracketCounts(n, courts, pattern, mode) {
    const lay = bracketLayout(n, courts, pattern, mode);
    return lay.sizes.concat([n - lay.sizes.reduce((a, b) => a + b, 0)]);
  }
  // "14 + 16 players" (each bracket counts guys and girls).
  const countsText = (t, mode) => bracketCounts(t.maxPairs, t.courts, patternOf(t), mode).map((k) => k * 2).join(' + ') + ' players';
  const patternText = (p) => p.join(' + ');
  // Courts are lettered A, B, C... (index 0 = A); their two teams are A1 and A2 (lib/schedule.js teamName).
  const courtName = (i) => String.fromCharCode(65 + i);
  // from: 1-based court number. "court A", "courts B–C".
  const courtRange = (from, k) => (k === 1 ? 'court ' + courtName(from - 1) : 'courts ' + courtName(from - 1) + '–' + courtName(from + k - 2));
  const tierLabel = (i, k) => (i === 0 ? 'Upper' : i === k - 1 ? 'Lower' : k === 3 ? 'Middle' : 'Bracket ' + (i + 1));
  // "Upper on court 1 (top 6 guys and 6 girls), Lower on courts 2–3 (everyone else)"; with even sizes,
  // "Upper on court 1 (the top third), Lower on courts 2–3 (the rest), everyone taking turns sitting out".
  const FRAC = { '1/2': 'half', '1/3': 'third', '2/3': 'two thirds', '1/4': 'quarter', '3/4': 'three quarters', '1/5': 'fifth', '2/5': 'two fifths', '3/5': 'three fifths', '4/5': 'four fifths', '1/6': 'sixth', '5/6': 'five sixths' };
  const frac = (a, b) => { const g = (x, y) => (y ? g(y, x % y) : x), d = g(a, b); return FRAC[a / d + '/' + b / d] || a + ' of ' + b + ' courts\' worth'; };
  function bracketsText(t) {
    const p = patternOf(t), who = (k) => (t.partners === 'split' ? 6 * k + ' guys and ' + 6 * k + ' girls' : 6 * k + ' pairs');
    const even = sizesOf(t) === 'even';
    if (!p.length) return 'two brackets, Upper (' + (even ? 'the top half' : 'the top ' + who(1) + ' or so') + ') and Lower, taking turns on the court';
    const total = p.reduce((a, b) => a + b, 0);
    let at = 1;
    return p.map((k, i) => {
      const last = i === p.length - 1;
      const s = tierLabel(i, p.length) + ' on ' + courtRange(at, k) + ' ('
        + (last ? (even ? 'the rest' : 'everyone left' + (i ? ', taking turns sitting out' : '')) : (i ? 'the next ' : 'the top ') + (even ? frac(k, total) : who(k))) + ')';
      at += k;
      return s;
    }).join(', ') + (even ? ', sized by their courts so everyone takes turns sitting out' : '');
  }

  // Rounds for a tournament: the total that fits the time, split into round robin, bracket and final rounds.
  // `rr` (round robin rounds) is what equal playing time is worked out on.
  function roundPlan(t) {
    const total = roundsFor(t.hours || 4);
    const final = hasFinal(t) && total > 1 ? 1 : 0;
    const avail = total - final;
    let rr = avail;
    const sp = splitOf(t);
    if (sp !== 'none' && avail >= 2) rr = sp === 'half' ? Math.ceil(avail / 2) : Math.max(1, Math.min(avail - 1, parseInt(t.splitAfter, 10) || 1));
    const bracket = avail - rr;
    return { total, rr, bracket, final, playoffs: bracket + final, split: bracket > 0 };
  }

  // 6v6 per court, so 12 players (6 pairs) on each court.
  function plan(t) {
    const players = t.maxPairs * 2;
    const onCourt = Math.min(players, t.courts * 12);
    const sitting = Math.max(0, players - onCourt);
    const short = players < t.courts * 12;
    const pastMidnight = t.start + t.hours * 60 > 24 * 60;
    const rp = roundPlan(t);
    const g = gamesSplit(t.maxPairs, t.courts, rp.rr);
    return {
      players, onCourt, sitting,
      rounds: rp.total, playoffs: rp.playoffs, rr: rp.rr, bracket: rp.bracket, final: rp.final,
      games: g.low, even: g.even,
      warning: short
        ? 'Not enough players to fill ' + t.courts + ' court' + (t.courts > 1 ? 's' : '') + ' of 6v6. You need ' + t.courts * 6 + ' pairs, or use fewer courts.'
        : pastMidnight ? 'This runs past midnight.' : ''
    };
  }

  // "11 rounds: 5 round robin + 5 in brackets + final · 4 round robin games each"
  function roundsLine(t) {
    const p = plan(t);
    return p.rounds + ' round' + (p.rounds > 1 ? 's' : '') + ': ' + phaseText(p) + ' · ' + (p.even ? p.games : p.games + '–' + (p.games + 1)) + ' round robin games each';
  }
  // "5 round robin + 5 in brackets + final" (anything with rr / bracket / final).
  function phaseText(p) {
    return p.rr + ' round robin' + (p.bracket ? ' + ' + p.bracket + ' in brackets' : '') + (p.final ? ' + final' : '');
  }

  // One line on how the playoffs work, for the form and the tournament page.
  function playoffLine(t) {
    const rp = roundPlan(t);
    const range = (a, b) => (a === b ? 'Round ' + a : 'Rounds ' + a + '–' + b);
    const parts = [range(1, rp.rr) + ': round robin, everyone mixed.'];
    if (rp.split) parts.push(range(rp.rr + 1, rp.rr + rp.bracket) + ': brackets. The standings split everyone into ' + bracketsText(t) + '. Teams are reshuffled within each bracket.');
    if (rp.final) parts.push('Round ' + rp.total + ': the final. ' + (rp.split ? '' : 'The standings split everyone into ' + bracketsText(t) + '. ') + 'Each court plays one game, ranked within its bracket (best on the first court) on teams balanced by rank (1st, 4th, 5th vs 2nd, 3rd, 6th). If a bracket has more people than its courts hold, its lowest-ranked sit out. The winning team on court A takes the prize.');
    else if (rp.split) parts.push('The prize goes to the top 3 ' + (t.partners === 'split' ? 'guys and top 3 girls' : 'pairs') + ' in the Upper bracket by point differential, ties broken by round robin rank.');
    else parts.push('The round robin standings decide the prize.');
    return parts.join(' ');
  }


  // The working behind a format, step by step, so organizers can check it.
  function mathLines(t) {
    const p = plan(t), mins = t.hours * 60, per1 = ROUND_MIN, auto = roundsFor(t.hours);
    const over = auto * per1 - (mins - START_BUFFER);
    const side = t.maxPairs, spots = slots(side, t.courts), total = spots * p.rr;
    const per = t.partners === 'split' ? 'guys (and the same for girls)' : 'pairs';
    const lines = [
      'Rounds: ' + t.hours + ' hours = ' + mins + ' min. Minus ' + START_BUFFER + ' min to get started = ' + (mins - START_BUFFER) + ' min. ÷ ' + per1 + ' min = ' + (Math.round(((mins - START_BUFFER) / per1) * 100) / 100)
        + ' → ' + auto + ' rounds (' + Math.round(auto * per1) + ' min' + (over > 0 ? ', the last one running about ' + Math.round(over) + ' min past the end' : '') + ').',
      'Round robin: ' + p.rounds + ' rounds' + (p.bracket ? ' − ' + p.bracket + ' in brackets' : '') + (p.final ? ' − 1 for the final' : '') + ' = ' + p.rr + ' round robin rounds. Equal playing time is worked out on these.',
      playoffLine(t),
      'On court: each court takes 6 guys + 6 girls (6 pairs), so ' + t.courts + ' court' + (t.courts > 1 ? 's' : '') + ' fit ' + spots + ' of the ' + side + ' ' + per + ' each round' + (side > spots ? '; ' + (side - spots) + ' sit out.' : '; nobody sits out.'),
      'Games each: ' + spots + ' spots × ' + p.rr + ' rounds = ' + total + ' games to share among ' + side + ' = ' + (Math.round((total / side) * 100) / 100) + '.'
        + (p.even ? ' A whole number, so everyone plays exactly ' + p.games + '.' : ' Not a whole number, so some play ' + (p.games + 1) + ' and some ' + p.games + '.')
    ];
    return lines;
  }

  // Formats that give everyone the same number of round robin games, for some courts and playoffs:
  // one row per length, each with the player counts that come out even. `min` hides counts below it
  // (e.g. who's already confirmed).
  const HOURS = [2, 3, 4, 5, 6];
  // plan: { splitAfter, final } (the rest of a tournament's format).
  function formatsFor(courts, fmt, min = 0) {
    const cap = Math.max(60, courts * 24);
    return HOURS.map((hours) => {
      const rp = roundPlan(Object.assign({}, fmt, { hours }));
      const options = evenCounts(courts, rp.rr, min).filter((p) => p <= cap).map((players) => ({
        players, games: gamesSplit(players / 2, courts, rp.rr).low, sit: Math.max(0, players - courts * 12)
      }));
      return { hours, rounds: rp.total, rr: rp.rr, bracket: rp.bracket, final: rp.final, options };
    });
  }
  // The even format closest to a length and player count (length counts more than a few players).
  function closestFormat(courts, fmt, hours, players, min = 0) {
    let best = null, bestD = Infinity;
    formatsFor(courts, fmt, min).forEach((row) => row.options.forEach((o) => {
      const d = Math.abs(row.hours - hours) * 8 + Math.abs(o.players - players);
      if (d < bestD) { best = { hours: row.hours, players: o.players }; bestD = d; }
    }));
    return best;
  }

  const api = { courtName, bracketLayout, bracketCounts, countsText, SIZES, sizesOf, slots, courtPatterns, patternOf, patternText, bracketsText, tierLabel, courtRange, roundsLine, phaseText, HOURS, formatsFor, closestFormat, SPLITS, splitOf, hasFinal, playoffLine, mathLines, fmtTime, plan, roundPlan, roundsFor, evenCounts, gamesSplit, minPerRound, POINTS_TO, ROUND_MIN, START_BUFFER, GRACE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Schedule = api;
})(this);
