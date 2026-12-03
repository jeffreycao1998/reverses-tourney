// "Your night at a glance": the graphic under the Format settings. Shared by the server (first render) and the
// browser (live updates as settings change). Draws, from the same round math as the rest of the app:
//   1. a timeline of every round, coloured by phase (round robin, brackets, final), with rough times;
//   2. who plays where in each phase: little courts with a dot per player (or pair) and a bench for who sits out,
//      grouped by bracket;
//   3. games each, per bracket, split into round robin, bracket and final games.
// t: { hours, courts, maxPairs, partners, start, splitAfter, final, bracketCourts, bracketSizes }. Returns an HTML string.
(function (root) {
  const S = typeof module !== 'undefined' && module.exports ? require('./schedule') : root.Schedule;

  const range = (a, b) => (a === b ? 'Round ' + a : 'Rounds ' + a + '–' + b);
  const fmtNum = (x) => (Number.isInteger(x) ? String(x) : '≈' + Math.round(x * 10) / 10);

  function render(t) {
    const split = t.partners === 'split';
    const rp = S.roundPlan(t), n = t.maxPairs, courts = t.courts;
    const who = (k) => (split ? k + ' guys + ' + k + ' girls' : k + ' pair' + (k === 1 ? '' : 's'));
    const start = t.start == null ? 18 * 60 : t.start;
    const roundAt = (k) => start + 10 + (k - 1) * 21; // matches the timing assumptions (10 min to start, ~21 min a round)

    // A court: up to 6 per group, half a side. Split up: 3 guys + 3 girls a side; together: pairs (guy and girl dots).
    const court = (name, per, star) => {
      per = Math.max(0, Math.min(6, per));
      const half = Math.ceil(per / 2);
      const side = (k) => {
        let d = '';
        if (split) {
          for (let i = 0; i < 3; i++) d += '<span class="ng-dot ' + (i < k ? 'g' : 'e') + '"></span>';
          for (let i = 0; i < 3; i++) d += '<span class="ng-dot ' + (i < k ? 'h' : 'e') + '"></span>';
        } else for (let i = 0; i < 6; i++) d += '<span class="ng-dot ' + (i < k * 2 ? (i % 2 ? 'h' : 'g') : 'e') + '"></span>';
        return '<div class="ng-side">' + d + '</div>';
      };
      return '<div class="ng-court">' + (star ? '<span class="ng-star">★ Prize</span>' : '')
        + '<div class="ng-sides">' + side(half) + '<div class="ng-net"></div>' + side(per - half) + '</div><div class="ng-cname">' + name + '</div></div>';
    };
    const count = (k) => '<span class="ng-count">' + k * 2 + ' players</span>';
    const bench = (players, note) => {
      if (!players) return '<div class="ng-bench"><span>Nobody sits out</span></div>';
      let d = '';
      for (let i = 0; i < Math.min(players, 24); i++) d += '<span class="ng-dot ' + (i % 2 ? 'h' : 'g') + '"></span>';
      return '<div class="ng-bench"><span>' + note + '</span><span class="ng-bench-dots" aria-hidden="true">' + d + (players > 24 ? '<em>+' + (players - 24) + '</em>' : '') + '</span></div>';
    };

    // 1. Timeline
    const blocks = [];
    for (let k = 1; k <= rp.total; k++) blocks.push(k <= rp.rr ? 'rr' : k <= rp.rr + rp.bracket ? 'br' : 'fin');
    const phases = [['rr', rp.rr, 'Round robin'], ['br', rp.bracket, 'Brackets'], ['fin', rp.final, 'Final']].filter((x) => x[1]);
    let out = '<section><h3 class="ng-h">Your night at a glance</h3>'
      + '<div class="ng-phases" aria-hidden="true">' + phases.map(([c, k, l]) => '<div class="' + c + '" style="flex:' + k + '">' + l + (c === 'fin' ? '' : ' · ' + k) + '</div>').join('') + '</div>'
      + '<div class="ng-tl" role="img" aria-label="' + S.roundsLine(t) + '">' + blocks.map((b, i) => '<div class="ng-blk ' + b + '" title="Round ' + (i + 1) + ', about ' + S.fmtTime(roundAt(i + 1)) + '">' + (b === 'fin' ? '★' : i + 1) + '</div>').join('') + '</div>'
      + '<div class="ng-times"><span>' + S.fmtTime(start) + ' start</span>'
      + (rp.split ? '<span>split ≈ ' + S.fmtTime(roundAt(rp.rr + 1)) + '</span>' : '')
      + (rp.final ? '<span>final ≈ ' + S.fmtTime(roundAt(rp.total)) + '</span>' : '')
      + '<span>' + S.fmtTime(start + t.hours * 60) + ' end</span></div></section>';

    // 2. Who plays where
    const onRR = S.slots(n, courts);
    let mix = '';
    for (let c = 0; c < Math.max(1, Math.ceil(onRR / 6)); c++) mix += court('Court ' + (c + 1), Math.min(6, onRR - c * 6));
    out += '<section><div class="ng-phase-list">'
      + '<div class="ng-phase"><div class="ng-head"><b><span class="ng-tag rr">Round robin</span>' + range(1, rp.rr) + '</b><span>Everyone mixed</span></div>'
      + '<div class="ng-groups"><div class="ng-grp mix"><div class="ng-courts">' + mix + '</div><div class="ng-info"><div class="ng-grp-title">Everyone ' + count(n) + ' <span class="ng-who">' + who(n) + '</span></div>'
      + bench((n - onRR) * 2, (n - onRR) * 2 + ' sit out a round, taking turns') + '</div></div></div></div>';

    let tiers = null;
    if (rp.split || rp.final) {
      const lay = S.bracketLayout(n, courts, S.patternOf(t), S.sizesOf(t));
      const sizes = S.bracketCounts(n, courts, S.patternOf(t), S.sizesOf(t));
      const k = sizes.length;
      tiers = sizes.map((size, i) => ({ size, courts: lay.courts ? lay.courts[i] : 1, name: S.tierLabel(i, k) }));
      const box = (final) => {
        let at = 1;
        return tiers.map((x, i) => {
          const on = final ? Math.min(x.size - (x.size % 2), x.courts * 6) : S.slots(x.size, x.courts);
          const used = Math.max(1, Math.ceil(on / 6));
          let cs = '';
          const plays = lay.courts || !final || i === 0; // with one court, only the Upper bracket plays the final
          for (let c = 0; c < x.courts; c++) cs += plays && c < used ? court('Court ' + (at + c), Math.min(6, on - c * 6)) : '';
          const where = lay.courts ? S.courtRange(at, x.courts) : 'takes turns on court 1';
          if (lay.courts) at += x.courts;
          const desc = i === k - 1 && i > 0 ? 'everyone left · ' + who(x.size) : (i ? 'next ' : 'top ') + who(x.size);
          const sit = (x.size - on) * 2;
          const cls = i === 0 ? 't0' : i === k - 1 ? 'tlow' : 't1';
          return '<div class="ng-grp ' + cls + '"><div class="ng-courts">' + cs + '</div><div class="ng-info"><div class="ng-grp-title">' + x.name + ' ' + count(x.size) + (final && i === 0 ? ' <span class="ng-prize">★ Prize</span>' : '') + ' <span class="ng-who">' + where + ' · ' + desc + '</span></div>'
            + (!lay.courts && !final ? '<div class="ng-bench"><span>Plays every other round</span></div>' : !lay.courts && i > 0 ? '<div class="ng-bench"><span>Sits out the final (one court)</span></div>' : sit || i === 0 ? bench(sit, sit + (final ? ' sit out the final' : ' sit out a round, taking turns')) : '') + '</div></div>';
        }).join('');
      };
      if (rp.split) {
        out += '<div class="ng-phase"><div class="ng-head"><b><span class="ng-tag br">Brackets</span>' + range(rp.rr + 1, rp.rr + rp.bracket) + '</b><span>Split by the standings</span></div>'
          + '<div class="ng-groups">' + box(false) + '</div></div>';
      }
      if (rp.final) {
        out += '<div class="ng-phase"><div class="ng-head"><b><span class="ng-tag fin">Final</span>Round ' + rp.total + '</b><span>' + (rp.split ? 'Teams balanced by rank' : 'Split by the standings, balanced teams') + '</span></div>'
          + '<div class="ng-groups">' + box(true) + '</div></div>';
      }
    }
    out += '</div></section>';
    const dots = (split ? '<span><span class="ng-dot g"></span>guy</span><span><span class="ng-dot h"></span>girl</span>' : '<span><span class="ng-dot g"></span><span class="ng-dot h"></span>a pair</span>')
      + '<span><span class="ng-dot e"></span>empty spot</span>';

    // 3. Games each (on average, for a full house)
    const g = S.gamesSplit(n, courts, rp.rr);
    const rows = tiers
      ? tiers.map((x, i) => {
        const turns = tiers.length > 1 && !S.bracketLayout(n, courts, S.patternOf(t), S.sizesOf(t)).courts ? tiers.length : 1;
        const br = rp.bracket && x.size ? (S.slots(x.size, x.courts) * rp.bracket) / x.size / turns : 0;
        const fin = rp.final && x.size && (turns === 1 || i === 0) ? Math.min(1, Math.min(x.size - (x.size % 2), x.courts * 6) / x.size) : 0;
        return [x.name + ' · ' + x.size * 2, br, fin];
      })
      : [['Everyone', 0, 0]];
    const rr = g.even ? g.low : (g.low * (n - g.extra) + (g.low + 1) * g.extra) / n;
    const max = Math.max(...rows.map(([, b, c]) => rr + b + c)) || 1;
    out += '<section><h3 class="ng-h">Games each</h3><div class="ng-games">'
      + rows.map(([l, b, c]) => '<div class="ng-grow"><span>' + l + '</span><div class="ng-bar" aria-hidden="true"><i class="rr" style="width:' + (rr / max) * 100 + '%"></i>'
        + (b ? '<i class="br" style="width:' + (b / max) * 100 + '%"></i>' : '') + (c ? '<i class="fin" style="width:' + (c / max) * 100 + '%"></i>' : '') + '</div><b>' + fmtNum(rr + b + c) + '</b></div>').join('')
      + '</div><div class="ng-legend"><span><span class="ng-key rr"></span>round robin: ' + (g.even ? g.low + ' each, equal' : g.low + '–' + (g.low + 1) + ', not equal') + '</span>'
      + (rp.bracket ? '<span><span class="ng-key br"></span>bracket games</span>' : '')
      + (rp.final ? '<span><span class="ng-key fin"></span>final</span>' : '') + dots + '</div></section>';
    return out;
  }

  const api = { render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Night = api;
})(this);
