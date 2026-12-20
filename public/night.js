// "Your night at a glance": the graphic under the Format settings. Shared by the server (first render) and the
// browser (live updates as settings change). Draws, from the same round math as the rest of the app:
//   1. a timeline of every round, coloured by phase (round robin, brackets, final), with rough times;
//   2. who plays where in each phase: little courts with a dot per player (or pair) and a bench for who sits out,
//      grouped by bracket;
//   3. games each, per bracket: exact counts for round robin, bracket and final games.
// t: { hours, courts, maxPairs, partners, start, splitAfter, final, bracketCourts, bracketSizes }. Returns an HTML string.
(function (root) {
  const S = typeof module !== 'undefined' && module.exports ? require('./schedule') : root.Schedule;

  const range = (a, b) => (a === b ? 'Round ' + a : 'Rounds ' + a + '–' + b);
  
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
    for (let c = 0; c < Math.max(1, Math.ceil(onRR / 6)); c++) mix += court('Court ' + S.courtName(c), Math.min(6, onRR - c * 6));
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
          for (let c = 0; c < x.courts; c++) cs += plays && c < used ? court('Court ' + S.courtName(at - 1 + c), Math.min(6, on - c * 6)) : '';
          const where = lay.courts ? S.courtRange(at, x.courts) : 'takes turns on court A';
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

    // 2b. A sample round robin with a full house: who plays on which team (A1 vs A2 on court A, B1 vs B2 on court B...)
    // and who sits out, round by round. People are numbered (guys and girls, or pairs); the real one is built from who
    // signs up (Courts tab), the same way: whoever has played least goes on next, so games differ by at most one.
    out += sample(t, rp, n, courts, split, roundAt);

    // 3. Games each, exactly, for a full house. The scheduler always puts whoever has played least on next, so in
    // each phase games differ by at most one: `low` each, and `extra` (per group) get one more. Who gets the extra
    // round robin game isn't known ahead of time, so each bracket's total is a range.
    const lay = tiers ? S.bracketLayout(n, courts, S.patternOf(t), S.sizesOf(t)) : null;
    const turns = tiers && tiers.length > 1 && !lay.courts ? tiers.length : 1;
    const even2 = (x) => x - (x % 2);
    // People on court in the final: the best 6 per group on each of the bracket's courts, an even number on each.
    const finalOn = (size, cs) => { let on = 0; for (let c = 0; c < Math.min(cs, Math.ceil(size / 6)); c++) on += even2(Math.min(6, size - c * 6)); return on; };
    const share = (total, size) => ({ low: size ? Math.floor(total / size) : 0, extra: size ? total % size : 0 });
    const g = S.gamesSplit(n, courts, rp.rr);
    const rows = (tiers || [{ size: n, courts, name: 'Everyone' }]).map((x, i) => {
      // Bracket rounds this bracket plays: all of them, or with one court, every `turns`-th one (Upper first).
      const myRounds = turns === 1 ? rp.bracket : i < rp.bracket ? Math.floor((rp.bracket - i - 1) / turns) + 1 : 0;
      const br = tiers && rp.bracket ? share(S.slots(x.size, x.courts) * myRounds, x.size) : { low: 0, extra: 0 };
      const on = tiers && rp.final && (turns === 1 || i === 0) ? Math.min(x.size, finalOn(x.size, x.courts)) : 0;
      const fin = { low: on === x.size ? 1 : 0, extra: on === x.size ? 0 : on };
      const parts = [g].concat(tiers ? [br] : []).concat(tiers && rp.final ? [fin] : []);
      const min = parts.reduce((m, p) => m + p.low, 0), max = parts.reduce((m, p) => m + p.low + (p.extra ? 1 : 0), 0);
      const avg = (p) => p.low + p.extra / (x.size || 1);
      return { label: x.name + (tiers ? ' · ' + x.size * 2 : ''), size: x.size, rr: g, br, fin, on, min, max, bars: [avg(g), tiers ? avg(br) : 0, tiers ? avg(fin) : 0] };
    });
    // "4" or "4–5 (24 play 4, 12 play 5)", counted in players.
    const dist = (p, size) => (p.extra ? (p.low) + '–' + (p.low + 1) + ' (' + (size - p.extra) * 2 + ' play ' + p.low + ', ' + p.extra * 2 + ' play ' + (p.low + 1) + ')' : String(p.low));
    const max = Math.max(...rows.map((r) => r.bars[0] + r.bars[1] + r.bars[2])) || 1;
    out += '<section><h3 class="ng-h">Games each</h3><div class="ng-games">'
      + rows.map((r) => '<div class="ng-grow"><span>' + r.label + '</span><div class="ng-bar" aria-hidden="true"><i class="rr" style="width:' + (r.bars[0] / max) * 100 + '%"></i>'
        + (r.bars[1] ? '<i class="br" style="width:' + (r.bars[1] / max) * 100 + '%"></i>' : '') + (r.bars[2] ? '<i class="fin" style="width:' + (r.bars[2] / max) * 100 + '%"></i>' : '') + '</div><b>' + (r.min === r.max ? r.min : r.min + '–' + r.max) + '</b>'
        + '<div class="ng-gdetail">Round robin ' + (tiers ? (g.extra ? g.low + '–' + (g.low + 1) : g.low) : dist(r.rr, n))
        + (tiers && rp.bracket ? ' · brackets ' + dist(r.br, r.size) : '')
        + (tiers && rp.final ? ' · final ' + (r.on === r.size ? '1' : r.on ? r.on * 2 + ' play, ' + (r.size - r.on) * 2 + ' sit out' : '0, sits out') : '')
        + '</div></div>').join('')
      + '</div><div class="ng-legend"><span><span class="ng-key rr"></span>round robin: ' + (g.even ? g.low + ' each, equal' : 'not equal, ' + (n - g.extra) * 2 + ' play ' + g.low + ' and ' + g.extra * 2 + ' play ' + (g.low + 1)) + '</span>'
      + (rp.bracket ? '<span><span class="ng-key br"></span>bracket games</span>' : '')
      + (rp.final ? '<span><span class="ng-key fin"></span>final</span>' : '') + dots + '</div></section>';
    return out;
  }

  // Deterministic shuffle (the same on the server and in the browser), so the sample doesn't jump around.
  function shuffled(list, seed) {
    const a = list.slice();
    let x = seed * 9301 + 49297;
    for (let i = a.length - 1; i > 0; i--) {
      x = (x * 9301 + 49297) % 233280;
      const j = Math.floor((x / 233280) * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // The sample round robin, as a table: one row per round, one column per team, then who sits out.
  function sample(t, rp, n, courts, split, roundAt) {
    const on = S.slots(n, courts);
    if (!on || !rp.rr) return '';
    const used = Math.max(1, Math.ceil(on / 6)), perCourt = on / used, sit = n - on;
    // Sitting out goes round in turn (the next `sit` people each round), so everyone sits as often as everyone else.
    // Guys and girls are numbered separately (they're not partners), so guy 3 and girl 3 sitting together means nothing.
    const groups = split ? [['g', 0], ['h', 0]] : [['p', 0]];
    const games = groups.map(() => Array(n).fill(0));
    const rows = [];
    for (let r = 0; r < rp.rr; r++) {
      const teams = [];
      for (let c = 0; c < used * 2; c++) teams.push([]);
      const bench = [];
      groups.forEach(([kind, offset], gi) => {
        const out = new Set();
        for (let i = 0; i < sit; i++) out.add((offset + r * sit + i) % n);
        const playing = shuffled([...Array(n).keys()].filter((i) => !out.has(i)), r * 7 + gi * 31 + 1);
        playing.forEach((i, k) => {
          const c = Math.floor(k / perCourt), side = k % perCourt < Math.ceil(perCourt / 2) ? 0 : 1;
          teams[c * 2 + side].push([kind, i]);
          games[gi][i]++;
        });
        [...out].sort((a, b) => a - b).forEach((i) => bench.push([kind, i]));
      });
      teams.forEach((team) => team.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] === 'g' ? -1 : 1)));
      rows.push({ r, teams, bench });
    }
    // data-p ("g5", "h12", "p3") lets the page highlight everywhere one person plays when you point at them (public/app.js).
    const label = { g: 'Guy', h: 'Girl', p: 'Pair' };
    const chip = ([kind, i]) => '<span class="ng-chip ' + kind + '" data-p="' + kind + (i + 1) + '" title="' + label[kind] + ' ' + (i + 1) + '">' + (i + 1) + '</span>';
    const cell = (list) => '<td>' + (list.length ? list.map(chip).join('') : '<span class="ng-none">–</span>') + '</td>';
    const heads = [];
    for (let c = 0; c < used; c++) heads.push(S.courtName(c) + '1', S.courtName(c) + '2');
    // Games each in the sample: "guys 1–8 play 5, 9–16 play 4".
    const tally = groups.map(([kind], gi) => {
      const by = {};
      games[gi].forEach((g, i) => { (by[g] = by[g] || []).push(i + 1); });
      const name = kind === 'g' ? 'Guys' : kind === 'h' ? 'Girls' : 'Pairs';
      const nums = (l) => (l.length === n ? 'all' : l.length > 3 && l[l.length - 1] - l[0] === l.length - 1 ? l[0] + '–' + l[l.length - 1] : l.join(', '));
      return name + ': ' + Object.keys(by).sort((a, b) => b - a).map((g) => nums(by[g]) + ' play ' + g).join(' · ');
    });
    return '<section data-sched><h3 class="ng-h">Sample round robin</h3>'
      + '<p class="ng-note">With a full house of ' + n * 2 + ': ' + (split ? 'guys <span class="ng-chip g">1</span>–' + n + ' and girls <span class="ng-chip h">1</span>–' + n : 'pairs <span class="ng-chip p">1</span>–' + n)
      + '. Each court is two teams, ' + heads.slice(0, 2).join(' vs ') + (used > 1 ? ', ' + heads.slice(2, 4).join(' vs ') : '') + (used > 2 ? '…' : '') + '. The real schedule is built from who signs up, on the Courts tab.</p>'
      + '<div class="ng-sample-wrap"><table class="ng-sample"><thead><tr><th>Round</th>' + heads.map((h) => '<th data-team="' + h + '">' + h + '</th>').join('') + (sit ? '<th>Sit out</th>' : '') + '</tr></thead><tbody>'
      + rows.map((row) => '<tr data-round="' + (row.r + 1) + '"><th>' + (row.r + 1) + '<span>' + S.fmtTime(roundAt(row.r + 1)) + '</span></th>' + row.teams.map(cell).join('') + (sit ? cell(row.bench) : '') + '</tr>').join('')
      + '</tbody></table></div><p class="ng-note ng-hl-note" aria-live="polite">Point at (or tap) a number to see all of that person\'s games.</p><p class="ng-note">' + tally.join('<br>') + '</p></section>';
  }

  const api = { render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Night = api;
})(this);
