// Server-rendered pages.
const { SIZES, sizesOf, countsText, courtPatterns, bracketsText, patternOf, patternText, courtRange, courtName, HOURS, formatsFor, closestFormat, SPLITS, splitOf, hasFinal, roundsLine, phaseText, playoffLine, mathLines, fmtTime, plan, roundPlan, roundsFor, evenCounts, gamesSplit, minPerRound, POINTS_TO, START_BUFFER, GRACE } = require('../public/schedule');
const sched = require('./schedule');
const stand = require('./standings');
const store = require('./store');
const brk = require('./brackets');
const rrplan = require('./rrplan');
const Night = require('../public/night');

// ---------- auto-escaping templates
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const val = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : v === false || v == null ? '' : esc(v));
function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += val(v) + strings[i + 1]; });
  return new Raw(out);
}

// ---------- shared bits
function parseDate(d) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day);
}
const dateShort = (d) => (d ? parseDate(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const dateLong = (d) => (d ? parseDate(d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : '');
const whenLine = (t) => `${dateLong(t.date)} · ${fmtTime(t.start)} – ${fmtTime(t.start + t.hours * 60)}`;
const signedUp = (iso) => {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
};
const pairName = (r) => `${r.guyName} & ${r.girlName}`;
const statusOf = (t) => (t.status === 'draft' ? ['Draft', 'badge-muted'] : store.isPast(t) ? ['Finished', 'badge-muted'] : store.hasStarted(t) ? ['In progress', 'badge-warn'] : ['Sign-ups open', 'badge-ok']);
const ball = html`<svg class="ball" aria-hidden="true" width="26" height="26" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#fff"/><path d="M16 2a14 14 0 0 1 9 24.7C22 19 15 13 4.6 9.3A14 14 0 0 1 16 2z" fill="#f7c948"/><path d="M2.4 18.6C10 16 19 19 24 27.4A14 14 0 0 1 2.4 18.6z" fill="#19b39a"/><circle cx="16" cy="16" r="14" fill="none" stroke="#1d1640" stroke-width="2"/></svg>`;
const check = html`<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;

function layout(title, body, { user, nav = true, scripts = [], bodyClass = '' } = {}) {
  return String(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ReversesHQ</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/public/styles.css">
</head>
<body class="${bodyClass}">
${nav ? html`<nav class="topnav"><div class="wrap topnav-in">
  <a class="logo" href="/tournaments">${ball}<span>Reverses<b>HQ</b></span></a>
  ${user ? html`<div class="topnav-right">
    <a class="topnav-link" href="/tournaments">Tournaments</a>
    <a class="topnav-link" href="/leaderboard">Leaderboard</a>
    <a class="topnav-link" href="/dashboard">My tournaments</a>
    <a class="topnav-link" href="/account" title="My account">${user.name || user.email}</a>
    <form method="post" action="/signout"><button class="btn btn-white btn-xs" type="submit">Log out</button></form>
  </div>` : html`<div class="topnav-right"><a class="topnav-link" href="/tournaments">Tournaments</a><a class="topnav-link" href="/leaderboard">Leaderboard</a><a class="topnav-link" href="/signin">Log in</a><a class="btn btn-white btn-xs" href="/signup">Sign up</a></div>`}
</div></nav>` : ''}
${body}
${scripts.map((s) => html`<script src="${s}"></script>`)}
</body>
</html>`);
}

const errorBox = (errors) => (errors && errors.length ? html`<div class="alert" role="alert"><b>Fix these and try again:</b><ul>${errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : '');

// ---------- sign up / log in
function authPage(title, card) {
  return layout(title, html`
<main class="wrap page signin">
  <div class="signin-pitch">
    <span class="badge badge-ok">For organizers</span>
    <h1 class="h-hero">Run your own <span class="hl">reverses</span> tourney</h1>
    <p class="lead">Set the date and format, share one link, and we handle signups, waitlists, fair rotations and live standings.</p>
    <ul class="ticks">
      <li>${check}<span>Players sign up from a link. No account needed.</span></li>
      <li>${check}<span>Caps at your limit and starts a waitlist automatically</span></li>
      <li>${check}<span>Even playing time, tracked game by game</span></li>
    </ul>
  </div>
  ${card}
</main>`);
}
const playerNote = html`<p class="small muted rule-top">Just here to play? Open the link your organizer shared. You don't need an account.</p>`;

const genderPills = (gender, legend = "I'm a") => html`<fieldset class="pills-set">
    <legend class="field-label">${legend}</legend>
    <div class="pills">
      <label class="pill"><input type="radio" name="gender" value="guy" ${gender === 'guy' ? html`checked` : ''} required><span>Guy</span></label>
      <label class="pill"><input type="radio" name="gender" value="girl" ${gender === 'girl' ? html`checked` : ''} required><span>Girl</span></label>
    </div>
  </fieldset>`;

function signUp({ name = '', email = '', gender = '', errors }) {
  return authPage('Sign up', html`<form class="card stack" method="post" action="/signup">
    <h2 class="h2">Create your account</h2>
    <p class="muted">Already have one? <a href="/signin">Log in</a></p>
    ${errorBox(errors)}
    <label class="field">Full name<input type="text" name="name" value="${name}" placeholder="Jordan Doe" autocomplete="name" required maxlength="60"></label>
    ${genderPills(gender)}
    <label class="field">Email<input type="email" name="email" value="${email}" placeholder="you@example.com" autocomplete="email" required></label>
    <label class="field">Password<input type="password" name="password" autocomplete="new-password" required minlength="8" aria-describedby="pw-hint"></label>
    <p class="note">Your name and gender fill in the sign-up form when you join a tournament as a player.</p>
    <p class="note" id="pw-hint">At least 8 characters.</p>
    <button class="btn btn-primary btn-lg" type="submit">Create account</button>
    ${playerNote}
  </form>`);
}

function logIn({ email = '', error = '' }) {
  return authPage('Log in', html`<form class="card stack" method="post" action="/signin">
    <h2 class="h2">Log in to organize</h2>
    <p class="muted">New here? <a href="/signup">Create an account</a></p>
    ${error ? html`<div class="alert" role="alert">${error}</div>` : ''}
    <label class="field">Email<input type="email" name="email" value="${email}" placeholder="you@example.com" autocomplete="email" required></label>
    <label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button class="btn btn-primary btn-lg" type="submit">Log in</button>
    ${playerNote}
  </form>`);
}

function account(user, { name = user.name || '', gender = user.gender || '', errors, saved, back = '' } = {}) {
  return layout('My account', html`
<main class="wrap page narrow stack-lg">
  <h1 class="h-title">My account</h1>
  <form class="card stack" method="post" action="/account">
    ${saved ? html`<div class="alert alert-ok" role="status">Saved.</div>` : ''}
    ${errorBox(errors)}
    <label class="field">Full name<input type="text" name="name" value="${name}" autocomplete="name" required maxlength="60"></label>
    ${genderPills(gender)}
    <label class="field">Email<input type="email" value="${user.email}" disabled></label>
    <p class="note">Your name, gender and email fill in the form when you sign up to play in a tournament.</p>
    ${back ? html`<input type="hidden" name="back" value="${back}">` : ''}
    <button class="btn btn-primary" type="submit">Save</button>
  </form>
</main>`, { user });
}

function notFound(user) {
  return layout('Not found', html`<main class="wrap page narrow"><div class="card"><h1 class="h1">Not found</h1><p class="muted">That page doesn't exist, or the tournament isn't published yet.</p><p><a href="/">Go home</a></p></div></main>`, { user });
}

// ---------- people
// A sign-up is a pair (guy + girl), but lists show people. Unit ids in rounds are either a pair id
// (partners stay together) or "<pairId>:guy" / "<pairId>:girl" (partners split up).
function peopleOf(regs) {
  return regs.flatMap((r) => ['guy', 'girl'].map((who) => {
    const other = who === 'guy' ? 'girl' : 'guy';
    return {
      key: r.id + ':' + who, reg: r, who, name: r[who + 'Name'], partner: r[other + 'Name'],
      email: r[who + 'Email'], paid: r[who + 'Paid'], confirmed: r.confirmed, waitPos: r.waitPos, position: r.position
    };
  }));
}
function namesFor(regs) {
  const byId = Object.fromEntries(regs.map((r) => [r.id, r]));
  return (unit) => {
    const [rid, who] = unit.split(':');
    const r = byId[rid];
    if (!r) return who ? ['(removed)'] : ['(removed)', '(removed)'];
    return who ? [r[who + 'Name']] : [r.guyName, r.girlName];
  };
}
// Names on a team or sitting out: guys first, then girls, each A–Z, so people find themselves quickly.
// People are [name, "<pairId>:guy|girl"] (peopleIn).
const abc = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
const isGirl = (p) => (p[1].endsWith(':girl') ? 1 : 0);
const sortedPeople = (list) => list.slice().sort((a, b) => isGirl(a) - isGirl(b) || abc(a[0], b[0]));
const playsIn = (team, p) => team.includes(p.key) || team.includes(p.reg.id);
// The format hidden from players (the organizer hasn't settled on one yet): they see the date, the player count
// and how to sign up, not courts, teams, rounds or brackets. Older tournaments stored it as hideBrackets.
const formatHidden = (t) => !!(t.hideFormat != null ? t.hideFormat : t.hideBrackets);

const formatText = (t) => (t.partners === 'split'
  ? 'You sign up as a pair, but partners are split up: every round makes new teams of 3 guys and 3 girls, reverse coed rules.'
  : 'Three pairs make a team of six, reshuffled every round, reverse coed rules. You and your partner stay together.');

// ---------- standings
const signed = (n, digits = 0) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits);
const diffClass = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const record = (x) => `${x.w}–${x.l}${x.t ? '–' + x.t : ''}`;
function standingsTable(rows, { overall = false, emails = false, events = false } = {}) {
  return html`<div class="table-scroll"><table class="standings">
    <thead><tr><th>#</th><th>Name</th>${emails ? html`<th>Email</th>` : ''}${events ? html`<th>Events</th>` : ''}<th>Played</th><th>W–L</th><th>Points +/−</th><th>Per game</th>${overall ? html`<th>All tournaments</th>` : ''}</tr></thead>
    <tbody>${rows.map((x) => html`<tr class="${x.played ? '' : 'unplayed'}">
      <td class="rank">${x.rank || '–'}</td>
      <td><b>${x.name}</b>${x.prize ? html` <span class="badge badge-prize">Prize</span>` : ''}</td>
      ${emails ? html`<td class="small muted">${x.email}</td>` : ''}
      ${events ? html`<td>${x.events}</td>` : ''}
      <td>${x.played}</td>
      <td class="nowrap">${x.played ? record(x) : '–'}</td>
      <td class="${diffClass(x.diff)}">${x.played ? signed(x.diff) : '–'}</td>
      <td class="${diffClass(x.perGame)}"><b>${x.played ? signed(x.perGame, 1) : '–'}</b></td>
      ${overall ? html`<td class="small nowrap">${x.overall ? html`<span class="${diffClass(x.overall.perGame)}">${signed(x.overall.perGame, 1)}</span> <span class="muted">per game · ${x.overall.played} played</span>` : html`<span class="muted">${x.hasEmail ? '–' : 'No email, not tracked'}</span>`}</td>` : ''}
    </tr>`)}</tbody>
  </table></div>`;
}
// A court's bracket label: "Upper bracket", "Lower final", ... (rounds store the bracket's index and how many there are).
function btag(r, c, cls = '') {
  const x = (r.brackets || [])[c];
  if (x == null) return '';
  const i = brk.tierIndex(x), k = r.tiers || 2;
  return html`<span class="btag ${i === 0 ? 'upper' : 'lower'} ${cls}">${brk.tierName(i, k)} ${r.final ? 'final' : 'bracket'}</span>`;
}
function standingsBlock(st, opts) {
  return st.split
    ? html`<h3 class="who-head">Guys</h3>${standingsTable(st.guys, opts)}<h3 class="who-head">Girls</h3>${standingsTable(st.girls, opts)}`
    : standingsTable(st.pairs, opts);
}
function bracketsBlock(t, regs) {
  const tiers = brk.bracketStandings(t, regs);
  const rp = roundPlan(t);
  const places = t.partners === 'split' ? 'top 3 guys and top 3 girls' : 'top 3 pairs';
  const prizeText = rp.final || brk.finalIndex(t) >= 0
    ? `the winning team on court A in the final`
    : `the ${places} by point differential in bracket games, ties broken by round robin rank`;
  return html`<div class="brackets stack-lg">
    ${tiers.map((x, i) => html`<div>
      <h3 class="h3">${x.name} bracket</h3>
      ${i === 0 ? html`<p class="muted small">Prize: ${prizeText}${t.prize ? html` (${t.prize})` : ''}.</p>` : ''}
      ${x.final ? html`<h4 class="who-head">Final</h4>${standingsBlock(x.final)}` : ''}
      ${x.since ? html`${x.final ? html`<h4 class="who-head">Bracket rounds</h4>` : ''}${standingsBlock(x.since)}` : ''}
    </div>`)}
  </div>`;
}
// Round robin standings. With no brackets and no final these decide the prize, so the top 3 are marked.
function rrStandings(t, regs, overallMap) {
  const st = stand.standings(t, regs, overallMap, { to: t.brackets ? t.brackets.at : undefined });
  const rp = roundPlan(t);
  if (!t.brackets && !rp.split && !rp.final) {
    const mark = (rows) => rows.forEach((x) => { x.prize = x.played > 0 && x.rank != null && x.rank <= brk.PRIZE_PLACES; });
    if (st.split) { mark(st.guys); mark(st.girls); } else mark(st.pairs);
  }
  return st;
}
const standingsNote = 'Ranked by average point differential per game, then win %, then average points scored. Only games with a score count.';

// ---------- now playing (player page): the current round's courts, read-only
// Each person in a unit as [name, "<pairId>:guy|girl"], so we can highlight the logged-in player.
function peopleIn(regs) {
  const byId = Object.fromEntries(regs.map((r) => [r.id, r]));
  return (unit) => {
    const [rid, who] = unit.split(':');
    const r = byId[rid];
    return (who ? [who] : ['guy', 'girl']).map((w) => [r ? r[w + 'Name'] : '(removed)', rid + ':' + w]);
  };
}

// One round's courts, teams and scores, as players see them. me: the logged-in player's key, if any.
function roundGrid(r, people, me) {
  const nm = ([name, key]) => (key === me ? html`<mark class="me">${name} (you)</mark>` : name);
  const sitting = sortedPeople(r.sitting.flatMap(people));
  return html`<div class="court-grid">
      ${r.courts.map((teams, c) => {
        const sc = (r.scores || [])[c];
        return html`<div class="court-box card">
          <div class="row between"><h3 class="court-box-title">Court ${courtName(c)}</h3>${btag(r, c)}</div>
          <div class="court-sides">
            ${teams.map((team, side) => {
              const tn = sched.teamName(c, side);
              const won = sc && sc[side] > sc[1 - side];
              return html`${side ? html`<div class="court-vs">vs</div>` : ''}<div class="side ${won ? 'won' : ''}" style="--team:${tn.color}">
                <div class="side-head"><span class="dot" style="background:${tn.color}"></span><b>${tn.name}</b>${sc ? html`<span class="tscore ${won ? 'win' : ''}">${sc[side]}</span>` : ''}</div>
                <ul class="side-names">${sortedPeople(team.flatMap(people)).map((p) => html`<li>${nm(p)}</li>`)}</ul>
              </div>`;
            })}
          </div>
        </div>`;
      })}
    </div>
    <div class="sitting-out"><b>Sitting out:</b> ${sitting.length ? sitting.map((p) => html`<span class="chip">${nm(p)}</span>`) : 'Nobody this round'}</div>`;
}

// Round robin, Brackets or Final.
const phaseOf = (t, i) => ((t.rounds || [])[i] && t.rounds[i].final ? 'Final' : t.brackets && i >= t.brackets.at ? 'Brackets' : 'Round robin');
const roundKind = (t, i) => {
  const ph = phaseOf(t, i);
  return html`<span class="badge ${ph === 'Round robin' ? 'badge-muted' : 'badge-prize'}">${ph}</span>`;
};

// Every other round, newest first, each folded away. During the tournament that's the rounds before
// the current one; once it's over, all of them.
function pastRounds(t, regs, me, { upto, grid } = {}) {
  const rounds = t.rounds || [];
  if (upto === undefined) upto = store.isPast(t) ? rounds.length : rounds.length - 1;
  if (upto < 1) return '';
  const people = peopleIn(regs);
  const mine = (r) => me && r.courts.concat([r.sitting]).flat(2).flatMap(people).some(([, k]) => k === me);
  const where = (r) => {
    if (!me) return '';
    if (r.sitting.flatMap(people).some(([, k]) => k === me)) return 'You sat out';
    const c = r.courts.findIndex((teams) => teams.flat().flatMap(people).some(([, k]) => k === me));
    if (c < 0) return '';
    const side = r.courts[c].findIndex((team) => team.flatMap(people).some(([, k]) => k === me));
    const sc = (r.scores || [])[c];
    const res = sc ? (sc[side] > sc[1 - side] ? `won ${sc[side]}–${sc[1 - side]}` : sc[side] < sc[1 - side] ? `lost ${sc[side]}–${sc[1 - side]}` : `tied ${sc[side]}–${sc[1 - side]}`) : 'no score yet';
    return `You: court ${courtName(c)}, ${sched.teamName(c, side).name}, ${res}`;
  };
  return html`<section class="card" id="earlier">
    <div class="row between"><h2 class="h2">${upto === rounds.length ? 'All rounds' : 'Earlier rounds'} <span class="muted">${upto}</span></h2><span class="muted small">${grid ? 'Open a round to see who played or fix a score' : 'Tap a round to see who played'}</span></div>
    <div class="round-list">
      ${rounds.slice(0, upto).map((r, i) => i).reverse().map((i) => {
        const r = rounds[i];
        const scored = (r.scores || []).filter(Boolean).map((sc) => `${sc[0]}–${sc[1]}`);
        return html`<details class="round-item" id="round-${i + 1}">
          <summary><b>Round ${i + 1}</b> ${roundKind(t, i)} <span class="muted small">${mine(r) ? where(r) : scored.length ? `Scores ${scored.join(', ')}` : 'No scores yet'}</span></summary>
          ${grid ? grid(i, r) : roundGrid(r, people, me)}
        </details>`;
      })}
    </div>
  </section>`;
}

// ---------- player page
function playerParts(t, regs, solos, { user, errors, form = {}, soloForm = {}, done, waiting, matchedWith, asSolo, preview } = {}) {
  const pl = plan(t);
  const confirmed = regs.filter((r) => r.confirmed);
  const left = Math.max(0, t.maxPairs - confirmed.length) * 2;
  const full = left === 0;
  const over = store.isPast(t);
  const started = store.hasStarted(t);
  const canJoin = t.status === 'open' && !over && !started && (!full || t.waitlist);
  const waitingGuys = solos.filter((x) => x.gender === 'guy'), waitingGirls = solos.filter((x) => x.gender === 'girl');
  const split = t.partners === 'split';
  const soloNote = formatHidden(t)
    ? "No partner? Sign up on your own and you'll be paired up at random with someone of the opposite gender who also signed up alone."
    : split
    ? "No partner? Sign up on your own and you'll be paired up at random with someone of the opposite gender. Partners are split up to play anyway, so it's only to keep guys and girls even."
    : "No partner? Sign up on your own and you'll be paired up at random with someone of the opposite gender who also signed up alone. You'll play the event together.";

  // Logged in: your own details go in the form, and we notice if you've already signed up.
  const lowerE = (x) => String(x || '').trim().toLowerCase();
  const myEmail = user ? lowerE(user.email) : '';
  const isOrganizer = !!user && user.id === t.ownerId;
  const myReg = myEmail ? regs.find((r) => lowerE(r.guyEmail) === myEmail || lowerE(r.girlEmail) === myEmail) : null;
  const mySolo = myEmail ? solos.find((x) => lowerE(x.email) === myEmail) : null;
  const me = myReg ? myReg.id + ':' + (lowerE(myReg.guyEmail) === myEmail ? 'guy' : 'girl') : '';
  const myGender = user && (user.gender === 'guy' || user.gender === 'girl') ? user.gender : '';
  const prefilled = !!myGender && !errors;
  if (prefilled) {
    form = Object.assign({ [myGender + 'Name']: user.name, [myGender + 'Email']: user.email }, form);
    soloForm = Object.assign({ name: user.name, email: user.email, gender: myGender }, soloForm);
  }
  const prefillNote = !user ? ''
    : prefilled ? html`<p class="prefill-note">Your details are filled in from your account${asSolo ? '' : html`. Add your partner as the ${myGender === 'guy' ? 'girl' : 'guy'}`}. <a href="/account?back=/t/${t.slug}">Change</a></p>`
      : !myGender ? html`<p class="prefill-note"><a href="/account?back=/t/${t.slug}">Add your gender to your account</a> and we'll fill in your details here.</p>` : '';

  let formBlock;
  if (done) {
    const me = matchedWith ? (done.guyName === matchedWith ? done.girlName : done.guyName) : '';
    formBlock = html`<div class="card done" id="done" role="status">
      <h2 class="h1">${done.confirmed ? "You're in!" : "You're on the waitlist"}</h2>
      <p class="lead">${matchedWith
        ? html`${me}, you've been paired up with <b>${matchedWith}</b>${split ? ' (to keep guys and girls even, you\'ll still play on mixed teams)' : ''}. `
        : html`${pairName(done)}: `}${done.confirmed
        ? html`your spot is confirmed for ${whenLine(t)}.`
        : html`you're <b>#${done.waitPos}</b> on the waitlist. If someone drops out, you move up automatically. If enough people join the waitlist, we'll add courts and let more people in.`}</p>
      ${t.payment && done.confirmed ? html`<div class="paybox"><b>Payment</b><p>${t.payment}</p></div>` : ''}
      <p><a href="/t/${t.slug}">Back to the tournament page</a></p>
    </div>`;
  } else if (waiting) {
    formBlock = html`<div class="card done" id="done" role="status">
      <h2 class="h1">You're on the list, ${waiting.name.split(/\s+/)[0]}!</h2>
      <p class="lead">${split
        ? `Your spot is confirmed as soon as a ${waiting.gender === 'guy' ? 'girl' : 'guy'} signs up on their own too, so guys and girls stay even. Check back on this page to see the list.`
        : `We'll pair you up with the next ${waiting.gender === 'guy' ? 'girl' : 'guy'} who signs up on their own. Check back on this page to see who your partner is.`}</p>
      <p><a href="/t/${t.slug}">Back to the tournament page</a></p>
    </div>`;
  } else if ((myReg || mySolo) && !over) {
    formBlock = html`<div class="card done" role="status">
      <h2 class="h2">You're signed up</h2>
      <p>${myReg
        ? html`${pairName(myReg)}: ${myReg.confirmed ? 'your spot is confirmed.' : html`you're <b>#${myReg.waitPos}</b> on the waitlist.`}`
        : html`You signed up on your own, and you're waiting to be paired with a ${mySolo.gender === 'guy' ? 'girl' : 'guy'}.`}</p>
      ${t.payment && myReg && myReg.confirmed ? html`<div class="paybox"><b>Payment</b><p>${t.payment}</p></div>` : ''}
    </div>`;
  } else if (preview) {
    formBlock = html`<div class="card"><h2 class="h2">Not published yet</h2><p class="muted">This is a preview only you can see. Publish it to open sign-ups.</p></div>`;
  } else if (!canJoin) {
    formBlock = started && !over ? '' : html`<div class="card"><h2 class="h2">${over ? 'This tournament has finished' : 'Sold out'}</h2><p class="muted">${t.contact ? html`Questions? Email ${t.contact}` : 'Check with the organizer for openings.'}</p></div>`;
  } else {
    const tabs = t.allowSolo ? html`<nav class="tabs" aria-label="How are you signing up?">
        <a class="tab ${asSolo ? '' : 'on'}" href="/t/${t.slug}#signup" ${asSolo ? '' : html`aria-current="page"`}>With a partner</a>
        <a class="tab ${asSolo ? 'on' : ''}" href="/t/${t.slug}?as=solo#signup" ${asSolo ? html`aria-current="page"` : ''}>On my own</a>
      </nav>` : '';
    const head = html`<div class="row between">
        <h2 class="h2">${full ? 'Join the waitlist' : 'Sign up'}</h2>
        <span class="muted small">${full ? "All spots are taken, but join anyway: If enough people join the waitlist, we'll add courts and let more people in." : 'First come, first served'}</span>
      </div>`;
    formBlock = asSolo
      ? html`<form class="card stack" method="post" action="/t/${t.slug}/register#signup" novalidate>
        ${head}${tabs}
        <p class="muted">${soloNote}${waitingGirls.length || waitingGuys.length ? html` <b>Right now ${[waitingGuys.length ? `${waitingGuys.length} guy${waitingGuys.length > 1 ? 's' : ''}` : '', waitingGirls.length ? `${waitingGirls.length} girl${waitingGirls.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')} ${waitingGuys.length + waitingGirls.length > 1 ? 'are' : 'is'} waiting to be paired.</b>` : ''}</p>
        ${errorBox(errors)}${prefillNote}
        <input type="hidden" name="mode" value="solo">
        <label class="field">Full name<input type="text" name="name" value="${soloForm.name || ''}" required></label>
        <fieldset class="pills-set">
          <legend class="field-label">I'm a</legend>
          <div class="pills">
            <label class="pill"><input type="radio" name="gender" value="guy" ${soloForm.gender === 'guy' ? html`checked` : ''} required><span>Guy</span></label>
            <label class="pill"><input type="radio" name="gender" value="girl" ${soloForm.gender === 'girl' ? html`checked` : ''} required><span>Girl</span></label>
          </div>
        </fieldset>
        <label class="field">Email <span class="muted">(optional)</span><input type="email" name="email" value="${soloForm.email || ''}" autocomplete="email"></label>
        <p class="note">Add your email if you want your stats tracked across tournaments.</p>
        ${t.payment ? html`<div class="paybox"><b>Payment</b><p>${t.payment}</p></div>` : ''}
        <button class="btn btn-primary btn-lg btn-block" type="submit">Sign me up</button>
      </form>`
      : html`<form class="card stack" method="post" action="/t/${t.slug}/register#signup" novalidate>
        ${head}${tabs}
        ${t.allowSolo ? html`<div class="solo-callout"><b>Signing up alone?</b> ${soloNote.replace(/^No partner\? /, '')} <a href="/t/${t.slug}?as=solo#signup">Sign up on my own →</a></div>` : ''}
        ${errorBox(errors)}${prefillNote}
        <div class="grid2">
          <fieldset class="player">
            <legend class="player-label teal">Guy</legend>
            <label class="field">Full name<input type="text" name="guyName" value="${form.guyName || ''}" required></label>
            <label class="field">Email <span class="muted">(optional)</span><input type="email" name="guyEmail" value="${form.guyEmail || ''}"></label>
          </fieldset>
          <fieldset class="player">
            <legend class="player-label coral">Girl</legend>
            <label class="field">Full name<input type="text" name="girlName" value="${form.girlName || ''}" required></label>
            <label class="field">Email <span class="muted">(optional)</span><input type="email" name="girlEmail" value="${form.girlEmail || ''}"></label>
          </fieldset>
        </div>
        <p class="note">Emails are optional. Add yours if you want your stats tracked across tournaments.</p>
        ${t.payment ? html`<div class="paybox"><b>Payment</b><p>${t.payment}</p></div>` : ''}
        <button class="btn btn-primary btn-lg btn-block" type="submit">${full ? 'Join the waitlist' : 'Sign us up'}</button>
      </form>`;
  }

  // Split mode: guys and girls listed separately, since partners don't play together.
  // Together mode: one list of pairs. Confirmed, waitlist and people signed up alone are separate sections.
  const item = (n, name, badge) => html`<li><span class="muted">${n}</span><span>${name}</span>${badge || ''}</li>`;
  const col = (label, names) => html`<div>
    <h3 class="who-head">${label} <span class="muted">${names.length}</span></h3>
    ${names.length ? html`<ol class="who">${names.map((nm, i) => item(i + 1, nm))}</ol>` : html`<p class="muted small">Nobody yet</p>`}
  </div>`;
  const listOf = (rs) => (split
    ? html`<div class="grid2">${col('Guys', rs.map((r) => r.guyName))}${col('Girls', rs.map((r) => r.girlName))}</div>`
    : html`<ol class="who">${rs.map((r) => item(r.position, html`${r.guyName} &amp; ${r.girlName}`))}</ol>`);
  const confirmedRegs = regs.filter((r) => r.confirmed), waitRegs = regs.filter((r) => !r.confirmed);
  const section = (title, note, body) => html`<section class="card">
    <div class="row between"><h2 class="h2">${title}</h2><span class="muted small">${note}</span></div>
    ${body}
  </section>`;
  const whoSections = html`
  ${regs.length ? section("Who's in", `${confirmedRegs.length * 2} players · in sign-up order`, listOf(confirmedRegs)) : ''}
  ${waitRegs.length ? section('Waitlist', "Moves up in this order if someone drops out. If enough people join the waitlist, we'll add courts and let more people in.",
    split
      ? html`<div class="grid2">${col('Guys', waitRegs.map((r) => r.guyName))}${col('Girls', waitRegs.map((r) => r.girlName))}</div>`
      : html`<ol class="who">${waitRegs.map((r) => item(r.waitPos, html`${r.guyName} &amp; ${r.girlName}`))}</ol>`) : ''}
  ${solos.length ? section(split ? 'Waiting to be paired' : 'Looking for a partner',
    split ? "In once someone of the opposite gender signs up alone" : 'Paired automatically with the next person of the opposite gender',
    html`<div class="grid2">${col('Guys', waitingGuys.map((x) => x.name))}${col('Girls', waitingGirls.map((x) => x.name))}</div>`) : ''}`;

  return { pl, formBlock, whoSections, me, started, over, preview, left, confirmed };
}

// ---------- create / edit
// The equal playing time formats: one row per length, a choice per player count that comes out even.
function formatRows(v, min, sel) {
  return formatsFor(v.courts, v, min).map((row) => html`<div class="format-row">
    <div class="format-len"><b>${row.hours} hours</b><span class="muted small">${phaseText(row)}</span></div>
    <div class="format-opts">${row.options.length ? row.options.map((o) => html`<label class="fopt${o.games <= 3 ? ' thin' : ''}"><input type="radio" name="format" value="${row.hours}|${o.players}" ${sel && sel.hours === row.hours && sel.players === o.players ? html`checked` : ''}><span><b>${o.players}</b> players<br>${o.games} game${o.games === 1 ? '' : 's'} each · ${o.sit ? `${o.sit} sit out` : 'no sitting'}</span></label>`) : html`<span class="muted small">Nothing comes out even${min ? ` at ${min}+ players` : ''}.</span>`}</div>
  </div>`);
}
function tournamentForm(user, existing, v, errors, cap = null) {
  v = Object.assign({ name: '', venue: '', fee: '', date: '', start: 18 * 60, hours: 4, courts: 2, maxPairs: 15, partners: 'together', allowSolo: false, waitlist: true, payment: '', contact: user.email }, v);
  // New tournaments split into brackets halfway and end with a final.
  if (!existing && !('splitAfter' in v)) v.splitAfter = 'half';
  // The format is hidden from players on new tournaments for now; they see how many players you're aiming for.
  if (!existing && v.hideFormat == null && v.hideBrackets == null) v.hideFormat = true;
  const rp = roundPlan(v);
  const minPlayers = cap ? cap.confirmedPairs * 2 : 0;
  // Equal playing time: on for new tournaments; existing ones keep their setting (older ones: on if their format comes out even).
  const equal = v.equalTime != null ? !!v.equalTime : plan(v).even && v.maxPairs >= v.courts * 6;
  const fmtSel = closestFormat(v.courts, v, v.hours, v.maxPairs * 2, minPlayers);
  const times = [];
  for (let m = 9 * 60; m <= 20 * 60; m += 60) times.push(m);
  if (!times.includes(v.start)) times.push(v.start);
  const stepper = (name, label, value, min, max, step, unit) => html`
    <div>
      <label class="field-label" for="f-${name}">${label}</label>
      <div class="stepper">
        <button type="button" aria-label="Decrease ${label}" data-step="-${step}" data-for="f-${name}">−</button>
        <input id="f-${name}" type="number" name="${name}" value="${value}" min="${min}" max="${max}" step="${step}" inputmode="numeric">
        <span class="unit">${unit}</span>
        <button type="button" aria-label="Increase ${label}" data-step="${step}" data-for="f-${name}">+</button>
      </div>
    </div>`;
  const editing = !!existing;

  return layout(editing ? 'Edit tournament' : 'New tournament', html`
<main class="wrap page form-page">
  <h1 class="h-title">${editing ? 'Edit tournament' : 'New tournament'}</h1>
  <p class="muted" style="margin:4px 0 24px">${editing ? 'Changes show on the player page right away. Changes to courts apply from the next round you start.' : 'Fill this in, publish, and share the link. You can edit everything later.'}</p>
  ${errorBox(errors)}
  <form method="post" action="${editing ? `/tournaments/${existing.id}` : '/tournaments'}" id="tform" class="split form-split">
    <div class="stack-lg">
      <section class="card stack">
        <h2 class="h2"><span class="c-purple">01</span> Basics</h2>
        <label class="field">Tournament name<input type="text" name="name" value="${v.name}" placeholder="Reverses Showdown" required maxlength="80"></label>
        <div class="grid2">
          <label class="field">Venue<input type="text" name="venue" value="${v.venue}" placeholder="Gym or club name"></label>
          <label class="field">Entry fee<input type="text" name="fee" value="${v.fee}" placeholder="e.g. $20 per person. Blank = TBD"></label>
        </div>
      </section>

      <section class="card stack">
        <h2 class="h2"><span class="c-purple">02</span> Date &amp; time</h2>
        <label class="field">Date<input type="date" name="date" value="${v.date}" required class="date"></label>
        <fieldset class="pills-set">
          <legend class="field-label">Start time</legend>
          <div class="pills pills-grid">
            ${times.sort((a, b) => a - b).map((m) => html`<label class="pill"><input type="radio" name="start" value="${m}" ${v.start === m ? html`checked` : ''}><span>${fmtTime(m)}</span></label>`)}
          </div>
        </fieldset>
      </section>

      <section class="card stack">
        <h2 class="h2"><span class="c-purple">03</span> Format</h2>
        <label class="switchline"><input type="checkbox" name="hideFormat" ${formatHidden(v) ? html`checked` : ''}><span class="switch" aria-hidden="true"></span>
          <span><b>Hide the format from players</b><span class="muted small">Until you've settled on one, players see the date, how many players you're aiming for and how to sign up: not the courts, teams, rounds, brackets or final. The night still runs as set below. Turn this off to show it.</span></span></label>
        <div class="grid2">
          ${stepper('courts', 'Courts', v.courts, 1, 6, 1, '')}
        </div>
        <fieldset class="pills-set">
          <legend class="field-label">Split into brackets</legend>
          <div class="pills">
            ${SPLITS.map((x) => html`<label class="pill"><input type="radio" name="split" value="${x.id}" ${splitOf(v) === x.id ? html`checked` : ''}><span>${x.label}</span></label>`)}
          </div>
          <div id="f-split-custom" ${splitOf(v) === 'custom' ? '' : html`hidden`}>
            ${stepper('splitAfter', 'Split after round', splitOf(v) === 'custom' ? v.splitAfter : rp.rr, 1, 40, 1, '')}
          </div>
        </fieldset>
        <fieldset class="pills-set">
          <legend class="field-label">Final at the end</legend>
          <div class="pills">
            <label class="pill"><input type="radio" name="final" value="yes" ${hasFinal(v) ? html`checked` : ''}><span>Yes</span></label>
            <label class="pill"><input type="radio" name="final" value="no" ${hasFinal(v) ? '' : html`checked`}><span>No</span></label>
          </div>
        </fieldset>
        <fieldset class="pills-set" id="f-bcourts" ${v.courts < 2 || (splitOf(v) === 'none' && !hasFinal(v)) ? html`hidden` : ''}>
          <legend class="field-label">Courts per bracket <span class="muted">(Upper first)</span></legend>
          <div class="pills" id="f-bcourts-pills">${courtPatterns(v.courts).map((pt) => html`<label class="pill"><input type="radio" name="bracketCourts" value="${pt.join('+')}" ${patternOf(v).join('+') === pt.join('+') ? html`checked` : ''}><span>${patternText(pt)}</span></label>`)}</div>
        </fieldset>
        <fieldset class="pills-set" id="f-bsizes" ${splitOf(v) === 'none' ? html`hidden` : ''}>
          <legend class="field-label">Bracket sizes <span class="muted">(who sits out after the split)</span></legend>
          <div class="pills pills-sub">
            ${SIZES.map((x) => html`<label class="pill"><input type="radio" name="bracketSizes" value="${x.id}" ${sizesOf(v) === x.id ? html`checked` : ''}><span>${x.label}<small data-counts="${x.id}">${countsText(v, x.id)}</small></span></label>`)}
          </div>
        </fieldset>
        <label class="switchline"><input type="checkbox" name="equalTime" id="f-equal" ${equal ? html`checked` : ''}><span class="switch" aria-hidden="true"></span>
          <span><b>Ensure equal playing time</b><span class="muted small">Everyone plays the same number of round robin games. You pick from the formats that work.</span></span></label>

        <div class="stack" id="f-formats" data-min="${minPlayers}" ${equal ? '' : html`hidden`}>
          <p class="note" id="f-closest" hidden></p>
          <div class="formats" id="f-format-rows">${formatRows(v, minPlayers, fmtSel)}</div>
          <p class="note">Each choice is how long and the exact number of players: sign-ups fill up there (then the waitlist starts). Greyed out: 3 games or fewer each.</p>
        </div>

        <div class="stack" id="f-free" ${equal ? html`hidden` : ''}>
          <fieldset class="pills-set">
            <legend class="field-label">How long</legend>
            <div class="pills">
              ${HOURS.map((h) => html`<label class="pill"><input type="radio" name="hours" value="${h}" ${v.hours === h ? html`checked` : ''} ${equal ? html`disabled` : ''}><span>${h} hours</span></label>`)}
            </div>
          </fieldset>
          <div class="grid2">
            ${stepper('maxPlayers', 'Players', v.maxPairs * 2, Math.max(4, minPlayers), 120, 2, 'players')}
          </div>
          <p class="note">Any even number (half guys, half girls). Sign-ups fill up there, then the waitlist starts. <span id="f-free-games"></span></p>
        </div>
        <div class="note assumptions"><b>Timing assumptions</b>
          <ul>
            <li>Each round is one game to ${POINTS_TO}, about ${minPerRound()} minutes including rotating people on and off.</li>
            <li>Everyone is there and the first round starts within ${START_BUFFER} minutes of the start time.</li>
            <li>The last round can run up to ${GRACE} minutes past the end time.</li>
            <li>Rounds run back to back: round robin, then brackets, then the final.</li>
          </ul>
          <b>How the numbers work out</b>
          <ol id="f-math">${mathLines(v).map((l) => html`<li>${l}</li>`)}</ol>
        </div>
        ${cap && (cap.confirmedPairs || cap.waitingPairs) ? html`<p class="note"><b>${cap.confirmedPairs * 2} players are confirmed</b>, so the player count can't go below ${Math.max(4, cap.confirmedPairs * 2)}.${cap.waitingPairs ? ` ${cap.waitingPairs * 2} on the waitlist: raise the count and they move up automatically, in sign-up order.` : ''}</p>` : ''}
        <p class="note">Half the spots are for guys and half for girls. You start each round from the tournament's Courts tab on the day.</p>
        <fieldset class="pills-set">
          <legend class="field-label">Partners</legend>
          <div class="pills">
            <label class="pill pill-wide"><input type="radio" name="partners" value="together" ${v.partners !== 'split' ? html`checked` : ''}><span>Stay together all event</span></label>
            <label class="pill pill-wide"><input type="radio" name="partners" value="split" ${v.partners === 'split' ? html`checked` : ''}><span>Sign up together, split up to play</span></label>
          </div>
        </fieldset>
        <p class="note">Split up: every round makes new teams of 3 guys and 3 girls, so partners usually end up on different teams.</p>
      </section>

      <section class="card stack">
        <h2 class="h2"><span class="c-purple">04</span> Registration</h2>
        <label class="checkline"><input type="checkbox" name="allowSolo" id="f-allowSolo" ${v.allowSolo || v.partners === 'split' ? html`checked` : ''} ${v.partners === 'split' ? html`disabled` : ''}><span>Let people sign up on their own. Each one is paired automatically with the next person of the opposite gender who does the same.<span class="solo-locked" id="solo-locked" ${v.partners === 'split' ? '' : html`hidden`}>Always on when partners split up to play.</span></span></label>
        <label class="checkline"><input type="checkbox" name="waitlist" ${v.waitlist ? html`checked` : ''}>Start a waitlist when full</label>
        <label class="field">Prize <span class="muted">(optional, shown to players)</span><input type="text" name="prize" value="${v.prize || ''}" placeholder="e.g. The Upper final's winning team get their entry fee back"></label>
        <label class="field">Payment instructions (shown to players)<textarea name="payment" rows="3" placeholder="e.g. E-transfer to you@example.com. Partners can pay separately.">${v.payment}</textarea></label>
        <label class="field">Contact email for questions<input type="email" name="contact" value="${v.contact}"></label>
      </section>
    </div>

    <div class="side-col">
    <aside class="card summary stack" aria-live="polite">
      <span class="eyebrow">Your tournament</span>
      <div class="h2" id="s-when">${v.date ? whenLine(v) : 'Pick a date'}</div>
      <div class="minigrid minigrid-3">
        <div><div class="num c-purple" id="s-players">–</div><div class="cap">players</div></div>
        <div><div class="num c-teal" id="s-oncourt">–</div><div class="cap">on court at once</div></div>
        <div><div class="num c-gold" id="s-sitting">–</div><div class="cap">sit out each round</div></div>
      </div>
      <p class="small" id="s-rounds">${roundsLine(v)}</p>
      <p class="warnbox" id="s-warn" hidden></p>
      <div class="summary-actions">${editing
        ? html`<button class="btn btn-primary btn-lg btn-block" type="submit" name="action" value="${existing.status === 'draft' ? 'publish' : 'save'}">${existing.status === 'draft' ? 'Save and publish' : 'Save changes'}</button>
               ${existing.status === 'draft' ? html`<button class="btn btn-outline btn-block" type="submit" name="action" value="save">Save draft</button>` : ''}
               <a class="btn btn-outline btn-block" href="/t/${existing.slug}">Cancel</a>`
        : html`<button class="btn btn-primary btn-lg btn-block" type="submit" name="action" value="publish">Publish tournament</button>
               <button class="btn btn-outline btn-block" type="submit" name="action" value="draft">Save as draft</button>`}</div>
    </aside>
    <div class="card night" id="f-night" aria-live="polite">${new Raw(Night.render(v))}</div>
    </div>
  </form>
</main>`, { user, scripts: ['/public/schedule.js', '/public/night.js', '/public/app.js'] });
}

// ---------- my tournaments
function tournamentList(user, mine, countsFor) {
  return layout('My tournaments', html`
<main class="wrap page narrow stack-lg">
  <div class="row between">
    <h1 class="h-title">My tournaments</h1>
    <a class="btn btn-primary" href="/new">+ New tournament</a>
  </div>
  ${mine.length === 0
    ? html`<div class="card center stack"><h2 class="h2">No tournaments yet</h2><p class="muted">Create one, publish it, and share the link with players.</p><p><a class="btn btn-primary btn-lg" href="/new">+ New tournament</a></p></div>`
    : mine.map((t) => {
      const c = countsFor(t);
      return html`<a class="card card-link" href="/t/${t.slug}">
        <div><span class="badge ${statusOf(t)[1]}">${statusOf(t)[0]}</span></div>
        <h2 class="h2">${t.name}</h2>
        <p class="muted">${whenLine(t)} · ${c.confirmed * 2}/${t.maxPairs * 2} players${c.waiting ? ` · ${c.waiting * 2} on waitlist` : ''}</p>
      </a>`;
    })}
</main>`, { user });
}

// ---------- all published tournaments (public)
function publicTournaments(user, list) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const upcoming = list.filter(({ t }) => t.date >= today).sort((a, b) => a.t.date.localeCompare(b.t.date) || a.t.start - b.t.start);
  const past = list.filter(({ t }) => t.date < today).sort((a, b) => b.t.date.localeCompare(a.t.date) || b.t.start - a.t.start);
  const me = user ? String(user.email).toLowerCase() : '';
  const playing = (regs) => !!me && regs.some((r) => [r.guyEmail, r.girlEmail].some((e) => String(e || '').toLowerCase() === me));
  const item = ({ t, regs }, isPast) => {
    const confirmed = regs.filter((r) => r.confirmed).length;
    const waiting = regs.length - confirmed;
    const left = Math.max(0, t.maxPairs - confirmed) * 2;
    const [label, cls] = isPast ? ['Finished', 'badge-muted']
        : store.hasStarted(t) ? ['In progress', 'badge-warn']
        : left ? [`${left} spots left`, 'badge-ok']
          : t.waitlist ? ['Full · waitlist open', 'badge-warn'] : ['Full', 'badge-warn'];
    return html`<a class="card card-link" href="/t/${t.slug}">
      <div class="row between"><span class="row"><span class="badge ${cls}">${label}</span>${user && user.id === t.ownerId ? html`<span class="badge badge-prize">You're organizing</span>` : ''}${playing(regs) ? html`<span class="badge badge-ok">You're signed up</span>` : ''}</span><span class="muted small">${formatHidden(t) ? '' : t.partners === 'split' ? 'Partners split up to play' : 'Partners stay together'}</span></div>
      <h2 class="h2">${t.name}</h2>
      ${user && user.id === t.ownerId ? '' : store.userName(t.ownerId) ? html`<p class="muted small">Organized by ${store.userName(t.ownerId)}</p>` : ''}
      <p class="muted">${whenLine(t)}${t.venue ? ' · ' + t.venue : ''}</p>
      <p class="small">${confirmed * 2}/${t.maxPairs * 2} players${waiting ? ` · ${waiting * 2} on waitlist` : ''} · Entry fee: ${t.fee || 'TBD'}${t.prize ? html` · <b>Prize:</b> ${t.prize}` : ''}</p>
    </a>`;
  };
  return layout('Tournaments', html`
<main class="wrap page narrow stack-lg">
  <div class="row between">
    <h1 class="h-title">Tournaments</h1>
    ${user ? html`<a class="btn btn-primary" href="/new">+ New tournament</a>` : ''}
  </div>
  ${past.length ? html`<details class="past-list">
    <summary class="who-head">Past <span class="muted small">(${past.length}, most recent first)</span></summary>
    <div class="stack-lg">${past.map((x) => item(x, true))}</div>
  </details>` : ''}
  <h2 class="who-head">Upcoming</h2>
  ${upcoming.length ? upcoming.map((x) => item(x, false)) : html`<div class="card"><p class="muted">No upcoming tournaments right now. Check back soon.</p></div>`}
</main>`, { user });
}

// ---------- the tournament page
// One page for everyone: players and the organizer see the same tabs and the same information.
// The organizer (admin) also gets the controls: edit, publish, delete, score entry, rounds, brackets,
// and the people table with payments.
function tournamentPage(user, t, regs, solos, link, { admin = false, saved, notice, overallMap, moved = 0, ...playerOpts } = {}) {
  const P = playerParts(t, regs, solos, Object.assign({ user }, playerOpts));
  const me = P.me;
  const confirmed = regs.filter((r) => r.confirmed);
  const waiting = regs.filter((r) => !r.confirmed);
  const people = peopleOf(regs);
  const confirmedPeople = people.filter((x) => x.confirmed);
  const full = confirmed.length >= t.maxPairs;
  const paid = confirmedPeople.filter((x) => x.paid).length;
  const [statusText, statusClass] = statusOf(t);
  const emails = people.map((x) => x.email).concat(solos.map((x) => x.email)).filter(Boolean).join(',');
  const rounds = t.rounds || [];
  const names = namesFor(regs);
  const whoIn = peopleIn(regs);
  const sortedUnits = (units) => sortedPeople(units.flatMap(whoIn)).map(([nm]) => nm);
  const teamText = (team) => sortedUnits(team).join(' · ');
  const startedTime = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const n = rounds.length;
  const split = t.partners === 'split';
  const genderBadge = (who) => html`<span class="gtag ${who}">${who === 'guy' ? 'Guy' : 'Girl'}</span>`;
  const toggle = (action, extra, on, label) => html`<form method="post" action="${action}">${extra}<input type="hidden" name="paid" value="${on ? '0' : '1'}"><button type="submit" class="paid ${on ? 'on' : ''}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${label}: ${on ? 'paid' : 'not paid'}">${on ? html`Paid ✓` : 'Not paid'}</button></form>`;
  const removeNote = (x) => {
    const sub = solos.find((s) => s.gender === x.who);
    if (split) return sub ? `${sub.name} (waiting) takes their spot.` : `To keep guys and girls even, ${x.partner} goes back to waiting until another ${x.who} signs up alone.`;
    return sub ? `${sub.name} (waiting for a partner) takes their spot with ${x.partner}.` : `${x.partner} stays signed up and goes back to looking for a partner.`;
  };

  // ----- Courts tab: the live round, big and clear, with score entry and round controls.
  const scoreForm = (i, c, r, big) => {
    const sc = (r.scores || [])[c];
    const tns = [sched.teamName(c, 0), sched.teamName(c, 1)];
    const input = (side) => html`<input class="sc ${big ? 'sc-big' : ''}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" name="${side ? 'b' : 'a'}" value="${sc ? sc[side] : ''}" placeholder="–" aria-label="${tns[side].name} score, round ${i + 1} court ${courtName(c)}">`;
    if (!big) {
      return html`<td>${btag(r, c)}${r.courts[c].map((team, side) => html`${side ? html`<div class="vs">vs</div>` : ''}<div class="team"><span class="dot" style="background:${tns[side].color}"></span><b>${tns[side].name}</b>${sc ? html`<span class="tscore ${sc[side] > sc[1 - side] ? 'win' : ''}">${sc[side]}</span>` : ''}</div><div class="small">${teamText(team)}</div>`)}
        <form class="scoreform" method="post" action="/tournaments/${t.id}/rounds/${i}/score"><input type="hidden" name="court" value="${c}">${input(0)}<span class="muted">–</span>${input(1)}<button class="btn btn-outline btn-xs" type="submit">${sc ? 'Update' : 'Save'}</button></form></td>`;
    }
    return html`<form class="court-box card" method="post" action="/tournaments/${t.id}/rounds/${i}/score">
      <input type="hidden" name="court" value="${c}">
      <div class="row between"><h3 class="court-box-title">Court ${courtName(c)}</h3>${btag(r, c)}</div>
      <div class="court-sides">
        ${r.courts[c].map((team, side) => {
          const won = sc && sc[side] > sc[1 - side];
          return html`${side ? html`<div class="court-vs">vs</div>` : ''}<div class="side ${won ? 'won' : ''}" style="--team:${tns[side].color}">
            <div class="side-head"><span class="dot" style="background:${tns[side].color}"></span><b>${tns[side].name}</b>${won ? html`<span class="badge badge-ok">Won</span>` : ''}</div>
            <ul class="side-names">${sortedUnits(team).map((nm) => html`<li>${nm}</li>`)}</ul>
            <label class="side-score">Score ${input(side)}</label>
          </div>`;
        })}
      </div>
      <button class="btn ${sc ? 'btn-outline' : 'btn-primary'} btn-block" type="submit">${sc ? `Update score (${sc[0]}–${sc[1]})` : 'Save score'}</button>
    </form>`;
  };
  const live = n ? rounds[n - 1] : null;
  const rp = roundPlan(t);
  const phase = live ? phaseOf(t, n - 1) : '';
  // What the next round is: the final when it's the last round, brackets once the round robin is over.
  const finalDue = rp.final && brk.finalIndex(t) < 0 && n >= rp.total - 1;
  const splitDue = !t.brackets && rp.split && n >= rp.rr;
  const nextLabel = finalDue ? 'Start the final' : splitDue ? `Split into brackets & start round ${n + 1}` : n ? `Start round ${n + 1}` : 'Start round 1';
  const nextConfirm = finalDue && !t.brackets ? 'Start the final? The round robin standings split everyone into brackets, and each bracket plays one game on balanced teams.'
    : splitDue ? 'Split into brackets? The round robin standings decide who goes in which bracket.' : '';
  const unscored = live ? live.courts.filter((_, c) => !(live.scores || [])[c]).length : 0;
  // The next round can't start until every court of this one has its score (rounds can't be undone).
  const roundControls = confirmed.length < 2
    ? html`<p class="note">Rounds can start once at least 2 guys and 2 girls are confirmed.</p>`
    : html`<div class="row">
        <form method="post" action="/tournaments/${t.id}/rounds" ${nextConfirm ? html`data-confirm="${nextConfirm}"` : ''}><button class="btn ${finalDue || splitDue ? 'btn-yellow' : 'btn-primary'} btn-lg" name="action" value="next" ${unscored ? html`disabled aria-describedby="next-blocked"` : ''}>${nextLabel}</button></form>
        ${unscored ? html`<span class="muted small" id="next-blocked">Enter ${unscored === live.courts.length && unscored > 1 ? 'every court\'s score' : `${unscored} more score${unscored > 1 ? 's' : ''}`} to start the next round.</span>` : ''}
      </div>`;
  // The round plan: "round 3 of 10", and for the organizer, whether today's head count comes out even.
  const ofRR = phase === 'Round robin' && n <= rp.rr ? ` of ${rp.rr}` : phase === 'Brackets' && rp.split ? ` of ${rp.total - (rp.final ? 1 : 0)}` : '';
  const evenNote = (() => {
    if (!admin || P.over || t.brackets || n >= rp.rr || confirmed.length < 2) return '';
    const g = gamesSplit(confirmed.length, t.courts, rp.rr);
    const people = confirmed.length * 2;
    if (g.even) return n ? '' : html`<p class="note"><b>${people} players confirmed:</b> over ${rp.rr} round robin rounds, everyone plays ${g.low} games.</p>`;
    const ok = evenCounts(t.courts, rp.rr);
    const below = ok.filter((x) => x < people).pop(), above = ok.find((x) => x > people);
    const extra = g.extra * 2;
    return html`<p class="warnbox"><b>${people} players confirmed:</b> over ${rp.rr} round robin rounds, ${extra} will play ${g.low + 1} games and ${people - extra} will play ${g.low}.
      ${n ? '' : html`To make it even, have ${[below, above].filter(Boolean).join(' or ')} players${above ? ` (${above - people} more${t.waitlist ? ', e.g. from the waitlist' : ''})` : ''}.`} Standings use points per game, so it doesn't affect rankings.</p>`;
  })();
  const rrDone = !admin || P.over ? ''
    : finalDue && n ? html`<p class="alert alert-ok" style="margin-top:12px">Next up: the final. ${t.brackets ? 'Each bracket' : 'The standings split everyone into brackets, and each'} plays one game on teams balanced by rank.</p>`
    : splitDue ? html`<p class="alert alert-ok" style="margin-top:12px">That's all ${rp.rr} round robin rounds. The next round splits everyone into brackets by the standings.</p>` : '';
  const roundsCard = html`<section class="card" id="rounds">
    ${notice ? html`<div class="alert" role="alert">${notice}</div>` : ''}
    <div class="row between">
      <div>
        <h2 class="h-title court-now">${live ? `${P.over ? 'Last round' : 'Now playing'}: round ${n}${ofRR}` : 'No rounds yet'} ${live ? roundKind(t, n - 1) : ''}</h2>
        ${live ? html`<p class="muted">Started ${startedTime(live.startedAt)}${P.over ? '' : html` · playing for <b class="clock-sm" data-since="${new Date(live.startedAt).getTime()}">0:00</b>`}${admin ? (unscored ? html` · <span class="c-coral">${unscored} score${unscored > 1 ? 's' : ''} to enter</span>` : html` · <span class="c-green">all scores in</span>`) : ''}</p>`
          : admin ? html`<p class="muted">Start round 1 when the courts are ready. Whoever has played least goes on first, and teams are reshuffled every round${split ? ' (3 guys and 3 girls per team)' : ''}.</p>`
            : html`<p class="muted">Rounds show up here once the tournament starts: who's on which court and team, and who's sitting out. Whoever has played least goes on first, and teams are reshuffled every round.</p>`}
      </div>
      ${admin ? roundControls : ''}
    </div>
    ${evenNote}${rrDone}
    ${live && admin ? html`<div class="court-grid">${live.courts.map((_, c) => scoreForm(n - 1, c, live, true))}</div>
      <div class="sitting-out"><b>Sitting out${live.sitting.length ? ` (${live.sitting.flatMap(names).length})` : ''}:</b> ${live.sitting.length ? sortedUnits(live.sitting).map((nm) => html`<span class="chip">${nm}</span>`) : 'Nobody this round'}</div>` : ''}
    ${live && !admin ? roundGrid(live, peopleIn(regs), me) : ''}
  </section>`;

  const earlierCard = pastRounds(t, regs, me, {
    upto: Math.max(0, n - 1),
    grid: admin ? (i, r) => html`<div class="court-grid">${r.courts.map((_, c) => scoreForm(i, c, r, true))}</div>
      <div class="sitting-out"><b>Sitting out:</b> ${r.sitting.length ? sortedUnits(r.sitting).map((nm) => html`<span class="chip">${nm}</span>`) : 'Nobody this round'}</div>` : null
  });

  // ----- The round robin schedule, built ahead of time (lib/rrplan.js). Players see it unless the format is hidden.
  const planInfo = {};
  const canReset = admin && n > 0 && !t.brackets && !P.over;
  const rebuildButton = html`<button type="button" class="btn btn-outline btn-xs" data-rebuild>Rebuild</button>`;
  const scheduleCard = (() => {
    if (P.over || t.brackets || n >= rp.rr) return '';
    const st = rrplan.status(t, confirmed.map((r) => r.id));
    if (!admin && (st !== 'ok' || formatHidden(t))) return '';
    if (st === 'done' || st === 'brackets') return '';
    const buildForm = (label, cls) => html`<form method="post" action="/tournaments/${t.id}/rrplan"><button class="btn ${cls} btn-xs" name="action" value="build">${label}</button></form>`;
    if (st === 'none' && !canReset) {
      return html`<section class="card" id="schedule">
        <div class="row between"><h2 class="h2">Round robin schedule</h2>${confirmed.length >= 2 ? buildForm(n ? `Build rounds ${n + 1}–${rp.rr}` : `Build all ${rp.rr} rounds`, 'btn-primary') : ''}</div>
        <p class="muted">Plan the round robin ahead of time: who plays on which court and team in every round, and who sits out. Everyone gets the same number of games (or as close as the head count allows), with as few repeat teammates and opponents as possible. Players can see it here${formatHidden(t) ? ' once you show the format' : ''}, and "Start round" plays the next one. Without a schedule, each round is made when you start it.</p>
      </section>`;
    }
    const why = { people: 'People have changed since it was built', format: 'The format has changed since it was built', changed: 'The rounds played no longer match it' }[st];
    const controls = admin ? html`<div class="row">${canReset ? rebuildButton : buildForm(n ? 'Rebuild remaining rounds' : 'Rebuild', 'btn-outline')}${st !== 'none' ? html`<form method="post" action="/tournaments/${t.id}/rrplan" data-confirm="Clear the upcoming schedule? Started rounds and scores will stay. Rounds will be made one at a time when you start them."><button class="btn btn-outline btn-xs" name="action" value="clear">${n ? 'Clear upcoming rounds' : 'Clear'}</button></form>` : ''}</div>` : '';
    if (st === 'none') {
      planInfo.controls = controls;
      return '';
    }
    if (why) {
      return html`<section class="card" id="schedule">
        <div class="row between"><h2 class="h2">Round robin schedule</h2>${controls}</div>
        <p class="warnbox"><b>${why}.</b> Rebuild it to plan the rest from here, or just start the next round: the rest is planned again then.</p>
      </section>`;
    }
    const people = peopleIn(regs);
    const ups = rrplan.upcoming(t);
    const at = (k) => (live ? startedTime(new Date(new Date(live.startedAt).getTime() + (k - n + 1) * minPerRound() * 60000).toISOString()) : fmtTime(t.start + START_BUFFER + k * minPerRound()));
    const has = (units) => me && units.flatMap(people).some(([, key]) => key === me);
    const yours = (r) => {
      if (!me) return '';
      if (has(r.sitting)) return 'You sit out';
      const c = r.courts.findIndex((teams) => has(teams.flat()));
      return c < 0 ? '' : `You: court ${courtName(c)}, ${sched.teamName(c, r.courts[c].findIndex((team) => has(team))).name}`;
    };
    const mine = me ? ups.filter((r) => !has(r.sitting) && r.courts.some((teams) => has(teams.flat()))).length : 0;
    // Games each over the whole round robin: rounds played so far plus the planned ones.
    const all = rounds.slice(0, n).concat(ups);
    const counts = {};
    all.forEach((r) => r.courts.forEach((teams) => teams.flat().flatMap(people).forEach(([, key]) => { counts[key] = (counts[key] || 0) + 1; })));
    const vals = confirmedPeople.map((x) => counts[x.key] || 0);
    const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 0;
    planInfo.controls = controls;
    planInfo.text = html`<p class="muted small" id="schedule">Planned ahead: ${ups.length} round${ups.length === 1 ? '' : 's'} to play, about ${minPerRound()} minutes each, so times are rough. ${lo === hi ? `Everyone plays ${lo} round robin games.` : `Everyone plays ${lo}–${hi} round robin games.`}${me ? ` You're on court in ${mine} of these ${ups.length} rounds.` : ''}${admin ? ' "Start round" plays the next one.' : ''}</p>`;
    return '';
  })();

  // ----- Schedule tab: the night in three parts (round robin, brackets, final), each a table of its rounds: played,
  // then planned, then any made later. Point at (or tap) a name, or pick one in Find, to light up all of that person's
  // games across the tab (public/app.js); a logged-in player starts picked out.
  const showSched = admin || !formatHidden(t);
  const ppl = peopleIn(regs);
  const planned = t.brackets ? brk.plannedRounds(t, regs) : rrplan.status(t, confirmed.map((r) => r.id)) === 'ok' ? rrplan.upcoming(t) : [];
  const known = {};
  rounds.forEach((r, i) => { known[i] = { r }; });
  planned.forEach((r) => { if (!known[r.index]) known[r.index] = { r, planned: true }; });
  const totalRounds = Math.max(rp.total, n + planned.length);
  const atRound = (k) => (k < n ? startedTime(rounds[k].startedAt)
    : live ? startedTime(new Date(new Date(live.startedAt).getTime() + (k - n + 1) * minPerRound() * 60000).toISOString())
    : fmtTime(t.start + START_BUFFER + k * minPerRound()));
  const phaseAt = (k) => (k < n ? phaseOf(t, k) : rp.final && k === totalRounds - 1 ? 'Final' : (t.brackets ? k >= t.brackets.at : rp.split && k >= rp.rr) ? 'Brackets' : 'Round robin');
  const ks = (ph) => [...Array(totalRounds).keys()].filter((k) => phaseAt(k) === ph);
  const span = (list) => (list.length > 1 ? `rounds ${list[0] + 1}–${list[list.length - 1] + 1}` : list.length ? `round ${list[0] + 1}` : '');
  const range = (from, count) => [...Array(count).keys()].map((x) => from + x);
  const chip = ([name, key]) => html`<span class="ng-chip nm ${key.endsWith(':guy') ? 'g' : 'h'} ${key === me ? 'me' : ''}" data-p="${key}" title="${name}">${name}</span>`;
  const chips = (units) => sortedPeople(units.flatMap(ppl)).map(chip);
  const roundHead = (k) => html`<th>${k + 1}${k === n - 1 && !P.over ? html` <em class="now">now</em>` : ''}<span>${k < n ? '' : '≈ '}${atRound(k)}</span></th>`;
  const rowCls = (k) => `${known[k] && known[k].planned ? 'planned' : ''} ${k === n - 1 && !P.over ? 'cur' : ''}`;
  const headsFor = (cols) => cols.flatMap((c) => [0, 1].map((side) => sched.teamName(c, side).name));
  const teamCell = (r, c, side, tag) => {
    const teams = c == null ? null : r.courts[c];
    if (!teams) return html`<td class="ng-none">–</td>`;
    const sc = (r.scores || [])[c];
    return html`<td data-team="${sched.teamName(c, side).name}">${tag && side === 0 ? btag(r, c, 'xs') : ''}${sc ? html`<b class="sc ${sc[side] > sc[1 - side] ? 'win' : ''}">${sc[side]}</b>` : ''}${chips(teams[side])}</td>`;
  };
  // A round's row: `cols` the round's court for each column pair (null: none), `sitting` who sits out. Finished rounds
  // (not the one on now) fold to one line of scores; tap it to see the teams (public/app.js).
  const folded = (k) => k < n - 1 || (P.over && k < n);
  const row = (k, cols, sitting, tag, noFold) => {
    const r = known[k].r;
    const fold = !noFold && folded(k);
    const full = html`<tr data-round="${k + 1}" class="${rowCls(k)}${fold ? ' full' : ''}">${roundHead(k)}${cols.flatMap((c) => [0, 1].map((side) => teamCell(r, c, side, tag)))}<td data-team="" class="sit">${sitting.length ? chips(sitting) : html`<span class="ng-none">nobody</span>`}</td></tr>`;
    if (!fold) return full;
    const scores = cols.filter((c) => c != null && r.courts[c]).map((c) => {
      const sc = (r.scores || [])[c], a = sched.teamName(c, 0).name, b = sched.teamName(c, 1).name;
      return sc ? `${a} ${sc[0]}–${sc[1]} ${b}` : `${a} vs ${b}: no score`;
    });
    return html`<tr class="sum" data-sum="${k + 1}"><th>${k + 1}<span>${atRound(k)}</span></th><td colspan="${cols.length * 2 + 1}"><button type="button" class="sum-btn" aria-expanded="false"><span class="sum-scores">${scores.join(' · ') || 'Everyone here sat out'}</span><span class="sum-who"></span><span class="sum-more"></span></button></td></tr>${full}`;
  };
  const later = (k, what, ncols) => html`<tr data-round="${k + 1}" class="todo">${roundHead(k)}<td colspan="${ncols * 2 + 1}" class="muted">${what}</td></tr>`;
  const schedTable = (heads, body) => html`<div class="ng-sample-wrap"><table class="ng-sample sched-table">
    <thead><tr><th>Round</th>${heads.map((h) => html`<th data-team="${h}">${h}</th>`)}<th>Sit out</th></tr></thead><tbody>${body}</tbody></table></div>`;
  const tierList = (tiers, courtsOf) => html`<div class="stack">${tiers.map((u, i) => html`<div class="tier-row"><span class="btag ${i === 0 ? 'upper' : 'lower'}">${brk.tierName(i, tiers.length)}${courtsOf ? ' · ' + courtRange(1 + courtsOf.slice(0, i).reduce((x, y) => x + y, 0), courtsOf[i]) : ''} · ${u.flatMap(ppl).length}</span> ${chips(u)}</div>`)}</div>`;

  const everyone = sortedPeople(confirmedPeople.map((x) => [x.name, x.key]));
  const findBar = !showSched || !(n || planned.length || t.brackets) ? '' : html`<section class="card sched-findbar">
    <div class="row between"><label class="sched-find-wrap">Find someone <select class="sched-find"><option value="">Pick a name…</option>${[['Guys', 0], ['Girls', 1]].map(([label, g]) => html`<optgroup label="${label}">${everyone.filter((x) => isGirl(x) === g).map(([name, key]) => html`<option value="${key}">${name}</option>`)}</optgroup>`)}</select></label>
      <span class="muted small">or point at (tap) any name below</span></div>
    <p class="ng-hl-note" aria-live="polite">${me ? '' : 'All of their games light up, in every part of the night.'}</p>
  </section>`;

  // Round robin
  const rrKs = ks('Round robin');
  const rrCols = range(0, Math.max(t.courts, ...rrKs.filter((k) => known[k]).map((k) => known[k].r.courts.length)));
  const rrSection = !showSched || !rrKs.length || (!n && !planned.length && !admin) ? '' : html`<section class="card" id="rr-rounds">
    <div class="row between"><h2 class="h2">Round robin <span class="muted">${span(rrKs)}</span></h2>${planInfo.controls || ''}</div>
    ${canReset && n >= rp.rr ? rebuildButton : ''}
    ${canReset ? html`<dialog id="rebuild-options" class="card" aria-labelledby="rebuild-title">
      <div class="stack-lg">
        <h2 class="h2" id="rebuild-title">Rebuild schedule</h2>
        ${rp.rr > n ? html`<form method="post" action="/tournaments/${t.id}/rrplan">
          <button class="btn btn-primary btn-block" name="action" value="build">Rebuild remaining rounds</button>
          <p class="muted small">Keep teams and scores through round ${n}.</p>
        </form>` : ''}
        <form method="post" action="/tournaments/${t.id}/rrplan" data-confirm="Delete all scores from ${n} started round${n === 1 ? '' : 's'} and court assignments and rebuild the entire round robin? This reopens sign-ups until you start round 1 again. Registrations and payments stay saved.">
      <input type="hidden" name="snapshot" value="${JSON.stringify(rounds.map(r => [r.startedAt, r.scores]))}">
      <button class="btn btn-outline btn-block" name="action" value="reset-all">Clear all scores &amp; rebuild from round 1</button>
      <p class="muted small">Reshuffle all rounds and reopen sign-ups. Registrations and payments stay saved.</p>
    </form>
        <button type="button" class="btn btn-outline btn-xs" data-dismiss-rebuild>Cancel</button>
      </div>
    </dialog>` : ''}
    ${planInfo.text || ''}
    ${schedTable(headsFor(rrCols), rrKs.map((k) => (known[k]
      ? row(k, rrCols.map((c) => (known[k].r.courts[c] ? c : null)), known[k].r.sitting)
      : later(k, admin ? 'Not planned yet: build the schedule, or it’s made when you start it.' : 'Made when the round starts.', rrCols.length))))}
  </section>`;

  // Brackets: each bracket its own table, on its own courts
  const brKs = ks('Brackets');
  let bracketsCard = '';
  if (showSched && (t.brackets || (!P.over && (rp.split || rp.final)))) {
    const brTimes = brKs.length ? ` (≈ ${atRound(brKs[0])}${brKs.length > 1 ? '–' + atRound(brKs[brKs.length - 1]) : ''})` : '';
    if (t.brackets) {
      const tiers = brk.members(t, regs);
      const tc = brk.tierCourts(t);
      bracketsCard = html`<section class="card" id="brackets">
        <div class="row between"><h2 class="h2">Brackets <span class="muted">${span(brKs)}</span></h2>
          ${admin && rounds.length === t.brackets.at ? html`<form method="post" action="/tournaments/${t.id}/brackets" data-confirm="Undo the brackets? Everyone goes back to the round robin."><button class="btn btn-outline btn-xs" name="action" value="unsplit">Undo brackets</button></form>` : ''}</div>
        <p class="muted small">Split by the round robin standings after round ${t.brackets.at}. ${tc ? 'Each bracket has its own courts.' : 'The brackets take turns on court.'} Teams change every round within each bracket, all planned at the split. Bracket standings are in the Stats tab.</p>
        ${tierList(tiers, tc)}
        ${brKs.length ? tiers.map((u, i) => {
          const set = new Set(u);
          const cols = tc ? range(tc.slice(0, i).reduce((x, y) => x + y, 0), tc[i]) : [0];
          return html`<h3 class="h3 tier-head"><span class="btag ${i === 0 ? 'upper' : 'lower'}">${brk.tierName(i, tiers.length)} bracket</span></h3>
            ${schedTable(headsFor(cols), brKs.map((k) => {
              if (!known[k]) return later(k, 'Made when it starts.', cols.length);
              const r = known[k].r;
              const mine = r.courts.map((_, c) => c).filter((c) => brk.tierIndex((r.brackets || [])[c]) === i);
              return row(k, cols.map((_, j) => (mine[j] == null ? null : mine[j])), r.sitting.filter((x) => set.has(x)));
            }))}`;
        }) : ''}
      </section>`;
    } else {
      const ps = stand.personStats(t);
      const counts = confirmedPeople.map((x) => (ps[x.key] || { played: 0 }).played);
      const fewest = counts.length ? Math.min(...counts) : 0;
      const pj = brk.projected(t, regs);
      bracketsCard = html`<section class="card" id="brackets">
        <h2 class="h2">Brackets <span class="muted">${span(brKs)}</span></h2>
        <p class="muted">${rp.split ? `After round ${rp.rr}, the round robin standings split everyone into brackets: ${bracketsText(t)}.` : `The final (round ${rp.total}) splits everyone into brackets by the round robin standings: ${bracketsText(t)}.`}${brKs.length ? ` Every bracket round${brTimes} is planned the moment the brackets are set.` : ''}</p>
        ${pj ? html`<h3 class="h3">If the round robin ended now</h3>${tierList(pj.tiers, pj.courts)}<p class="muted small">From the round robin standings so far; it changes as scores come in.</p>`
          : html`<p class="muted small">Once scores are in, this shows who would be in each bracket if the round robin ended now.</p>`}
        ${admin ? html`<p class="${fewest >= 3 ? 'c-green' : 'note'}"><b>Fewest scored games so far: ${fewest}.</b> ${fewest >= 3 ? 'Everyone has played at least 3, so the standings are a fair guide.' : 'Splitting after everyone has 3 or more makes the standings fairer.'}</p>
        ${stand.hasScores(t) && rp.split && !splitDue
          ? html`<form method="post" action="/tournaments/${t.id}/brackets" data-confirm="Split into brackets now, before round ${rp.rr} is done? The current standings decide the brackets."><button class="btn btn-outline btn-xs" name="action" value="split">Split now instead</button></form>` : ''}` : ''}
      </section>`;
    }
  }

  // Final
  const finK = ks('Final')[0];
  const finCols = finK != null && known[finK] ? known[finK].r.courts.map((_, c) => c) : [];
  const finalSection = !showSched || finK == null ? '' : html`<section class="card" id="final">
    <h2 class="h2">Final <span class="muted">round ${finK + 1}</span></h2>
    ${known[finK] ? schedTable(headsFor(finCols), row(finK, finCols, known[finK].r.sitting, true, true))
      : html`<p class="muted">≈ ${atRound(finK)}. Each bracket's best play one game on teams balanced by bracket rank (1st, 4th, 5th vs 2nd, 3rd, 6th), so it's made when it starts, from the bracket standings. ${t.prize ? `Prize: ${t.prize}.` : ''}</p>`}
  </section>`;

  let bracketsStats = '';
  if (t.brackets) {
      bracketsStats = html`<section class="card" id="playoff-standings">
        <div class="row between"><h2 class="h2">Bracket standings</h2><span class="muted small">Point differential in bracket games and the final</span></div>
        ${bracketsBlock(t, regs)}
      </section>`;
  }

  let timeCard = '';
  if (n) {
    const counts = confirmedPeople.map((x) => {
      const dots = rounds.map((round) => (round.courts.some(([a, b]) => playsIn(a, x) || playsIn(b, x)) ? 'played' : round.sitting.some((u) => u === x.key || u === x.reg.id) ? 'sat' : 'none'));
      return { x, dots, played: dots.filter((d) => d === 'played').length };
    }).sort((a, b) => a.played - b.played || a.x.name.localeCompare(b.x.name));
    const lo = Math.min(...counts.map((c) => c.played)), hi = Math.max(...counts.map((c) => c.played));
    const onCourt = rounds[n - 1].courts.reduce((m, [a, b]) => m + [...a, ...b].flatMap(names).length, 0);
    timeCard = html`<section class="card" id="playing-time">
      <h2 class="h2">Playing time</h2>
      <p class="muted small">One dot per round: <span class="pdot played"></span> played, <span class="pdot sat"></span> sat out, <span class="pdot none"></span> not signed up yet. Fewest games first, so the top of the list plays next.</p>
      <p class="c-green"><b>${onCourt} players on court each round · ${n} round${n > 1 ? 's' : ''} played · everyone has ${lo === hi ? lo : lo + '–' + hi} game${hi === 1 ? '' : 's'}</b></p>
      <div class="ptime">
        ${counts.map((c) => html`<div class="ptime-row"><span class="ptime-name">${c.x.name}</span><span class="dots">${c.dots.map((d) => html`<span class="pdot ${d}"></span>`)}</span><b>${c.played}</b></div>`)}
      </div>
    </section>`;
  }

  const pl = P.pl;
  const organizer = store.userName(t.ownerId);
  const header = html`<section class="card">
    <div class="row">
      <span class="badge ${statusClass}">${statusText}</span>
      ${admin ? html`<span class="badge badge-prize">You're organizing</span>` : ''}
      ${admin && saved ? html`<span class="muted small">Saved</span>` : ''}${admin && moved ? html`<span class="badge badge-ok">${moved} player${moved === 1 ? '' : 's'} moved up from the waitlist</span>` : ''}
    </div>
    <h1 class="h-title">${t.name}</h1>
    <p class="muted">${whenLine(t)}${t.venue ? ' · ' + t.venue : ''}${formatHidden(t) ? '' : ` · ${t.courts} court${t.courts > 1 ? 's' : ''} · ${split ? 'Partners split up to play' : 'Partners stay together'}`}${!admin && organizer ? ` · Organized by ${organizer}` : ''}</p>
    <div class="meter" aria-label="${confirmed.length * 2} of ${t.maxPairs * 2} spots taken"><div style="width:${Math.min(100, Math.round((confirmed.length / t.maxPairs) * 100))}%"></div></div>
    <p><b>${P.left ? `${P.left} spots left` : 'Full'}</b> <span class="muted">· ${confirmed.length * 2} / ${t.maxPairs * 2} players${waiting.length ? ` · ${waiting.length * 2} on waitlist` : ''} · Entry fee: ${t.fee || 'TBD'}${t.prize ? ` · Prize: ${t.prize}` : ''}</span></p>
    ${admin ? html`<div class="row between admin-actions">
      <div class="row">
        <a class="btn btn-primary" href="/tournaments/${t.id}/edit">Edit details</a>
        ${t.status === 'draft' ? html`<form method="post" action="/tournaments/${t.id}/status"><input type="hidden" name="status" value="open"><button class="btn btn-yellow" type="submit">Publish</button></form>` : ''}
      </div>
      <form method="post" action="/tournaments/${t.id}/delete" data-confirm="Delete ${t.name} and everyone signed up? This can't be undone."><button class="btn btn-danger" type="submit">Delete</button></form>
    </div>` : ''}
  </section>`;

  const infoPanel = html`
  ${admin ? html`<section class="card">
    <h2 class="h2">Share with players</h2>
    ${t.status === 'draft'
      ? html`<p class="muted">This is a draft, so players can't see it yet. Publish it to get a link to share.</p>`
      : html`<p class="muted small">Players open this link to see everything on this page and sign up. They don't need an account. They see the same tabs as you, without the buttons.</p>
        <div class="row nowrap-row">
          <input class="mono" id="plink" type="text" value="${link}" readonly aria-label="Player link">
          <button class="btn btn-yellow" type="button" data-copy="plink">Copy link</button>
        </div>`}
  </section>` : ''}
  <section id="signup">${P.formBlock}</section>
  ${formatHidden(t)
    ? html`<section class="stats stats-1">
    <div class="card stat"><div class="num c-coral">${pl.players}</div><div class="cap">players we're aiming for</div></div>
  </section>`
    : html`<section class="stats">
    <div class="card stat"><div class="num c-coral">${pl.players}</div><div class="cap">players</div></div>
    <div class="card stat"><div class="num c-teal">${t.courts}</div><div class="cap">court${t.courts > 1 ? 's' : ''}</div></div>
    <div class="card stat"><div class="num c-purple">${pl.onCourt}</div><div class="cap">on court each round</div></div>
    <div class="card stat"><div class="num c-gold">${pl.rounds}</div><div class="cap">rounds in ${t.hours} hrs (${phaseText(pl)}), games to ${POINTS_TO}</div></div>
  </section>`}
  <section class="card">
    <h2 class="h2">How it works</h2>
    <div class="steps">
      <div><b class="c-coral">Sign up.</b> One guy and one girl per sign-up.${t.allowSolo ? " No partner? Sign up on your own and you'll be paired up at random with someone of the opposite gender." : ''} Sign-ups close when the first round starts.</div>
      ${formatHidden(t)
        ? html`<div><b class="c-teal">The format.</b> Coming soon: how teams are made, the courts and how the night runs.</div>
      ${t.prize ? html`<div><b class="c-gold">Prize.</b> ${t.prize}</div>` : ''}`
        : html`<div><b class="c-teal">Mix it up.</b> ${formatText(t)}</div>
      <div><b class="c-purple">Fair play time.</b> ${pl.onCourt} on court each round. We track every game, and whoever has played least goes on next${pl.even ? `, so with a full house everyone plays ${pl.games} round robin games` : ''}.</div>
      <div><b class="c-gold">The night.</b> ${playoffLine(t)}${t.prize ? html` <b>Prize:</b> ${t.prize}` : ''}</div>`}
    </div>
    ${admin && formatHidden(t) ? html`<p class="muted small">The format is hidden from players: they see the date, the player count and how to sign up. <a href="/tournaments/${t.id}/edit">Edit details</a> to show it.</p>` : ''}
    ${t.payment ? html`<div class="paybox"><b>Payment</b><p>${t.payment}</p></div>` : ''}
    ${t.contact ? html`<p class="muted small">Questions? Email <a href="mailto:${t.contact}">${t.contact}</a></p>` : ''}
  </section>`;

  const peoplePanel = admin ? html`
  <section class="stats stats-5">
    <div class="card stat"><div class="num c-coral">${confirmedPeople.length}/${t.maxPairs * 2}</div><div class="cap">players confirmed</div></div>
    <div class="card stat"><div class="num c-teal">${waiting.length * 2}</div><div class="cap">on waitlist</div></div>
    <div class="card stat"><div class="num c-gold">${solos.length}</div><div class="cap">${split ? 'waiting to be paired' : 'need a partner'}</div></div>
    <div class="card stat"><div class="num c-purple">${paid}/${confirmedPeople.length}</div><div class="cap">players paid</div></div>
    <div class="card stat"><div class="num c-coral">${n}</div><div class="cap">round${n === 1 ? '' : 's'} played</div></div>
  </section>
  <section class="card" id="pairs">
    <div class="row between">
      <h2 class="h2">People</h2>
      <div class="row">
        ${emails ? html`<a class="btn btn-outline btn-xs" href="mailto:?bcc=${encodeURIComponent(emails)}&amp;subject=${encodeURIComponent(t.name)}">Email all</a>` : ''}
        <a class="btn btn-outline btn-xs" href="/tournaments/${t.id}/export.csv">Export CSV</a>
      </div>
    </div>
    <p class="muted small">Entry fee: ${t.fee || 'TBD'}${t.payment ? ', ' + t.payment.replace(/\.?$/, '. ') : '. '}${split ? 'Partners are split up to play, so people are listed one by one. Guys and girls are kept even: someone signed up alone is confirmed once someone of the opposite gender signs up alone too.' : 'Removing someone keeps their partner signed up: someone waiting for a partner takes the spot, or the partner goes back to looking for one.'}</p>
    ${people.length === 0 && solos.length === 0
      ? html`<p class="muted">No one has signed up yet.</p>`
      : html`<div class="table-scroll"><table>
        <thead><tr><th>#</th><th>Name</th><th></th>${split ? '' : html`<th>Partner</th>`}<th>Signed up</th><th>Status</th><th>Paid</th><th><span class="sr-only">Remove</span></th></tr></thead>
        ${(() => {
          const cols = split ? 7 : 8;
          const confirmedRows = people.filter((x) => x.confirmed), waitRows = people.filter((x) => !x.confirmed);
          const group = (title, note, count) => html`<tr class="group"><th colspan="${cols}">${title} <span class="muted">${count}</span>${note ? html`<span class="group-note">${note}</span>` : ''}</th></tr>`;
          const personRow = (x, i) => html`<tr class="${x.confirmed ? '' : 'wait'} ${x.who === 'guy' && !split ? 'pair-start' : ''}">
          <td class="muted">${i + 1}</td>
          <td><b>${x.name}</b>${x.email ? html`<div class="small muted">${x.email}</div>` : ''}</td>
          <td>${genderBadge(x.who)}</td>
          ${split ? '' : html`<td class="small">${x.partner}${x.reg.matched ? html` <span class="muted">(matched)</span>` : ''}</td>`}
          <td class="small muted nowrap">${signedUp(x.reg.createdAt)}${x.reg.addedByOrganizer ? ' · by you' : ''}</td>
          <td>${x.confirmed
            ? html`<span class="badge badge-ok">Confirmed</span>`
            : html`<span class="badge badge-warn">Waitlist #${x.waitPos}</span><div class="small muted">with ${x.partner}</div>`}</td>
          <td>${toggle(`/registrations/${x.reg.id}/paid`, html`<input type="hidden" name="who" value="${x.who}">`, x.paid, x.name)}</td>
          <td><form method="post" action="/registrations/${x.reg.id}/remove" data-confirm="Remove ${x.name}? ${removeNote(x)}"><input type="hidden" name="who" value="${x.who}"><button type="submit" class="linklike danger">Remove</button></form></td>
        </tr>`;
          const soloRow = (x, i) => html`<tr class="solo">
          <td class="muted">${i + 1}</td>
          <td><b>${x.name}</b>${x.email ? html`<div class="small muted">${x.email}</div>` : ''}</td>
          <td>${genderBadge(x.gender)}</td>
          ${split ? '' : html`<td class="small muted">—</td>`}
          <td class="small muted nowrap">${signedUp(x.createdAt)}${x.addedByOrganizer ? ' · by you' : ''}</td>
          <td><span class="badge badge-muted">Needs a ${x.gender === 'guy' ? 'girl' : 'guy'} to sign up</span></td>
          <td>${toggle(`/solos/${x.id}/paid`, '', x.paid, x.name)}</td>
          <td><form method="post" action="/solos/${x.id}/remove" data-confirm="Remove ${x.name}?"><button type="submit" class="linklike danger">Remove</button></form></td>
        </tr>`;
          return html`
        ${confirmedRows.length ? html`<tbody>${group('Confirmed', '', confirmedRows.length)}${confirmedRows.map(personRow)}</tbody>` : ''}
        ${waitRows.length ? html`<tbody>${group('Waitlist', 'A guy and a girl move up together when a spot opens.', waitRows.length)}${waitRows.map(personRow)}</tbody>` : ''}
        ${solos.length ? html`<tbody>${group('Signed up alone', `Each is matched with the next person of the opposite gender who signs up alone${full ? ', then joins the waitlist' : ''}.`, solos.length)}${solos.map(soloRow)}</tbody>` : ''}`;
        })()}
        </table></div>`}
  </section>` : html`${P.whoSections || ''}${regs.length || solos.length ? '' : html`<div class="card"><p class="muted">No one has signed up yet.</p></div>`}`;

  const started = n > 0;
  const liveRefresh = !admin && started && !P.over && t.status !== 'draft';
  return layout(t.name, html`
<main class="wrap page dash stack-lg" ${admin ? html`data-inplace` : ''} ${liveRefresh ? html`data-live` : ''} data-default-tab="${started ? 'courts' : 'info'}">
  ${P.preview ? html`<div class="alert">Draft: only you can see this page until you publish it.</div>` : ''}
  ${header}

  <nav class="dtabs" role="tablist" aria-label="Tournament sections">
    <a class="dtab" role="tab" href="#info" data-tab="info">${admin || P.started || P.over ? 'Info' : 'Sign up'}</a>
    <a class="dtab" role="tab" href="#people" data-tab="people">People <span class="dtab-count">${confirmedPeople.length}</span></a>
    <a class="dtab" role="tab" href="#courts" data-tab="courts">Courts${n ? html` <span class="dtab-count">Round ${n}</span>` : ''}</a>
    ${findBar || rrSection || scheduleCard || bracketsCard || finalSection ? html`<a class="dtab" role="tab" href="#schedule" data-tab="schedule">Schedule</a>` : ''}
    <a class="dtab" role="tab" href="#stats" data-tab="stats">Stats</a>
  </nav>

  <div class="tabpanel stack-lg" role="tabpanel" data-panel="info">${infoPanel}</div>

  <div class="tabpanel stack-lg" role="tabpanel" data-panel="people">${peoplePanel}</div>

  <div class="tabpanel stack-lg" role="tabpanel" data-panel="courts">
  ${P.over && !admin ? '' : roundsCard}
  ${P.over && !admin ? pastRounds(t, regs, me) : earlierCard}
  </div>

  <div class="tabpanel stack-lg" role="tabpanel" data-panel="schedule" data-sched ${me ? html`data-me="${me}"` : ''}>
  ${scheduleCard}
  ${findBar}
  ${rrSection}
  ${bracketsCard}
  ${finalSection}
  </div>

  <div class="tabpanel stack-lg" role="tabpanel" data-panel="stats" data-default-sub="${t.brackets ? 'playoff-standings' : 'standings'}">
  <nav class="subtabs" role="tablist" aria-label="Stats">
    ${t.brackets ? html`<a class="subtab" role="tab" href="#playoff-standings" data-subtab="playoff-standings">Brackets</a>` : ''}
    <a class="subtab" role="tab" href="#standings" data-subtab="standings">${formatHidden(t) && !t.brackets ? 'Standings' : 'Round robin'}</a>
    <a class="subtab" role="tab" href="#playing-time" data-subtab="playing-time">Playing time</a>
  </nav>
  ${bracketsStats}
  ${html`<section class="card" id="standings">
    <div class="row between"><h2 class="h2">${t.brackets ? 'Round robin standings' : 'Standings'}</h2><a class="btn btn-outline btn-xs" href="/leaderboard">Leaderboard</a></div>
    <p class="muted small">${standingsNote}${t.brackets ? ' Round robin games only; bracket games and the final are under Brackets.' : ''} "All tournaments" is each player's per-game average across every tournament on the site, matched by email.</p>
    ${stand.hasScores(t, 0, t.brackets ? t.brackets.at : undefined) ? standingsBlock(rrStandings(t, regs, overallMap), { overall: true }) : html`<p class="muted">${admin ? 'Enter a score in the Courts tab and the standings show up here.' : 'Standings show up here once the first score is in.'}</p>`}
  </section>`}
  ${timeCard}
  </div>

  <p class="center"><a href="/leaderboard">Leaderboard across all tournaments →</a>${admin ? html` · <a href="/dashboard">All my tournaments</a>` : ''}</p>
</main>`, { user, scripts: ['/public/app.js'] });
}

// ---------- public leaderboard (every tournament on the site)
const LEADERBOARD_MIN_GAMES = 5;
function leaderboard(user, overallMap, tournamentCount) {
  const rows = [...overallMap.values()].map((o) => Object.assign(stand.finish(o), { name: o.name, gender: o.gender, events: o.events }));
  // Rank by average point differential per game. Players need a few games to be ranked, so one lucky game doesn't top the board.
  const board = (list) => {
    const ranked = stand.rank(list.filter((x) => x.played >= LEADERBOARD_MIN_GAMES));
    const rest = stand.rank(list.filter((x) => x.played < LEADERBOARD_MIN_GAMES)).map((x) => Object.assign(x, { rank: null }));
    return ranked.concat(rest);
  };
  const opts = { events: true };
  const section = (title, list) => html`<section class="card"><h2 class="h2">${title}</h2>${list.length ? standingsTable(board(list), opts) : html`<p class="muted">No scored games yet.</p>`}</section>`;
  return layout('Leaderboard', html`
<main class="wrap page dash stack-lg">
  <section class="card">
    <h1 class="h-title">Leaderboard</h1>
    <p class="muted">Point differential across ${tournamentCount} tournament${tournamentCount === 1 ? '' : 's'}, round robin, brackets and finals. Ranked by average point differential per game, then win %. You need ${LEADERBOARD_MIN_GAMES} scored games to get a rank. Players are matched by the email they sign up with, so only people who added an email show up.</p>
  </section>
  ${rows.length ? html`${section('Guys', rows.filter((x) => x.gender === 'guy'))}${section('Girls', rows.filter((x) => x.gender === 'girl'))}`
    : html`<section class="card"><p class="muted">No scored games yet.</p></section>`}
</main>`, { user });
}

module.exports = { account, signUp, logIn, notFound, tournamentPage, tournamentForm, tournamentList, leaderboard, publicTournaments };
