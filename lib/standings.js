// Standings by point differential. Every scored game gives each player on a team that team's
// points for and against. Players are ranked by average point differential per game (so being
// one game behind someone doesn't matter), then win %, then average points scored.
//
// Rounds store teams as unit ids: a pair id (partners together) or "<pairId>:guy" / "<pairId>:girl"
// (partners split up). Stats are always kept per person ("<pairId>:guy"), then combined for pairs.

const blank = () => ({ played: 0, w: 0, l: 0, t: 0, pf: 0, pa: 0 });
const personKeys = (team) => team.flatMap((u) => (u.includes(':') ? [u] : [u + ':guy', u + ':girl']));

function addGame(st, mine, theirs) {
  st.played++; st.pf += mine; st.pa += theirs;
  if (mine > theirs) st.w++; else if (mine < theirs) st.l++; else st.t++;
}
function sum(a, b) {
  const s = blank();
  Object.keys(s).forEach((k) => { s[k] = a[k] + b[k]; });
  return s;
}
function finish(st) {
  const diff = st.pf - st.pa;
  return Object.assign({}, st, {
    diff,
    perGame: st.played ? diff / st.played : 0,
    winPct: st.played ? (st.w + st.t / 2) / st.played : 0,
    pfPerGame: st.played ? st.pf / st.played : 0
  });
}

// Per-person stats for one tournament: { "<pairId>:guy": stats, ... }. Counts rounds from index `from` up to (not including) `to`.
function personStats(t, from = 0, to) {
  const m = {};
  (t.rounds || []).slice(from, to).forEach((r) => (r.scores || []).forEach((s, c) => {
    if (!s || !r.courts[c]) return;
    r.courts[c].map(personKeys).forEach((team, side) => team.forEach((k) => {
      m[k] = m[k] || blank();
      addGame(m[k], s[side], s[1 - side]);
    }));
  }));
  return m;
}

// Sort and give ranks; rows with the same numbers share a rank. People with no scored games go last, unranked.
function rank(rows) {
  rows.sort((a, b) => (b.played > 0) - (a.played > 0) || b.perGame - a.perGame || b.winPct - a.winPct || b.pfPerGame - a.pfPerGame || a.name.localeCompare(b.name));
  let prev = null;
  rows.forEach((r, i) => {
    const same = prev && prev.played && r.played && prev.perGame === r.perGame && prev.winPct === r.winPct && prev.pfPerGame === r.pfPerGame;
    r.rank = r.played ? (same ? prev.rank : i + 1) : null;
    prev = r;
  });
  return rows;
}

const lower = (e) => String(e || '').trim().toLowerCase();

// Totals across a set of tournaments, matched by email. Players without an email aren't counted.
// tournaments: [{ t, regs }]. Returns Map email -> { name, gender, events, ...stats }
function overall(list) {
  const out = new Map();
  list.forEach(({ t, regs }) => {
    const ps = personStats(t);
    regs.forEach((r) => ['guy', 'girl'].forEach((who) => {
      const email = lower(r[who + 'Email']);
      const st = ps[r.id + ':' + who];
      if (!email || !st) return;
      const cur = out.get(email) || Object.assign(blank(), { name: r[who + 'Name'], gender: who, events: 0, lastDate: '' });
      Object.assign(cur, sum(cur, st));
      cur.events++;
      if ((t.date || '') >= cur.lastDate) { cur.lastDate = t.date || ''; cur.name = r[who + 'Name']; }
      out.set(email, cur);
    }));
  });
  return out;
}

// Standings for one tournament: per person (guys and girls apart) when partners split up, per pair otherwise.
// overallMap (optional) adds each row's all-events numbers.
// from / to: only count rounds in that range (round robin = before the playoffs, playoffs = from the split).
// units: only include these unit ids (a bracket).
function standings(t, regs, overallMap, { from = 0, to, units = null } = {}) {
  const ps = personStats(t, from, to);
  const get = (k) => ps[k] || blank();
  const all = (email) => (overallMap && email && overallMap.get(lower(email))) || null;
  const included = units ? regs : regs.filter((r) => r.confirmed || get(r.id + ':guy').played || get(r.id + ':girl').played);
  const inSet = (u) => !units || units.has(u);
  const person = (r, who) => {
    const o = all(r[who + 'Email']);
    return Object.assign(finish(get(r.id + ':' + who)), { unit: r.id + ':' + who, name: r[who + 'Name'], hasEmail: !!r[who + 'Email'], overall: o ? finish(o) : null });
  };
  if (t.partners === 'split') {
    return {
      split: true,
      guys: rank(included.filter((r) => inSet(r.id + ':guy')).map((r) => person(r, 'guy'))),
      girls: rank(included.filter((r) => inSet(r.id + ':girl')).map((r) => person(r, 'girl')))
    };
  }
  return {
    split: false,
    pairs: rank(included.filter((r) => inSet(r.id)).map((r) => {
      const g = get(r.id + ':guy'), h = get(r.id + ':girl');
      // Partners normally play every game together, so their numbers match; if the mode changed mid-event, use whoever played more.
      const st = g.played >= h.played ? g : h;
      const og = all(r.guyEmail), oh = all(r.girlEmail);
      const o = og && oh ? sum(og, oh) : og || oh;
      return Object.assign(finish(st), { unit: r.id, name: `${r.guyName} & ${r.girlName}`, hasEmail: !!(r.guyEmail || r.girlEmail), overall: o ? finish(o) : null });
    }))
  };
}

const hasScores = (t, from = 0, to) => (t.rounds || []).slice(from, to).some((r) => (r.scores || []).some(Boolean));

module.exports = { standings, overall, rank, finish, hasScores, personStats };
