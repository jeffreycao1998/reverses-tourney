// Small enhancements: confirm prompts, copy link, steppers and the live summary on the tournament form.
document.addEventListener('submit', (e) => {
  const msg = e.target.getAttribute('data-confirm');
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// For the organizer, buttons (paid, scores, rounds, remove...) update the page in place instead of
// loading it again, so they don't pile up entries in the browser history and Back still leaves the page.
// Identifies a field across a page update: its form's address and hidden fields (e.g. which court), and its name.
function fieldKey(form, input) {
  const hidden = [...form.querySelectorAll('input[type=hidden]')].map((h) => h.name + '=' + h.value).join('&');
  return (form.getAttribute('action') || '') + '?' + hidden + '#' + input.name;
}
document.addEventListener('submit', async (e) => {
  const form = e.target;
  // Read the attributes: a button named "action" (or "method") hides form.action (form.method) behind itself.
  if (e.defaultPrevented || (form.getAttribute('method') || '').toLowerCase() !== 'post' || !form.closest('[data-inplace]')) return;
  e.preventDefault();
  const button = e.submitter;
  const body = new URLSearchParams(new FormData(form));
  if (button && button.name) body.append(button.name, button.value);
  if (button) button.disabled = true;
  try {
    const res = await fetch(new URL(form.getAttribute('action') || location.href, location.href), { method: 'POST', body, credentials: 'same-origin' });
    const to = new URL(res.url);
    if (!res.ok || to.pathname !== location.pathname) { location.assign(res.url); return; }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const fresh = doc.querySelector('main');
    if (!fresh) { location.assign(res.url); return; }
    const y = window.scrollY;
    // Keep what's typed but not saved in the other forms (e.g. the other courts' scores) across the update.
    const typed = new Map();
    document.querySelectorAll('main form').forEach((f) => {
      if (f === form) return;
      f.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea').forEach((input) => {
        if (input.value !== input.defaultValue) typed.set(fieldKey(f, input), input.value);
      });
    });
    const focused = document.activeElement && document.activeElement.form && document.activeElement.form !== form
      ? fieldKey(document.activeElement.form, document.activeElement) : null;
    document.querySelector('main').replaceWith(fresh);
    fresh.querySelectorAll('form').forEach((f) => f.querySelectorAll('input, textarea').forEach((input) => {
      const k = fieldKey(f, input);
      if (typed.has(k)) input.value = typed.get(k);
      if (k === focused) input.focus({ preventScroll: true });
    }));
    document.title = doc.title;
    // Keep the address in step (e.g. a notice), without adding a history entry.
    history.replaceState(history.state, '', to.pathname + to.search + location.hash);
    applyTab();
    initSchedules();
    window.scrollTo(0, y);
    const alert = fresh.querySelector('[role="alert"]');
    if (alert && to.search.includes('notice=')) alert.scrollIntoView({ block: 'center' });
  } catch (err) {
    form.submit(); // network trouble: fall back to a normal submit
  }
});

document.addEventListener('click', (e) => {
  const copyBtn = e.target.closest('[data-copy]');
  if (copyBtn) {
    const input = document.getElementById(copyBtn.dataset.copy);
    const done = () => { copyBtn.textContent = 'Copied!'; setTimeout(() => { copyBtn.textContent = 'Copy link'; }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(input.value).then(done, () => { input.select(); });
    else { input.select(); document.execCommand('copy'); done(); }
  }
  const step = e.target.closest('[data-step]');
  if (step) {
    const input = document.getElementById(step.dataset.for);
    const v = (parseFloat(input.value) || 0) + parseFloat(step.dataset.step);
    input.value = Math.round(Math.max(+input.min, Math.min(+input.max, v)) * 100) / 100;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
});

const form = document.getElementById('tform');
if (form && window.Schedule) {
  const S = window.Schedule;
  const num = (name, d) => { const n = parseInt(form.elements[name].value, 10); return Number.isFinite(n) ? n : d; };
  const radio = (name, d) => { const el = form.querySelector(`input[name="${name}"]:checked`); return el ? parseInt(el.value, 10) : d; };
  const $ = (id) => document.getElementById(id);
  // Format: with "Ensure equal playing time" on, length and players come from one list of formats that
  // come out even (rebuilt when courts or playoffs change). Off, they're set freely. `wanted` is the
  // organizer's last pick, so switching modes or changing courts lands on the closest thing to it.
  const equalBox = $('f-equal'), formats = $('f-formats'), free = $('f-free'), rows = $('f-format-rows');
  const min = parseInt(formats.dataset.min, 10) || 0;
  // Split into brackets (none / halfway / after round N) and the final, as the server reads them.
  const fmtOf = () => {
    const sp = (form.querySelector('input[name="split"]:checked') || {}).value || 'none';
    $('f-split-custom').hidden = sp !== 'custom';
    return { splitAfter: sp === 'none' ? null : sp === 'custom' ? Math.max(1, num('splitAfter', 5)) : 'half', final: (form.querySelector('input[name="final"]:checked') || {}).value !== 'no' };
  };
  // Courts per bracket: the patterns for this many courts, keeping the pick when it still fits.
  let patternsFor = 0;
  const bracketCourts = (courts, used) => {
    const box = $('f-bcourts');
    box.hidden = courts < 2 || !used;
    if (patternsFor !== courts) {
      const cur = (form.querySelector('input[name="bracketCourts"]:checked') || {}).value;
      const list = S.courtPatterns(courts).map((p) => p.join('+'));
      const pick = list.includes(cur) ? cur : list[0];
      $('f-bcourts-pills').innerHTML = list.map((v) => `<label class="pill"><input type="radio" name="bracketCourts" value="${v}"${v === pick ? ' checked' : ''}><span>${v.split('+').join(' + ')}</span></label>`).join('');
      patternsFor = courts;
    }
    const el = form.querySelector('input[name="bracketCourts"]:checked');
    return el ? el.value.split('+').map(Number) : null;
  };
  const pickedFormat = () => {
    const el = form.querySelector('input[name="format"]:checked');
    if (!el) return null;
    const [h, p] = el.value.split('|').map(Number);
    return { hours: h, players: p };
  };
  const freeValues = () => ({ hours: radio('hours', 4), players: num('maxPlayers', 30) });
  let wanted = equalBox.checked ? (pickedFormat() || { hours: 4, players: 30 }) : freeValues();
  let rowsFor = '';
  const renderRows = (courts, po, force) => {
    const k = courts + '|' + JSON.stringify(po);
    if (!force && rowsFor === k) return;
    rowsFor = k;
    const sel = S.closestFormat(courts, po, wanted.hours, wanted.players, min);
    rows.innerHTML = S.formatsFor(courts, po, min).map((row) => `<div class="format-row">
      <div class="format-len"><b>${row.hours} hours</b><span class="muted small">${S.phaseText(row)}</span></div>
      <div class="format-opts">${row.options.length ? row.options.map((o) => `<label class="fopt${o.games <= 3 ? ' thin' : ''}"><input type="radio" name="format" value="${row.hours}|${o.players}"${sel && sel.hours === row.hours && sel.players === o.players ? ' checked' : ''}><span><b>${o.players}</b> players<br>${o.games} game${o.games === 1 ? '' : 's'} each · ${o.sit ? o.sit + ' sit out' : 'no sitting'}</span></label>`).join('') : `<span class="muted small">Nothing comes out even${min ? ` at ${min}+ players` : ''}.</span>`}</div>
    </div>`).join('');
    // Say so when the closest equal format isn't what was picked before.
    const note = $('f-closest');
    const moved = sel && (sel.hours !== wanted.hours || sel.players !== wanted.players);
    note.hidden = !moved;
    if (moved) note.innerHTML = `<b>Closest equal format:</b> ${sel.hours} hours with ${sel.players} players (you had ${wanted.hours} hours with ${wanted.players}).`;
  };
  // Only the visible group is sent with the form.
  const setMode = () => {
    const on = equalBox.checked;
    formats.hidden = !on; free.hidden = on;
    free.querySelectorAll('input, button').forEach((el) => { el.disabled = on; });
    formats.querySelectorAll('input').forEach((el) => { el.disabled = !on; });
  };
  equalBox.addEventListener('change', () => {
    if (equalBox.checked) {
      wanted = freeValues();
      renderRows(Math.max(1, num('courts', 2)), fmtOf(), true);
    } else {
      const f = pickedFormat() || wanted;
      wanted = f;
      const h = form.querySelector(`input[name="hours"][value="${f.hours}"]`);
      if (h) h.checked = true;
      form.elements.maxPlayers.value = f.players;
      $('f-closest').hidden = true;
    }
    setMode();
  });
  form.addEventListener('change', (e) => {
    if (e.target.name === 'format') { wanted = pickedFormat(); $('f-closest').hidden = true; }
    if (e.target.name === 'hours') wanted = freeValues();
  });
  form.addEventListener('input', (e) => { if (e.target.name === 'maxPlayers') wanted = freeValues(); });
  const update = () => {
    const t = Object.assign({ start: radio('start', 1080), courts: Math.max(1, num('courts', 2)) }, fmtOf());
    t.bracketCourts = bracketCourts(t.courts, t.splitAfter != null || t.final);
    $('f-bsizes').hidden = t.splitAfter == null;
    t.bracketSizes = (form.querySelector('input[name="bracketSizes"]:checked') || {}).value || 'full';
    if (equalBox.checked) renderRows(t.courts, { splitAfter: t.splitAfter, final: t.final });
    setMode();
    const f = equalBox.checked ? (pickedFormat() || wanted) : freeValues();
    t.hours = f.hours;
    t.maxPairs = Math.max(2, Math.floor(f.players / 2));
    t.partners = (form.querySelector('input[name="partners"]:checked') || {}).value;
    const p = S.plan(t);
    if (!equalBox.checked) {
      const g = S.gamesSplit(t.maxPairs, t.courts, p.rr);
      $('f-free-games').textContent = g.even ? `Everyone plays ${g.low} round robin games.` : `Not equal: ${g.extra * 2} play ${g.low + 1} games and ${t.maxPairs * 2 - g.extra * 2} play ${g.low}.`;
    }
    form.querySelectorAll('[data-counts]').forEach((el) => { el.textContent = S.countsText(t, el.dataset.counts); });
    if ($('f-night') && window.Night) $('f-night').innerHTML = window.Night.render(t);
    const math = $('f-math');
    if (math) math.innerHTML = S.mathLines(t).map((l) => '<li>' + l + '</li>').join('');
    $('s-rounds').textContent = S.roundsLine(t);
    const date = form.elements.date.value;
    let when = 'Pick a date';
    if (date) {
      const [y, m, d] = date.split('-').map(Number);
      when = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    }
    $('s-when').textContent = when + ' · ' + S.fmtTime(t.start) + ' – ' + S.fmtTime(t.start + t.hours * 60);
    $('s-oncourt').textContent = p.onCourt;
    $('s-players').textContent = p.players;
    $('s-sitting').textContent = p.sitting;
    $('s-warn').hidden = !p.warning;
    $('s-warn').textContent = p.warning;
  };
  // Solo sign-ups are always on when partners split up to play.
  const solo = document.getElementById('f-allowSolo'), lockNote = document.getElementById('solo-locked');
  let soloBefore = solo ? solo.checked : false;
  const syncSolo = () => {
    if (!solo) return;
    const split = !!form.querySelector('input[name="partners"][value="split"]:checked');
    if (split && !solo.disabled) soloBefore = solo.checked;
    solo.disabled = split;
    solo.checked = split ? true : soloBefore;
    lockNote.hidden = !split;
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'partners') syncSolo(); });
  syncSolo();
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
}

// Tournament page tabs: Info / People / Courts / Stats. The address hash picks the tab (server redirects
// use anchors like #rounds or #signup, which map onto a tab). Switching tabs doesn't add history entries.
const TAB_FOR = { info: 'info', signup: 'info', done: 'info', people: 'people', pairs: 'people', courts: 'courts', rounds: 'courts', brackets: 'schedule', schedule: 'schedule', 'schedule-table': 'schedule', earlier: 'courts', stats: 'stats', standings: 'stats', 'playing-time': 'stats', 'playoff-standings': 'stats' };
function applyTab() {
  const main = document.querySelector('main[data-default-tab]');
  if (!main) return;
  main.classList.add('tabs-on');
  const h = location.hash.slice(1);
  const tab = TAB_FOR[h] || (h.startsWith('round-') ? 'courts' : main.dataset.defaultTab);
  main.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  main.querySelectorAll('[data-tab]').forEach((a) => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    a.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  // Stats sub-tabs: Playoffs / Round robin / Playing time. Each sub-tab is one card, picked by its id in the hash.
  const stats = main.querySelector('[data-panel="stats"]');
  if (stats) {
    const subs = [...stats.querySelectorAll('[data-subtab]')].map((a) => a.dataset.subtab);
    const sub = subs.includes(h) ? h : stats.dataset.defaultSub;
    subs.forEach((id) => { const card = document.getElementById(id); if (card) card.hidden = id !== sub; });
    stats.querySelectorAll('[data-subtab]').forEach((a) => {
      const on = a.dataset.subtab === sub;
      a.classList.toggle('on', on);
      a.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  // An earlier round's anchor: open that round so it's visible.
  if (h.startsWith('round-')) {
    const det = document.getElementById(h);
    if (det && det.tagName === 'DETAILS') det.open = true;
  }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-tab], [data-subtab]');
  if (!a) return;
  e.preventDefault();
  history.replaceState(history.state, '', location.pathname + location.search + '#' + (a.dataset.tab || a.dataset.subtab));
  applyTab();
});
window.addEventListener('hashchange', applyTab);
applyTab();

// Small "playing for" clocks.
const tickClocks = () => document.querySelectorAll('.clock-sm[data-since]').forEach((el) => {
  const s = Math.max(0, Math.floor((Date.now() - +el.dataset.since) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  el.textContent = (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
});
tickClocks();
setInterval(tickClocks, 1000);

// Players' view while the tournament is on: refresh the People, Courts and Stats tabs every 20 seconds,
// so it can stay open on a phone. Rounds someone opened stay open. (The organizer's view updates when
// they press a button, and isn't refreshed under them while they type a score.)
if (document.querySelector('main[data-live]')) {
  setInterval(async () => {
    try {
      const res = await fetch(location.pathname, { credentials: 'same-origin' });
      if (!res.ok) return;
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const main = document.querySelector('main[data-live]');
      ['people', 'courts', 'schedule', 'stats'].forEach((name) => {
        const cur = main.querySelector(`[data-panel="${name}"]`), fresh = doc.querySelector(`[data-panel="${name}"]`);
        if (!cur || !fresh) return;
        const open = new Set([...cur.querySelectorAll('details[open]')].map((d) => d.id));
        fresh.querySelectorAll('details').forEach((d) => { if (open.has(d.id)) d.open = true; });
        cur.innerHTML = fresh.innerHTML;
      });
      const tabs = main.querySelector('.dtabs'), freshTabs = doc.querySelector('.dtabs');
      if (tabs && freshTabs) tabs.innerHTML = freshTabs.innerHTML;
      applyTab();
      tickClocks();
      initSchedules();
    } catch (e) { /* offline for a moment: try again next time */ }
  }, 20000);
}

// Schedule tables: the sample round robin on the tournament form (public/night.js) and the Schedule tab's round robin,
// bracket and final tables. Point at a person to light up every game they play (in every table of the group, marked
// data-sched) and see them listed; tap (or click), or pick them in "Find", to keep them lit. Tables are redrawn
// (settings change, live refresh), so the Schedule tab's pick is kept here and put back by initSchedules(); a
// logged-in player starts picked out.
let schedPin = null;
const groupOf = (el) => (el && el.closest ? el.closest('[data-sched]') : null);
function showPerson(group, who) {
  group.classList.toggle('ng-hl', !!who);
  group.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
  group.querySelectorAll('.sum-who').forEach((x) => { x.textContent = ''; });
  const note = group.querySelector('.ng-hl-note');
  if (note && note.dataset.default == null) note.dataset.default = note.textContent;
  const find = group.querySelector('.sched-find');
  if (find) find.value = group.dataset.pin || '';
  const games = [], sits = [];
  let title = '';
  if (who) group.querySelectorAll('.ng-chip[data-p="' + who + '"]').forEach((chip) => {
    chip.classList.add('on');
    title = chip.title;
    const td = chip.closest('td');
    if (!td) return; // a bracket list, not a game
    const tr = td.closest('tr');
    const team = td.dataset.team != null ? td.dataset.team : tr.closest('table').querySelectorAll('thead th')[[...tr.children].indexOf(td)].dataset.team;
    tr.classList.add('on');
    // A folded (finished) round: say where they were on its one line.
    const sum = tr.classList.contains('full') && tr.previousElementSibling;
    if (sum) { sum.classList.add('on'); sum.querySelector('.sum-who').textContent = chip.title.split(' ')[0] + ': ' + (team || 'sat out'); }
    if (team) games.push([+tr.dataset.round, 'round ' + tr.dataset.round + ' on ' + team]); else sits.push(+tr.dataset.round);
  });
  if (!note) return;
  // The line only ever grows, so pointing at someone with more games doesn't push the tables down and back.
  const keep = () => { note.style.minHeight = Math.max(note.offsetHeight, parseFloat(note.style.minHeight) || 0) + 'px'; };
  if (!title) { note.textContent = note.dataset.default; keep(); return; }
  games.sort((a, b) => a[0] - b[0]);
  sits.sort((a, b) => a - b);
  note.textContent = title + ': ' + games.length + ' game' + (games.length === 1 ? '' : 's') + (games.length ? ' (' + games.map((g) => g[1]).join(', ') + ')' : '')
    + (sits.length ? '. Sits out round' + (sits.length > 1 ? 's ' : ' ') + sits.join(', ') + '.' : '.');
  keep();
}
window.addEventListener('resize', () => document.querySelectorAll('.ng-hl-note').forEach((n) => { n.style.minHeight = ''; }));
function pin(group, who) {
  if (who) group.dataset.pin = who; else delete group.dataset.pin;
  if (group.dataset.panel) schedPin = who || '';
  showPerson(group, who);
}
// Finished rounds someone opened stay open across redraws.
const openRounds = new Set();
const sumKey = (sum) => {
  const sec = sum.closest('section');
  return sec.id + '/' + [...sec.querySelectorAll('table')].indexOf(sum.closest('table')) + '/' + sum.dataset.sum;
};
function setOpen(sum, open) {
  sum.classList.toggle('open', open);
  sum.querySelector('.sum-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('.sum-btn');
  if (!btn) return;
  const sum = btn.closest('tr.sum'), open = !sum.classList.contains('open');
  setOpen(sum, open);
  if (open) openRounds.add(sumKey(sum)); else openRounds.delete(sumKey(sum));
});
function initSchedules() {
  document.querySelectorAll('tr.sum').forEach((sum) => { if (openRounds.has(sumKey(sum))) setOpen(sum, true); });
  document.querySelectorAll('[data-sched][data-panel]').forEach((group) => {
    const who = schedPin != null ? schedPin : group.dataset.me || '';
    if (who) group.dataset.pin = who; else delete group.dataset.pin;
    showPerson(group, who);
  });
}
const chipOf = (el) => (el && el.closest ? el.closest('.ng-chip[data-p]') : null);
document.addEventListener('mouseover', (e) => {
  const chip = chipOf(e.target), group = groupOf(chip);
  if (group && !group.dataset.pin) showPerson(group, chip.dataset.p);
});
document.addEventListener('mouseout', (e) => {
  const chip = chipOf(e.target), group = groupOf(chip);
  if (group && !group.dataset.pin && !chipOf(e.relatedTarget)) showPerson(group, null);
});
document.addEventListener('click', (e) => {
  const chip = chipOf(e.target), group = groupOf(chip);
  if (group) pin(group, group.dataset.pin === chip.dataset.p ? '' : chip.dataset.p);
});
document.addEventListener('change', (e) => {
  const group = e.target.matches && e.target.matches('.sched-find') && groupOf(e.target);
  if (group) pin(group, e.target.value);
});
initSchedules();

document.addEventListener('click', (event) => {
  if (event.target.closest('[data-rebuild]')) document.getElementById('rebuild-options').showModal();
  if (event.target.closest('[data-dismiss-rebuild]')) event.target.closest('dialog').close();
});
