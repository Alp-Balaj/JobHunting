/* Job desk — plain JS, one state object, hash routes. Posting text is untrusted: everything is escaped.
   Views are strings; one click, one change and one input listener on the document do the work, so a view
   can be redrawn whenever the state changes. What the user is typing survives a redraw (keepFocus, docs). */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? esc(u) : '#');   // a posting's link is posting text too
const nm = (s) => String(s ?? '').replace(/\\([#&%_$])/g, '$1');               // skills.yml names are LaTeX-escaped (C\#)
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ago = (iso) => { if (!iso) return 'never'; const h = Math.round((Date.now() - new Date(iso).getTime()) / 3.6e6); if (h < 1) return 'just now'; if (h < 48) return `${h} h ago`; return `${Math.round(h / 24)} d ago`; };
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'posting';

// Calendar dates (YYYY-MM-DD) are read as local days, so "today" means today here.
const isDay = (iso) => /^\d{4}-\d{2}-\d{2}/.test(String(iso ?? ''));
const day = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const daysTo = (iso) => { const n = new Date(); return Math.round((day(iso) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); };
const shortDate = (iso) => (isDay(iso) ? day(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(day(iso).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) : esc(iso ?? ''));
const until = (iso) => { const n = daysTo(iso); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 ? `in ${n} days` : n === -1 ? 'yesterday' : `${-n} days ago`; };
const posted = (iso) => { if (!isDay(iso)) return ''; const n = -daysTo(iso); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 14 ? `${n} d ago` : shortDate(iso); };

const ICONS = {
  chart: '<path d="M3 3v18h18"/><path d="M7 16v-4"/><path d="M12 16V8"/><path d="M17 16v-7"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect x="2" y="6" width="20" height="14" rx="2"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  cap: '<path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/>',
  search: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.6-4.6"/>',
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>`,
  moon: `<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>`,
  monitor: `<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>`,
  star: '<path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45 6.2 20.5l1.1-6.45-4.7-4.6 6.5-.95z"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  eyeoff: '<path d="M10.73 5.08a10.74 10.74 0 0 1 11.2 6.57 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-1.44 2.49"/><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24"/><path d="M17.48 17.5a10.75 10.75 0 0 1-15.42-5.15 1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14"/><path d="m2 2 20 20"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  building: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M9 4v16"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  user: '<circle cx="12" cy="8" r="4.5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  loop: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><path d="m10 9 5 3-5 3Z"/>',
  rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1.5"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
};
const I = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const CHEV = '<svg class="chev" viewBox="0 0 13 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0.5 0 12.5 50 0.5 100" vector-effect="non-scaling-stroke"/></svg>';
// Tracker first: the primary tabs are the job hunt itself; CVs, Profile, Learning and Skills sit behind "More". Every id stays routable.
const TABS = [['overview', 'Overview', 'grid', 'Home'], ['jobs', 'Jobs', 'briefcase'], ['applications', 'Applications', 'send', 'Applied'], ['stats', 'Stats', 'chart'], ['companies', 'Companies', 'building', 'Firms'], ['sources', 'Sources', 'rss', 'Feeds'], ['cvs', 'CVs', 'file'], ['profile', 'Profile', 'user'], ['learning', 'Learning', 'cap', 'Learn'], ['skills', 'Skills', 'layers'], ['autopilot', 'Autopilot', 'loop', 'Auto']];
const MORE_TABS = ['cvs', 'profile', 'learning', 'skills', 'autopilot'];
let moreOpen = false;

// The last visit is read once per page load, so the diff stays put while the page is open; it is written when the page is left.
const VISIT_KEY = 'desk-last-visit';
const LAST_VISIT = (() => { try { const v = localStorage.getItem(VISIT_KEY); return v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null; } catch { return null; } })();
const stampVisit = () => { try { localStorage.setItem(VISIT_KEY, new Date().toISOString()); } catch { /* private window */ } };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stampVisit(); });
addEventListener('pagehide', stampVisit);

// Pages may paint their own states: window.DeskStates = { tab: { loading: (arg) => html, error: (message) => html } }.
// loading shows while the server state is still on its way; error replaces the generic card when the first load fails.
// The message is raw: the renderer escapes it. A tab without a hook keeps the global skeleton and the generic card.
window.DeskStates = {};
let S = null;                 // server state
let sel = null;               // the posting open in the inspector (job key)
let visible = [];             // job keys in the order the list shows them
let filters = { q: '', scope: 'all', source: '', minCov: 0, showHidden: false, showBlocked: false, elig: '', sort: 'fit' };
const docs = new Map();       // CV slug, or 'p:<path>' for a profile file → { text: as saved, draft: as typed, hash, mtime: the file's when it was read, saved }
let busy = false; let logFrom = 0; let logTimer = null; let hideTimer = null;
let lastTab = null; let inspKey = null; let dateTimer = null;

// Eligibility from the scan (lib/eligibility.mjs): workable is eligible or likely from Kosovo.
const workable = (j) => j.elig?.level === 'eligible' || j.elig?.level === 'likely';
// ── Triage queue ──
// Fresh: first seen since the last time this browser left the desk (the scan's own "new" stands in on a first visit).
const LAST_DAY = LAST_VISIT ? new Date(LAST_VISIT.getTime() - LAST_VISIT.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : '';
const isFresh = (j) => { if (!LAST_VISIT) return !!j.isNew; const f = String(j.firstSeen || ''); if (!f) return !!j.isNew; if (f.length > 10) return new Date(f) > LAST_VISIT; return f.slice(0, 10) > LAST_DAY || (f.slice(0, 10) === LAST_DAY && !!j.isNew); };
// Applied: an application has gone out or been answered, matched to the posting by url in the server's state (j.application). Saved ones are still to do.
const TRI_APPLIED = ['applied', 'screening', 'technical', 'final', 'offer', 'accepted', 'declined', 'rejected', 'withdrawn', 'ghosted'];
const isApplied = (j) => TRI_APPLIED.includes(j.application?.status);
const isSaved = (j) => j.application?.status === 'saved';
// Same localStorage key as the Applications branch's toggle ('1' hides applied postings from All). The queue always hides them.
const triage = { view: 'queue', hideApplied: (() => { try { return localStorage.getItem('desk-hide-applied') === '1'; } catch { return false; } })() };
const VIEWS = {
  queue: (j) => !j.hidden && !j.gone && workable(j) && !isApplied(j) && !isSaved(j),
  saved: (j) => !j.hidden && isSaved(j),
  applied: (j) => isApplied(j),
  hidden: (j) => j.hidden,
  all: (j) => (filters.showHidden || !j.hidden) && (filters.showBlocked || j.elig?.level !== 'blocked') && (!triage.hideApplied || !isApplied(j)),
};
const VIEW_LABEL = { queue: 'Queue', saved: 'Saved', applied: 'Applied', hidden: 'Hidden', all: 'All' };
filters.sort = 'triage';
const undoStack = [];
function offerUndo(msg, fn) {
  const e = { fn }; undoStack.push(e); if (undoStack.length > 20) undoStack.shift();
  toast(msg, { action: ['Undo', () => { const i = undoStack.indexOf(e); if (i >= 0) undoStack.splice(i, 1); fn(); }] });
}
function undoLast() { const e = undoStack.pop(); if (!e) return toast('Nothing to undo'); $('#toast').hidden = true; e.fn(); }
const SCOPES = { all: () => true, new: isFresh, wanted: (j) => j.wanted, kosovo: (j) => j.kosovo, apply: workable, tracked: (j) => !!S.companies[j.companyKey]?.tracked, nojd: (j) => j.jd?.status !== 'ok' };
const ELIG_LABEL = { eligible: 'Eligible', likely: 'Likely', unclear: 'Unclear', blocked: 'Blocked' };
const IN_INTERVIEW = ['screening', 'technical', 'final'];
const isOpen = (a) => !['offer', 'accepted', 'declined', 'rejected', 'ghosted', 'withdrawn'].includes(a.status) && !archivedOf(a);
const skillName = (id) => nm(S.skills.find((s) => s.id === id)?.name ?? id);
// Skills with nothing to drill yet: committed on an open application without a pack, or a skeleton waiting for one.
const lessonsToWrite = () => [...new Set([...S.applications.filter(isOpen).flatMap((a) => a.committedSkills.filter((s) => !s.hasPack).map((s) => s.id)), ...S.pendingPacks])];

// ───────────────────────────── data ─────────────────────────────
async function api(path, opts) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-desk': '1', ...(opts?.headers) } });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 && body.needsPassphrase) { await login(); return api(path, opts); }
  if (!r.ok) throw Object.assign(new Error(body.error || `HTTP ${r.status}`), { status: r.status, body });
  return body;
}
async function load() { S = await api('/api/state'); render(); }
const RUNS = ['scan', 'fetch', 'paste', 'gaps', 'add', 'tailor', 'build', 'learn', 'register', 'promote'];   // these start a command; the desk runs one at a time
async function act(body) {
  if (busy && RUNS.includes(body.type)) return toast('Wait for the running command to finish');
  try {
    const r = await api('/api/action', { method: 'POST', body: JSON.stringify(body) });
    if (r.state) { S = r.state; render(); }
    if (r.started) watchRun();
    return r;
  } catch (e) { toast(e.message, { error: true }); load().catch(() => render()); }   // drop whatever was shown ahead of the server
}

// Log out button, shown only when the desk has a passphrase.
fetch('/api/session').then((r) => r.json()).then((d) => {
  if (!d.passphrase) return;
  const out = async () => { await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: '{}' }); location.reload(); };
  for (const host of document.querySelectorAll('.side-foot, .mbar')) { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = 'Log out'; b.onclick = out; host.append(b); }
}).catch(() => {});

let loginP = null;
function login() {
  return loginP ||= new Promise((resolve) => {
    modal(`<form id="pp-form"><h2>Unlock the desk</h2><p class="sheet-note">This desk is reachable beyond localhost, so it asks once per browser.</p>
      <div class="field"><label for="pp">Passphrase</label><input type="password" id="pp" autocomplete="current-password" required></div>
      ${SHEET_ERR}<div class="sheet-foot"><button class="btn primary" type="submit">Unlock</button></div></form>`, (box) => {
      $('#pp-form', box).onsubmit = async (e) => {
        e.preventDefault();
        const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: JSON.stringify({ passphrase: $('#pp', box).value }) });
        if (r.ok) { closeModal(); resolve(); } else { sheetError(box, 'Wrong passphrase.', '#pp'); $('#pp', box).select(); }
      };
      $('#pp', box).focus();
    }, false);
  }).finally(() => { loginP = null; });
}

// ───────────────────────────── run log ─────────────────────────────
function watchRun() {
  const bar = $('#runbar'); const log = $('#runlog'); const t0 = Date.now();
  bar.hidden = false; bar.className = 'activity'; log.textContent = ''; log.hidden = true; logFrom = 0;
  $('#run-toggle').textContent = 'Show log'; $('#run-close').hidden = true; $('#run-state').textContent = 'Starting';
  busy = true; clearTimeout(hideTimer); clearInterval(logTimer); paintScan();
  let ticking = false;
  const tick = async () => {
    if (document.hidden || ticking) return;   // paused while the tab is hidden; visibilitychange catches up
    ticking = true;
    try { await poll(); } finally { ticking = false; }
  };
  const poll = async () => {
    let r; try { r = await api(`/api/log?from=${logFrom}`); } catch { return; }
    if (!r.running) { clearInterval(logTimer); stopVis(); busy = false; paintScan(); return; }
    const run = r.running; const secs = Math.max(0, Math.round((Date.now() - (run.startedAt || t0)) / 1000));
    $('#run-label').textContent = run.label;
    $('#run-state').textContent = run.done ? (run.ok ? 'Done' : 'Failed. The log says where.') : `Running, ${secs < 90 ? `${secs} s` : `${Math.round(secs / 60)} min`}`;
    if (r.lines.length) { log.textContent += (logFrom ? '\n' : '') + r.lines.join('\n'); log.scrollTop = 1e9; logFrom = r.next; }
    if (run.done) {
      clearInterval(logTimer); stopVis(); busy = false; bar.classList.add(run.ok ? 'done' : 'failed'); $('#run-close').hidden = false;
      if (!run.ok) { log.hidden = false; $('#run-toggle').textContent = 'Hide log'; }
      else hideTimer = setTimeout(() => { if (log.hidden) bar.hidden = true; }, 6000);   // a success leaves on its own; a failure waits to be read
      await load(); if (H) loadHearings();   // a promotion or a new pack changes what the hearings mean
    }
  };
  stopVis(); const onVis = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', onVis); stopVis = () => { document.removeEventListener('visibilitychange', onVis); stopVis = () => {}; };
  tick(); logTimer = setInterval(tick, 900);
}
let stopVis = () => {};

// ───────────────────────────── ui bits ─────────────────────────────
function toast(msg, opt = {}) {
  const t = $('#toast'); t.hidden = true; t.className = `toast${opt.error ? ' error' : ''}`; t.textContent = msg;
  if (opt.action) { const b = document.createElement('button'); b.textContent = opt.action[0]; b.onclick = () => { t.hidden = true; opt.action[1](); }; t.append(b); }
  void t.offsetWidth; t.hidden = false; clearTimeout(t._t);
  t._t = setTimeout(() => { t.hidden = true; }, Math.max(opt.action ? 6000 : 2600, 60 * String(msg).length));
}
let modalFree = true;   // false: only its own buttons close it (the passphrase)
let modalFrom = null;   // what had the keyboard before the sheet opened
const BEHIND = ['.app', '#inspector', '#appdrawer', '#runbar'];
const SHEET_ERR = '<p class="sheet-note warn" id="m-err" role="alert" hidden></p>';
function sheetError(box, msg, field) { const p = $('#m-err', box); p.textContent = msg; p.hidden = false; if (field) $(field, box).focus(); }
function modal(html, bind, free = true) {
  modalFree = free; modalFrom = document.activeElement;
  $('#modal-body').innerHTML = html; $('#modal').hidden = false; document.body.classList.add('has-modal');
  BEHIND.forEach((q) => { $(q).inert = true; });
  const h = $('#modal-body h2'); if (h) { h.id = 'sheet-title'; $('#modal .sheet').setAttribute('aria-labelledby', 'sheet-title'); }
  bind?.($('#modal-body'));
}
function closeModal() {
  $('#modal').hidden = true; $('#modal-body').innerHTML = ''; document.body.classList.remove('has-modal'); $('#toast').hidden = true;
  BEHIND.forEach((q) => { $(q).inert = false; });
  if (modalFrom?.isConnected) modalFrom.focus({ preventScroll: true }); modalFrom = null;
}
function confirmSheet({ title, note, ok, danger }) {
  return new Promise((resolve) => {
    modal(`<h2>${esc(title)}</h2><p class="sheet-note">${esc(note)}</p><div class="sheet-foot"><button class="btn" id="m-cancel">Cancel</button><button class="btn primary${danger ? ' danger' : ''}" id="m-ok">${esc(ok)}</button></div>`, (box) => {
      $('#m-cancel', box).onclick = () => { closeModal(); resolve(false); };
      $('#m-ok', box).onclick = () => { closeModal(); resolve(true); };
      $(danger ? '#m-cancel' : '#m-ok', box).focus();   // Enter must not be the destructive answer
    });
  });
}
// Redraw `root` without taking the keyboard away: the focused field keeps its text, caret and scroll.
function keepFocus(root, draw) {
  const a = document.activeElement; let k = null;
  if (a && root.contains(a) && a !== root) {
    const d = a.dataset; const at = (x) => `[data-${x}="${CSS.escape(d[x])}"]`;
    const q = a.id ? `#${CSS.escape(a.id)}` : d.act ? at('act') + ['key', 'slug', 'scope', 'step', 'id', 'idx', 'pane', 'theme', 'go', 'status'].filter((x) => d[x] != null).map(at).join('') : d.row ? at('row') : d.co ? at('co') : null;
    // The editor is refilled from its own file's copy (fillCv), never from what the last file's textarea held.
    if (q) k = { q, doc: d.doc, text: a.id !== 'cv-tex' && /^(text|search|textarea)$/.test(a.type) ? a.value : null, s: a.selectionStart, e: a.selectionEnd, top: a.scrollTop };
  }
  draw();
  const n = k && root.querySelector(k.q); if (!n) return;
  if (k.text != null) n.value = k.text;
  n.focus({ preventScroll: true });
  if (n.dataset.doc !== k.doc) return;
  try { n.setSelectionRange(k.s, k.e); } catch { /* not a text field */ }
  n.scrollTop = k.top;
}
function copy(text) {
  const byHand = () => toast(`Could not copy. The command is: ${text}`);   // no clipboard over plain http
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast(`Copied ${text}`), byHand);
  else byHand();
}
function setTheme(t) {
  const root = document.documentElement; root.classList.add("theme-fade"); clearTimeout(setTheme.tm); setTheme.tm = setTimeout(() => root.classList.remove("theme-fade"), 320);
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  try { if (t === 'auto') localStorage.removeItem('desk-theme'); else localStorage.setItem('desk-theme', t); } catch { /* private window */ }
  $$('meta[name=theme-color]').forEach((m) => { m.content = t === 'auto' ? (m.media.includes('dark') ? '#121110' : '#f4f2ee') : t === 'dark' ? '#121110' : '#f4f2ee'; });
  paintAbout(); paintThemeBtn();
}
function paintThemeBtn() {
  const t = document.documentElement.dataset.theme || "auto";
  $$("[data-theme-btn]").forEach((b) => { b.innerHTML = I(t === "auto" ? "monitor" : t === "light" ? "sun" : "moon"); b.title = b.ariaLabel = `Theme: ${t === "auto" ? "system" : t}. Click to change`; });
}

function cov(c) { if (c == null) return '<span class="faint">—</span>'; const cls = c >= 75 ? '' : c >= 50 ? 'mid' : 'low'; return `<span class="cov ${cls}"><span class="num">${c}%</span><span class="bar"><i style="width:${c}%"></i></span></span>`; }
const chip = (s, cls) => `<span class="chip ${cls}" title="${esc((s.terms || []).join(', '))}">${esc(nm(s.name))}</span>`;
const chips = (arr, cls) => (arr || []).map((s) => chip(s, cls)).join('');
const LABELS = { 'not-yet': 'Not yet', ai: 'AI', devops: 'DevOps' };
const label = (id) => LABELS[id] ?? cap(id);
const statusPill = (st) => `<span class="status ${esc(st)}">${esc(label(st))}</span>`;
const breakable = (s) => esc(s).replace(/\//g, '/<wbr>');   // a/long/slash/joined title breaks after a slash, not mid-word
// A committed skill as the game sees it: no pack, a pack to learn, or a beaten hearing (from /api/hearings).
const hearingOf = (s) => (s.tier && H?.ok ? H.tiers.get(s.tier) : null);
const beatenHearing = (s) => !!(s.hasPack && hearingOf(s)?.beaten);
const promoteBtn = (s) => (beatenHearing(s) && s.state !== 'have' ? `<button class="btn small primary" data-act="promote" data-id="${esc(s.id)}" title="The ${esc(s.tier)} hearing is beaten. Add the evidence and it goes on every CV">Promote to have</button>` : '');
const packChip = (s) => `<span class="chip ${esc(s.state)}">${esc(nm(s.name))}<i>${!s.hasPack ? 'no lesson yet' : s.state === 'have' ? 'have' : beatenHearing(s) ? `hearing beaten${hearingOf(s).beatenAt ? ` ${shortDate(hearingOf(s).beatenAt)}` : ''}` : H?.ok ? 'hearing not beaten' : 'lesson ready'}</i></span>${promoteBtn(s)}`;
// What stands between a skill and a lesson. Pack authoring happens on the PC, so a cloud desk only says so.
function lesson(id, has, brief) {
  const cloud = S.mode === 'cloud';
  if (has) return `<span class="lesson ok">${I('check')}In brian-brennt</span>`;
  if (S.pendingPacks.includes(id)) return `<span class="lesson todo">Pack to write</span>${brief || cloud ? '' : `<button class="btn small" data-act="register" data-id="${esc(id)}" title="Validates content/packs/${esc(id)}.json and adds it to the game">Register pack</button>`}`;
  return cloud ? '<span class="lesson">No lesson yet</span>' : `<button class="btn small" data-act="learn" data-id="${esc(id)}">Start a lesson</button>`;
}

function askPosting(pre = {}) {
  modal(`<form id="ap-form"><h2>Add a posting</h2>
    <p class="sheet-note">For a listing the scan does not cover, such as one on a company's own site. Title and company are read from the page when it states them; fill them in when it does not, or when you paste the description.</p>
    <div class="field"><label for="ap-url">Link to the posting</label><input type="text" id="ap-url" inputmode="url" placeholder="https://"></div>
    <div class="field"><label for="ap-title">Title</label><input type="text" id="ap-title"></div>
    <div class="field"><label for="ap-company">Company</label><input type="text" id="ap-company" value="${esc(pre.company || '')}"></div>
    <div class="field"><label for="ap-location">Where <span class="faint">(optional)</span></label><input type="text" id="ap-location"></div>
    <div class="field"><label for="ap-text">Description <span class="faint">(optional: paste it when the page cannot be read)</span></label><textarea id="ap-text"></textarea></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Add posting</button></div></form>`, (box) => {
    const v = (id) => $(id, box).value.trim();
    $('#m-cancel', box).onclick = closeModal;
    $('#ap-form', box).onsubmit = (e) => {
      e.preventDefault();
      if (!/^https?:\/\/\S+$/.test(v('#ap-url'))) return sheetError(box, 'Paste the link to the posting, starting with https://', '#ap-url');
      if (v('#ap-text') && !(v('#ap-title') && v('#ap-company'))) return sheetError(box, 'With a pasted description, give the title and the company too.', v('#ap-title') ? '#ap-company' : '#ap-title');
      const body = { type: 'add', url: v('#ap-url'), title: v('#ap-title'), company: v('#ap-company'), location: v('#ap-location'), text: v('#ap-text') };
      closeModal(); act(body);
    };
    $('#ap-url', box).focus();
  });
}

// The description of a listed posting, copied out of the browser: for pages the desk is not served (Talenta's checkpoint).
function pasteDescription(key) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  modal(`<form id="pd-form"><h2>Paste the description</h2>
    <p class="sub"><a href="${href(j.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(j.title)} at ${esc(j.company)}</a>, select the posting's text, copy it and paste it here. It replaces what is stored for this posting and stays until you paste again.</p>
    <div class="field"><label for="pd-text">Description</label><textarea id="pd-text" rows="12" required></textarea></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Store description</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#pd-form', box).onsubmit = (e) => {
      e.preventDefault();
      const text = $('#pd-text', box).value.trim();
      if (text.length < 200) return sheetError(box, 'That is too short to be a description: copy the whole posting.', '#pd-text');
      closeModal(); act({ type: 'paste', idx: j.idx, text });
    };
    $('#pd-text', box).focus();
  });
}

// A name nothing has yet: acme, acme-2, acme-3.
const freeName = (base, taken) => { let name = base; for (let n = 2; taken(name); n++) name = `${base.slice(0, 44)}-${n}`; return name; };
const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Who a CV goes out to, by company; two applications at one company are told apart by their titles.
const usedBy = (f, self) => f.usedBy.filter((u) => u.slug !== self).map((u) => (f.usedBy.some((o) => o !== u && o.company === u.company) ? `${u.company} (${u.title})` : u.company));
const cvLabel = (f, self) => { const others = usedBy(f, self); return `${f.slug}.tex${others.length ? `, used by ${others.join(', ')}` : ''}`; };

// Starting an application: a CV written for the posting, or one that exists already (two applications, one page).
function askSlug(job, onOk) {
  const files = S.files; const isApp = (n) => S.applications.some((a) => a.slug === n); const isFile = (n) => files.some((f) => f.slug === n);
  const near = files.find((f) => f.usedBy.some((u) => S.applications.find((a) => a.slug === u.slug)?.companyKey === job.companyKey));   // a CV already sent to this company
  let mode = 'new';
  modal(`<form id="sl-form"><h2>Apply to ${esc(job.company)}</h2>
    <p class="sheet-note">${esc(job.title)}</p>
    ${files.length ? `<div class="seg sheet-seg" role="group" aria-label="Which CV"><button type="button" data-mode="new">Write a new CV</button><button type="button" data-mode="reuse">Use a CV I have</button></div>` : ''}
    <p class="sheet-note" id="sl-note"></p>
    <div class="field" id="sl-cv-field" hidden><label for="sl-cv">CV to send</label><select id="sl-cv">${files.map((f) => `<option value="${esc(f.slug)}"${f === near ? ' selected' : ''}>${esc(cvLabel(f))}</option>`).join('')}</select></div>
    <div class="field"><label for="slug" id="sl-label"></label><input type="text" id="slug" value="${esc(freeName(slugify(job.company), (n) => isApp(n) || isFile(n)))}" autocapitalize="off" spellcheck="false"></div>
    ${job.jd?.status === 'ok' ? '' : '<p class="sheet-note warn">No full description fetched for this posting yet, so its skills are judged on the title. Fetch it first for a better result.</p>'}
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit" id="sl-ok"></button></div></form>`, (box) => {
    const paint = () => {
      const reuse = mode === 'reuse';
      $$('[data-mode]', box).forEach((b) => { b.classList.toggle('active', b.dataset.mode === mode); b.setAttribute('aria-pressed', b.dataset.mode === mode); });
      $('#sl-cv-field', box).hidden = !reuse; $('#m-err', box).hidden = true;
      $('#sl-note', box).textContent = reuse
        ? 'Nothing is written. The application is recorded against that CV. Of the skills this posting names that you lack, only the ones that CV already lists count as commitments.'
        : 'Every skill the posting names goes on this CV; the ones you lack become lessons in brian-brennt.';
      $('#sl-label', box).textContent = reuse ? 'Name of this application' : 'Name of the application and of its file, cv/applications/<name>.tex';
      $('#sl-ok', box).textContent = reuse ? 'Use this CV' : 'Generate and build';
    };
    $$('[data-mode]', box).forEach((b) => { b.onclick = () => { mode = b.dataset.mode; paint(); }; });
    $('#m-cancel', box).onclick = closeModal;
    $('#sl-form', box).onsubmit = (e) => {
      e.preventDefault(); const slug = $('#slug', box).value.trim();
      if (!NAME.test(slug)) return sheetError(box, 'Lowercase letters, digits and dashes only.', '#slug');
      if (isApp(slug)) return sheetError(box, `An application named ${slug} already exists. Give this one another name.`, '#slug');
      if (mode === 'new' && isFile(slug)) return sheetError(box, `A CV named ${slug}.tex already exists. Pick another name, or use that CV.`, '#slug');
      const cv = mode === 'reuse' ? $('#sl-cv', box).value : null;
      closeModal(); onOk(slug, cv);
    };
    paint(); $('#slug', box).select();
  });
}

// ───────────────────────────── frame ─────────────────────────────
function route() { return (location.hash || '#overview').slice(1).split('?')[0].split('/'); }   // #applications?view=board is the tab plus a query
const tabOf = () => { const t = route()[0]; return TABS.some(([id]) => id === t) ? t : 'overview'; };
const tabName = (name) => TABS.find(([id]) => id === name)[1];

function render() {
  const [, arg] = route(); const name = tabOf();
  const view = $('#view');
  if (name !== lastTab) moreOpen = false;
  if (!S) {   // the state is still on its way: a page's own loading state, or the global skeleton when it has none
    const loading = window.DeskStates[name]?.loading; if (!loading) return;
    paintNav(name);
    view.setAttribute('aria-busy', 'true'); view.setAttribute('role', 'status'); view.setAttribute('aria-label', `Loading ${tabName(name).toLowerCase()}`);
    view.innerHTML = loading(arg); enterTab(name, view);
    return;
  }
  view.removeAttribute('aria-busy'); view.removeAttribute('role'); view.removeAttribute('aria-label');
  paintNav(name); paintScan(); paintAbout();
  const fn = { overview: viewOverview, jobs: viewJobs, companies: viewCompanies, sources: viewSources, applications: viewApplications, stats: () => window.DeskStats.view(), cvs: viewCvs, profile: viewProfile, learning: viewLearning, skills: viewSkills, autopilot: () => window.DeskAutopilot.view() }[name];
  keepFocus(view, () => { view.innerHTML = fn(arg); if (name === 'cvs') fillCv(); if (name === 'profile') fillPf(); });
  if (name === 'autopilot') window.DeskAutopilot.enter();
  if (name === 'cvs') loadCv();
  if (name === 'profile') loadPf();
  if ((name === 'applications' || name === 'learning') && !H) loadHearings();
  enterTab(name, view);
  renderInspector();
  paintAppDrawer(name === 'applications' ? arg : null);
}
function enterTab(name, view) {
  if (name === lastTab) return;
  lastTab = name; window.scrollTo(0, 0); view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter');
}
// The first load failed: the page's own error state, else the generic card with a retry.
function loadFailed(e) {
  const view = $('#view'); const name = tabOf(); const error = window.DeskStates[name]?.error;
  paintNav(name);
  view.removeAttribute('aria-busy'); view.removeAttribute('role'); view.removeAttribute('aria-label');
  view.innerHTML = error ? error(e.message) : `<div class="card"><div class="empty">The desk could not load: ${esc(e.message)} <button class="btn small" data-act="retry">Try again</button></div></div>`;
}
function paintNav(tab) {
  const counts = !S ? {} : {
    jobs: [S.jobs.filter((j) => isFresh(j) && VIEWS.queue(j)).length, LAST_VISIT ? 'new since your last visit' : 'new in the last scan'],
    applications: [S.applications.filter(isOpen).length, 'open applications'],
    learning: [lessonsToWrite().length, 'lessons still to write'],
    sources: [S.sources.entries.filter((x) => srcHealth(x) === 'bad').length, 'sources failing'],
    autopilot: window.DeskAutopilot?.nav() ?? undefined,
  };
  const link = ([id, label, icon, short]) => `<a href="#${id}"${id === tab ? ' class="active" aria-current="page"' : ''}>${I(icon)}<span${short ? ` data-short="${short}"` : ''}>${label}</span>${id === 'autopilot' && window.DeskAutopilot?.live() ? '<span class="nav-live" title="Autopilot is LIVE: it submits real applications">LIVE</span>' : ''}${counts[id]?.[0] ? `<span class="nav-count num" title="${counts[id][0]} ${counts[id][1]}">${counts[id][0]}</span>` : ''}</a>`;
  const primary = TABS.filter(([id]) => !MORE_TABS.includes(id)); const more = TABS.filter(([id]) => MORE_TABS.includes(id));
  const inMore = MORE_TABS.includes(tab); const moreDot = more.some(([id]) => counts[id]?.[0] || (id === 'autopilot' && window.DeskAutopilot?.live()));
  const html = primary.map(link).join('') + `<div class="more${moreOpen ? ' open' : ''}"><button type="button" class="more-btn${inMore ? ' active' : ''}" data-act="more" aria-haspopup="true" aria-expanded="${moreOpen}">${I('layers')}<span data-short="More">More</span>${moreDot ? '<i class="more-dot" title="Something waits under More"></i>' : ''}${inMore ? `<span class="more-here">${esc(TABS.find(([id]) => id === tab)[1])}</span>` : ''}</button>${moreOpen ? `<div class="more-menu" role="menu" aria-label="More sections">${more.map(link).join('')}</div>` : ''}</div>`;
  if (html !== paintNav.last) { paintNav.last = html; $('#tabs').innerHTML = html; }
}
function paintScan() {
  if (!S) return;
  const sm = S.scan.summary; const working = busy || !!(S.running && !S.running.done);
  $('#scan-info').innerHTML = S.scan.scannedAt ? `<b>Last scan ${ago(S.scan.scannedAt)}</b><span>${S.scan.total} postings${sm ? `, ${sm.newToday} new` : ''}</span>` : '<b>No scan yet</b><span>Scan the boards to fill the desk</span>';
  $$('[data-scan]').forEach((b) => { b.disabled = working; b.innerHTML = working ? '<span class="spin"></span>Working' : 'Scan now'; });
}
function paintAbout() {
  paintThemeBtn();
  const t = document.documentElement.dataset.theme || 'auto';
  const html = `<div class="seg" role="group" aria-label="Appearance">${['auto', 'light', 'dark'].map((x) => `<button class="${t === x ? 'active' : ''}" data-act="theme" data-theme="${x}" aria-pressed="${t === x}">${I(x === "auto" ? "monitor" : x === "light" ? "sun" : "moon")}${x === "auto" ? "System" : cap(x)}</button>`).join('')}</div>
    ${S?.version?.short ? `<span>${S.mode === 'cloud' ? 'Cloud desk' : 'Local desk'}, commit <code>${esc(S.version.short)}</code>, started ${ago(S.version.startedAt)}</span>` : ''}`;
  $$('[data-about]').forEach((el) => keepFocus(el, () => { el.innerHTML = html; }));
}

// ───────────────────────────── hearings ─────────────────────────────
// Read from the game (desk GET /api/hearings) when Applications or Learning opens, and after a run. Display only:
// the promote action has promote.mjs ask the game again.
let H = null; let hearingsP = null;
function loadHearings() {
  return hearingsP ||= api('/api/hearings').then((r) => { H = { ...r, tiers: new Map((r.tiers || []).map((t) => [t.id, t])) }; })
    .catch((e) => { H = { ok: false, error: e.message, tiers: new Map() }; })
    .finally(() => { hearingsP = null; if (['applications', 'learning'].includes(route()[0])) render(); });
}
const hearingCount = (a) => {
  const taught = a.committedSkills.filter((s) => s.hasPack && s.state !== 'have'); if (!taught.length || !H?.ok) return '';
  const won = taught.filter(beatenHearing).length;
  return `<div class="sub">Hearings beaten: <b class="num">${won}</b> of ${taught.length}${a.committedSkills.some((s) => !s.hasPack) ? `, and ${plural(a.committedSkills.filter((s) => !s.hasPack).length, 'skill')} with no pack` : ''}</div>`;
};
const hearingNote = () => (!H ? '<p class="card-note">Asking the game which hearings are beaten…</p>'
  : H.ok ? `<p class="card-note">Hearings as the game last synced them${H.progressUpdatedAt ? `, ${esc(ago(new Date(H.progressUpdatedAt).toISOString()))}` : ''}. Progress kept only in a browser that skipped the passphrase does not count.</p>`
    : `<p class="card-note warn">Could not ask the game which hearings are beaten: ${esc(H.error)}</p>`);

function askPromote(id) {
  const s = S.skills.find((x) => x.id === id); if (!s) return;
  const blocks = S.profileFiles.map((f) => (typeof f === 'string' ? f : f.path)).filter((p) => /^cv\/content\/.+\.tex$/.test(p || '') && !/skills\.tex$/.test(p)).map((p) => p.slice(3));
  modal(`<form id="pr-form"><h2>Promote ${esc(nm(s.name))} to have</h2>
    <p class="sheet-note">The game says the ${esc(s.tier || id)} hearing is beaten. promote.mjs checks that again with the game, then needs evidence you can defend in the interview: a link (repo, demo, write-up) or a CV block that shows the skill. On success, ${esc(nm(s.name))} goes on the shared Skills block of every CV.</p>
    ${s.evidence?.length ? `<p class="sheet-note">Already on record: ${esc(s.evidence.join(', '))}</p>` : ''}
    <div class="field"><label for="pr-ev">Evidence, one per line</label><textarea id="pr-ev" rows="3" required placeholder="https://github.com/…&#10;content/projects/….tex"></textarea></div>
    ${blocks.length ? `<p class="sheet-note">Blocks: ${blocks.map((b) => `<code>${esc(b)}</code>`).join(' ')}</p>` : ''}
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Promote</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#pr-form', box).onsubmit = (e) => {
      e.preventDefault();
      const evidence = $('#pr-ev', box).value.split('\n').map((x) => x.trim()).filter(Boolean);
      const bad = evidence.find((x) => !/^https?:\/\/\S+$/i.test(x) && !/^[a-z0-9][a-z0-9_./-]*\.tex$/i.test(x));
      if (!evidence.length || bad) return sheetError(box, bad ? `Not a link or a block path: ${bad}` : 'Type at least one piece of evidence.', '#pr-ev');
      closeModal(); act({ type: 'promote', id, evidence });
    };
    $('#pr-ev', box).focus();
  });
}

// Which CV an application goes out with. Several applications can share one file.
function askAppCv(slug) {
  const a = S.applications.find((x) => x.slug === slug); if (!a) return;
  const cur = a.cvSource === 'tailored' ? a.cvSlug : '';   // '' is the master CV
  modal(`<form id="ac-form"><h2>The CV for ${esc(a.company)}</h2>
    <p class="sheet-note">${esc(a.title)}. Pick the file this application goes out with; several applications can share one.</p>
    <div class="field"><label for="ac-cv">CV</label><select id="ac-cv">${S.files.map((f) => `<option value="${esc(f.slug)}"${f.slug === cur ? ' selected' : ''}>${esc(cvLabel(f, a.slug))}</option>`).join('')}<option value=""${cur ? '' : ' selected'}>Master CV</option></select></div>
    <p class="sheet-note">Of the skills this posting names that you lack, only the ones the chosen CV lists count as commitments. For a CV written for this posting, open the posting in Jobs.</p>
    <div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#ac-form', box).onsubmit = (e) => { e.preventDefault(); const cv = $('#ac-cv', box).value; closeModal(); if (cv !== cur) act({ type: 'app-cv', slug, cv: cv || null }); };
    $('#ac-cv', box).focus();
  });
}

function askDeleteApp(slug) {
  const a = S.applications.find((x) => x.slug === slug); if (!a) return;
  const file = a.cvSource === 'tailored' ? S.files.find((f) => f.slug === a.cvSlug) : null;   // a tailored CV; the master CV is never deleted with an application
  const alone = !!file && file.usedBy.every((u) => u.slug === a.slug);   // its CV can go with it only when nothing else uses that file
  modal(`<form id="ad-form"><h2>Delete the ${esc(a.company)} application?</h2>
    <p class="sheet-note">${esc(a.title)}. It leaves this list and brian-brennt's countdown.${a.committedSkills.length ? ' The skills it committed stay as they are in Learning.' : ''}${a.pdf ? ' The CV you sent stays in cv/sent.' : ''}${file && !alone ? ` ${esc(file.slug)}.tex stays: another application uses it.` : ''}</p>
    ${alone ? `<label class="check"><input type="checkbox" id="ad-cv">Also delete its CV, ${esc(file.slug)}.tex</label>` : ''}
    <div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary danger" type="submit">Delete</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#ad-form', box).onsubmit = async (e) => {
      e.preventDefault(); const withCv = !!$('#ad-cv', box)?.checked; closeModal();
      const r = await act({ type: 'app-delete', slug, withCv });
      if (r?.state) {
        if (withCv) docs.delete(file.slug); toast(`Deleted the ${a.company} application`);
        if (route()[1] === slug) history.replaceState(null, '', `#applications${apQuery(AP())}`);   // the drawer's own address goes with it
      }
    };
    $('#m-cancel', box).focus();   // Enter must not be the destructive answer
  });
}

// ───────────────────────────── events ─────────────────────────────
const ACTS = {
  scan: () => act({ type: 'scan', since: 3 }),
  more: () => { moreOpen = !moreOpen; render(); },
  go: (d) => { if (d.scope) filters = { ...filters, q: '', source: '', minCov: 0, scope: d.scope, elig: d.elig || '' }; if (location.hash === d.go) render(); else location.hash = d.go; },
  learn: (d) => act({ type: 'learn', id: d.id }),
  register: (d) => act({ type: 'register', id: d.id }),
  promote: (d) => askPromote(d.id),
  'add-posting': (d) => askPosting({ company: d.company }),
  retry: () => { S = null; if (!window.DeskStates[tabOf()]?.loading) $('#view').innerHTML = '<p class="sub">Loading…</p>'; boot(); },   // boot() paints the page's loading state first
  theme: (d) => setTheme(d.theme),
  "theme-cycle": () => { const t = document.documentElement.dataset.theme || "auto"; setTheme(t === "auto" ? "light" : t === "light" ? "dark" : "auto"); },
  copy: (d) => copy(d.copy),
  'run-toggle': () => { const l = $('#runlog'); l.hidden = !l.hidden; $('#run-toggle').textContent = l.hidden ? 'Show log' : 'Hide log'; if (!l.hidden) l.scrollTop = 1e9; },
  'run-close': () => { $('#runbar').hidden = true; },
};
document.addEventListener('click', (e) => {
  if (moreOpen && !e.target.closest('.more')) { moreOpen = false; paintNav(route()[0]); }
  const t = e.target.closest('[data-act]');
  if (t) { if (!t.disabled) ACTS[t.dataset.act]?.(t.dataset); return; }
  if (e.target === $('#modal')) { if (modalFree && downOnBackdrop) closeModal(); return; }   // a text selection dragged out of the sheet is not a dismissal
  if (e.target.closest('a, button, input, select, textarea, label')) return;
  const card = e.target.closest('[data-open]'); if (card) return openApp(card.dataset.open);   // an application's card or row
  const row = e.target.closest('.job'); if (row) return select(sel === row.dataset.row ? null : row.dataset.row);
  const co = e.target.closest('.co-row'); if (co) location.hash = `#companies/${co.dataset.co}`;
  const src = e.target.closest('.src-row'); if (src) location.hash = srcUrl(src.dataset.src);
});
let downOnBackdrop = false;
document.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === $('#modal'); });
// A date field reports a change at every keystroke that leaves it valid (year 0002 on the way to 2026), so an
// interview date is sent once the field has been quiet for a moment or is left, and only when the year is sane.
function commitFollowUp(t) {
  const v = t.value; if (v === t.defaultValue) return;
  if (v && !(v >= '2000-01-01' && v <= '2100-12-31')) { t.value = t.defaultValue; return; }
  t.defaultValue = v; act({ type: 'followUp', slug: t.dataset.followup, followUp: v || null });
}
function commitDate(t) {
  clearTimeout(dateTimer);
  const v = t.value; if (v === t.defaultValue) return;
  if (v && !(v >= '2000-01-01' && v <= '2100-12-31')) { if (document.activeElement !== t) t.value = t.defaultValue; return; }
  t.defaultValue = v; act({ type: 'track', slug: t.dataset.interview, interview: v || null });
}
// A company field is saved when it is left, judged against what is stored: a redraw while it had the keyboard
// puts the typed text into a new element, and that one never reports a change.
function commitCompany(t) {
  const { key, coField } = t.dataset;
  if (t.value.trim() !== (S.companies[key]?.[coField] || '').trim()) saveCompany(key, { [coField]: t.value });
}
document.addEventListener('focusout', (e) => { if (e.target.dataset?.interview) commitDate(e.target); else if (e.target.dataset?.coField) commitCompany(e.target); else if (e.target.dataset?.apNote !== undefined) saveNote(e.target.dataset.apNote, e.target.value); });
document.addEventListener('change', (e) => {
  const t = e.target; const d = t.dataset;
  if (d.srcToggle !== undefined) act({ type: 'source-toggle', name: d.srcToggle, enabled: t.checked, base: S.sources.hash });
  else if (d.sf) srcInput(t);
  else if (d.status) moveApp(d.status, t.value);
  else if (d.apNote !== undefined) saveNote(d.apNote, t.value);
  else if (d.ap !== undefined) {
    if (/^(from|to)$/.test(d.ap) && t.value && !(t.value >= '2000-01-01' && t.value <= '2100-12-31')) return;   // a year on its way to 2026 is not a filter
    apSet({ [d.ap]: t.value });
  }
  else if (d.interview) { clearTimeout(dateTimer); dateTimer = setTimeout(() => commitDate(t), 900); }
  else if (d.followup !== undefined) commitFollowUp(t);
  else if (d.note) act({ type: 'shortlist', key: d.note, note: t.value });
  else if (t.id === 'master-file') uploadMaster(t);
  else if (t.id === 'co-sort') { coFilters.sort = t.value; render(); }
  else if (t.id === 'f-source') { filters.source = t.value; render(); }
  else if (t.id === 'f-cov') { filters.minCov = Number(t.value) || 0; render(); }
  else if (t.id === 'f-sort') { filters.sort = t.value; render(); }
  else if (t.id === 'f-elig') { filters.elig = t.value; render(); }
});
document.addEventListener('search', (e) => {
  if (e.target.id === 'f-q' && filters.q !== e.target.value) { filters.q = e.target.value; render(); }
  else if (e.target.id === 'co-q' && coFilters.q !== e.target.value) { coFilters.q = e.target.value; render(); }
  else if (e.target.id === 'src-q' && srcFilters.q !== e.target.value) { srcFilters.q = e.target.value; render(); }
}, true);
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'ap-q') apSet({ q: t.value });   // the search redraws in place; keepFocus keeps the caret
  else if (t.closest?.('[data-ct-row]')) { const ctl = t.closest('[data-ct-row]').parentElement; const slug = ctl.id.slice('ct-list-'.length); apDraft.set(slug, readContacts(slug)); }   // a redraw keeps what was typed
  else if (/^sal-/.test(t.id)) { const slug = t.id.replace(/^sal-(min|max|cur|text)-/, ''); apSalDraft.set(slug, readSalary(slug)); }
  else if (t.id === 'f-q') { filters.q = t.value; render(); }
  else if (t.id === 'co-q') { coFilters.q = t.value; render(); }
  else if (t.id === 'skill-q') { skillQ = t.value; render(); }
  else if (t.id === 'src-q') { srcFilters.q = t.value; render(); }
  else if (t.dataset.sf && t.type !== 'checkbox' && t.tagName !== 'SELECT') srcInput(t);
  else if (t.id === 'cv-tex') { const d = docs.get(cvSel); if (d) { d.draft = t.value; cvMark(); } }
  else if (t.id === 'pf-text') { const d = docs.get(`p:${pfSel}`); if (d) { d.draft = t.value; pfMark(); } }
});
document.addEventListener('keydown', (e) => {
  const tab = route()[0]; const mod = e.metaKey || e.ctrlKey; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === 'Escape') {
    if (!$('#modal').hidden) { if (modalFree) closeModal(); }
    else if (e.target.id === 'ap-q' && e.target.value) { e.preventDefault(); e.target.value = ''; apSet({ q: '' }); }   // keepFocus would put the old text back
    else if (/^(f-q|co-q|skill-q|src-q)$/.test(e.target.id) && e.target.value) { e.preventDefault(); if (e.target.id === 'f-q') filters.q = ''; else if (e.target.id === 'co-q') coFilters.q = ''; else if (e.target.id === 'src-q') srcFilters.q = ''; else skillQ = ''; e.target.value = ''; render(); }   // first Esc clears, the next leaves the field
    else if (typing) e.target.blur();
    else if (drawerFor) closeApp();
    else if (apPop) { apPop = false; render(); }
    else if (inspJob()) select(null);
    return;
  }
  if (e.key === 'Enter' && e.target.dataset?.interview) { commitDate(e.target); return; }
  if (e.key === 'Enter' && e.target.dataset?.apLog !== undefined) { e.preventDefault(); addLog(e.target.dataset.apLog); return; }
  if (e.key === 'Enter' && e.target.dataset?.open !== undefined) { e.preventDefault(); openApp(e.target.dataset.open); return; }
  if (e.key === 'Enter' && e.target.dataset?.coField && e.target.tagName === 'INPUT') { e.target.blur(); return; }
  if (tab === 'cvs' && mod && e.key.toLowerCase() === 's') { e.preventDefault(); ACTS['cv-save'](); return; }
  if (tab === 'cvs' && mod && e.key === 'Enter') { e.preventDefault(); cvBuild(); return; }
  if (tab === 'profile' && mod && e.key.toLowerCase() === 's') { e.preventDefault(); pfSave(); return; }
  if (mod || e.altKey || typing || !$('#modal').hidden || !['jobs', 'companies', 'sources'].includes(tab)) return;   // the pages that list postings
  const open = inspJob(); const q = $('#f-q') || $('#co-q') || $('#src-q');
  if (e.key === 'Enter' && e.target.dataset?.co) location.hash = `#companies/${e.target.dataset.co}`;
  else if (e.key === 'Enter' && e.target.dataset?.src) location.hash = srcUrl(e.target.dataset.src);
  else if (e.key === 'Enter' && e.target.classList.contains('job')) select(e.target.dataset.row, false, true);
  else if (e.key === '/' && q) { e.preventDefault(); if (open && getComputedStyle($('#scrim')).display !== 'none') select(null); q.focus(); }   // a posting over a scrim is closed first: the list behind it is about to change
  else if (e.key === '?') { e.preventDefault(); keyHelp(); }
  else if (e.key.toLowerCase() === 'u' && tab === 'jobs') undoLast();
  else if (!visible.length) return;
  else if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); step(1); }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
  else if (e.key === 'w' && open) toggleWant(sel);
  else if (tab === 'jobs' && sel && visible.includes(sel)) {
    if (e.key === 's') triageRecord(sel, 'saved');
    else if (e.key === 'a') triageRecord(sel, 'applied');
    else if (e.key === 'H') hideCompany(sel);
    else if (e.key === 'h' || e.key === 'x') setHidden(sel, true);
  }
});
window.addEventListener('hashchange', render);
window.addEventListener('beforeunload', (e) => { if ([...docs.keys()].some(cvDirty) || [...srcDrafts.keys()].some((k) => k !== 'add' && srcDirty(k, S.sources.entries.find((x) => `e:${x.name}` === k)))) e.preventDefault(); });
$('#run-close').innerHTML = I('x');
const boot = () => { render(); return load().then(() => { if (S.running && !S.running.done) watchRun(); }).catch(loadFailed); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
