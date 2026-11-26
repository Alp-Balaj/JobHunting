/* Job desk — plain JS, one state object, hash routes. Posting text is untrusted: everything is escaped.
   Views are strings; one click, one change and one input listener on the document do the work, so a view
   can be redrawn whenever the state changes. What the user is typing survives a redraw (keepFocus, docs). */
(() => {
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
  rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1.5"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
};
const I = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const CHEV = '<svg class="chev" viewBox="0 0 13 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0.5 0 12.5 50 0.5 100" vector-effect="non-scaling-stroke"/></svg>';
// Tracker first: the primary tabs are the job hunt itself; CVs, Profile, Learning and Skills sit behind "More". Every id stays routable.
const TABS = [['overview', 'Overview', 'grid', 'Home'], ['jobs', 'Jobs', 'briefcase'], ['applications', 'Applications', 'send', 'Applied'], ['stats', 'Stats', 'chart'], ['companies', 'Companies', 'building', 'Firms'], ['sources', 'Sources', 'rss', 'Feeds'], ['cvs', 'CVs', 'file'], ['profile', 'Profile', 'user'], ['learning', 'Learning', 'cap', 'Learn'], ['skills', 'Skills', 'layers']];
const MORE_TABS = ['cvs', 'profile', 'learning', 'skills'];
let moreOpen = false;

// The last visit is read once per page load, so the diff stays put while the page is open; it is written when the page is left.
const VISIT_KEY = 'desk-last-visit';
const LAST_VISIT = (() => { try { const v = localStorage.getItem(VISIT_KEY); return v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null; } catch { return null; } })();
const stampVisit = () => { try { localStorage.setItem(VISIT_KEY, new Date().toISOString()); } catch { /* private window */ } };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stampVisit(); });
addEventListener('pagehide', stampVisit);

let S = null;                 // server state
let sel = null;               // the posting open in the inspector (job key)
let visible = [];             // job keys in the order the list shows them
let filters = { q: '', scope: 'all', source: '', minCov: 0, showHidden: false, showBlocked: false, elig: '', sort: 'fit' };
const jobBusy = new Set();    // job keys with an application request in flight: their buttons are off until it answers
let coFilters = { q: '', scope: 'all', sort: 'jobs' };
let skillQ = '';
let cvSel = null; let cvPane = 'editor';
let pfSel = null; let pfPane = 'editor';   // the Profile tab: the open file (repo-relative path) and, on a narrow screen, the pane
const docs = new Map();       // CV slug, or 'p:<path>' for a profile file → { text: as saved, draft: as typed, hash, mtime: the file's when it was read, saved }
const pfNotes = new Map();    // profile path → warnings from its last save
const jds = new Map();        // job key → { at: fetchedAt, text }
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
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  try { if (t === 'auto') localStorage.removeItem('desk-theme'); else localStorage.setItem('desk-theme', t); } catch { /* private window */ }
  $$('meta[name=theme-color]').forEach((m) => { m.content = t === 'auto' ? (m.media.includes('dark') ? '#121110' : '#f4f2ee') : t === 'dark' ? '#121110' : '#f4f2ee'; });
  paintAbout();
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

function render() {
  if (!S) return;
  const [tab, arg] = route();
  const name = TABS.some(([id]) => id === tab) ? tab : 'overview';
  const view = $('#view'); view.removeAttribute('aria-busy');
  if (name !== lastTab) moreOpen = false;
  paintNav(name); paintScan(); paintAbout();
  const fn = { overview: viewOverview, jobs: viewJobs, companies: viewCompanies, sources: viewSources, applications: viewApplications, stats: () => window.DeskStats.view(), cvs: viewCvs, profile: viewProfile, learning: viewLearning, skills: viewSkills }[name];
  keepFocus(view, () => { view.innerHTML = fn(arg); if (name === 'cvs') fillCv(); if (name === 'profile') fillPf(); });
  if (name === 'cvs') loadCv();
  if (name === 'profile') loadPf();
  if ((name === 'applications' || name === 'learning') && !H) loadHearings();
  if (name !== lastTab) { lastTab = name; window.scrollTo(0, 0); view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); }
  renderInspector();
  paintAppDrawer(name === 'applications' ? arg : null);
}
function paintNav(tab) {
  const counts = {
    jobs: [S.jobs.filter((j) => isFresh(j) && VIEWS.queue(j)).length, LAST_VISIT ? 'new since your last visit' : 'new in the last scan'],
    applications: [S.applications.filter(isOpen).length, 'open applications'],
    learning: [lessonsToWrite().length, 'lessons still to write'],
    sources: [S.sources.entries.filter((x) => srcHealth(x) === 'bad').length, 'sources failing'],
  };
  const link = ([id, label, icon, short]) => `<a href="#${id}"${id === tab ? ' class="active" aria-current="page"' : ''}>${I(icon)}<span${short ? ` data-short="${short}"` : ''}>${label}</span>${counts[id]?.[0] ? `<span class="nav-count num" title="${counts[id][0]} ${counts[id][1]}">${counts[id][0]}</span>` : ''}</a>`;
  const primary = TABS.filter(([id]) => !MORE_TABS.includes(id)); const more = TABS.filter(([id]) => MORE_TABS.includes(id));
  const inMore = MORE_TABS.includes(tab); const moreDot = more.some(([id]) => counts[id]?.[0]);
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
  const t = document.documentElement.dataset.theme || 'auto';
  const html = `<div class="seg" role="group" aria-label="Appearance">${['auto', 'light', 'dark'].map((x) => `<button class="${t === x ? 'active' : ''}" data-act="theme" data-theme="${x}" aria-pressed="${t === x}">${cap(x)}</button>`).join('')}</div>
    ${S?.version?.short ? `<span>${S.mode === 'cloud' ? 'Cloud desk' : 'Local desk'}, commit <code>${esc(S.version.short)}</code>, started ${ago(S.version.startedAt)}</span>` : ''}`;
  $$('[data-about]').forEach((el) => keepFocus(el, () => { el.innerHTML = html; }));
}

// ───────────────────────────── overview ─────────────────────────────
// What is waiting on Alp, most pressing first. One row per kind of thing, each with the place to deal with it.
function nextUp() {
  const out = []; const jobs = S.jobs.filter((j) => !j.hidden); const apps = S.applications; const open = apps.filter(isOpen);
  // Tracker actions only: what is due, what is coming, what is new, what is waiting on someone else.
  const due = open.filter((x) => x.health?.followUpDue);
  if (due.length) out.push({ icon: 'send', tone: 'learn', title: plural(due.length, 'follow-up due', 'follow-ups due'), sub: due.map((a) => `${a.company}${isDay(a.followUp) ? `, ${shortDate(a.followUp)}` : ''}`).join(', '), go: '#applications', cta: 'Open' });
  const week = open.filter((x) => isDay(x.interview) && daysTo(x.interview) >= 0 && daysTo(x.interview) <= 7).sort((x, y) => (x.interview < y.interview ? -1 : 1));
  if (week.length) out.push({ icon: 'calendar', tone: 'have', title: week.length === 1 ? `Interview with ${week[0].company} ${until(week[0].interview)}` : `${week.length} interviews this week`, sub: week.length === 1 ? shortDate(week[0].interview) : week.map((a) => `${a.company}, ${shortDate(a.interview)}`).join(' · '), go: '#applications', cta: 'Open' });
  // New since the last visit; on a first run there is no last visit, so the last scan's new postings stand in.
  const lastDay = LAST_VISIT ? new Date(LAST_VISIT.getTime() - LAST_VISIT.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : '';
  const sinceVisit = (j) => { if (!LAST_VISIT) return !!j.isNew; const f = String(j.firstSeen || ''); if (!f) return !!j.isNew; if (f.length > 10) return new Date(f) > LAST_VISIT; return f.slice(0, 10) > lastDay || (f.slice(0, 10) === lastDay && !!j.isNew); };
  const workNew = jobs.filter((j) => sinceVisit(j) && !j.application && workable(j));
  if (workNew.length) out.push({ icon: 'inbox', tone: 'have', title: `${plural(workNew.length, 'new eligible job', 'new eligible jobs')} ${LAST_VISIT ? 'since your last visit' : 'in the last scan'}`, sub: workNew.slice(0, 4).map((j) => j.company).join(', ') + (workNew.length > 4 ? ` and ${workNew.length - 4} more` : ''), go: '#jobs', scope: 'new', elig: 'workable', cta: 'Review' });
  const waiting = open.filter((x) => ['sent', 'applied'].includes(x.status) && !x.health?.followUpDue);
  if (waiting.length) out.push({ icon: 'send', tone: 'tint', title: plural(waiting.length, 'application awaiting a reply', 'applications awaiting a reply'), sub: waiting.map((a) => a.company).join(', '), go: '#applications', cta: 'Open' });
  const stale = open.filter((x) => x.health?.stale);
  if (stale.length) out.push({ icon: 'alert', tone: 'learn', title: plural(stale.length, 'stale application', 'stale applications'), sub: stale.map((a) => a.company).join(', '), go: '#applications', cta: 'Open' });
  if (!S.scan.scannedAt) out.push({ icon: 'refresh', tone: 'tint', title: 'No scan yet', sub: 'Scan the boards to fill the desk', act: 'scan', cta: 'Scan now' });
  else if (Date.now() - new Date(S.scan.scannedAt).getTime() > 20 * 3.6e6) out.push({ icon: 'refresh', title: `The last scan was ${ago(S.scan.scannedAt)}`, sub: 'Boards change daily', act: 'scan', cta: 'Scan now' });
  const watched = jobs.filter((j) => j.isNew && !j.application && SCOPES.tracked(j)); const at = [...new Set(watched.map((j) => j.companyKey))];
  if (watched.length) out.push({ icon: 'building', tone: 'tint', title: `${plural(watched.length, 'new posting')} at ${at.length === 1 ? watched[0].company : 'companies you track'}`, sub: at.length === 1 ? watched.map((j) => j.title).join(', ') : [...new Set(watched.map((j) => j.company))].join(', '), go: at.length === 1 ? `#companies/${at[0]}` : '#jobs', scope: at.length === 1 ? '' : 'tracked', cta: 'Open' });
  const wanted = jobs.filter((j) => j.wanted && !j.application);
  if (wanted.length) out.push({ icon: 'star', tone: 'learn', title: wanted.length === 1 ? `Apply to ${wanted[0].company}` : `${wanted.length} wanted postings without an application`, sub: wanted.map((j) => j.company).join(', '), go: '#jobs', scope: 'wanted', cta: 'Open' });
  const drafts = apps.filter((a) => a.status === 'saved');
  if (drafts.length) out.push({ icon: 'pencil', title: drafts.length === 1 ? `Finish and send the ${drafts[0].company} CV` : `${drafts.length} saved CVs not sent yet`, sub: drafts.map((a) => a.company).join(', '), go: drafts.length === 1 ? `#cvs/${drafts[0].slug}` : '#applications', cta: 'Open' });
  const failed = S.scan.stats.filter((s) => s.status !== 'ok');
  if (failed.length) out.push({ icon: 'alert', tone: 'gap', title: `${plural(failed.length, 'source')} failed in the last scan`, sub: failed.map((s) => s.name).join(', ') });
  return out;
}

function viewOverview() {
  const jobs = S.jobs.filter((j) => !j.hidden);
  const withJd = jobs.filter((j) => j.jd?.status === 'ok').length;
  const wanted = jobs.filter((j) => j.wanted).length;
  const apps = S.applications;
  const n = (st) => apps.filter((a) => a.status === st).length;
  const interviews = apps.filter((a) => IN_INTERVIEW.includes(a.status));
  const next = interviews.filter((a) => isDay(a.interview) && daysTo(a.interview) >= 0).sort((a, b) => (a.interview < b.interview ? -1 : 1))[0];
  const committed = apps.filter(isOpen).flatMap((a) => a.committedSkills.map((s) => ({ ...s, app: a })));
  const okSources = S.scan.stats.filter((s) => s.status === 'ok').length;
  const todo = nextUp();
  const top = S.backlog.slice(0, 8); const most = Math.max(1, ...top.map((b) => b.postings));
  const stage = (num, k, d, go, scope) => `<button class="stage${num ? '' : ' zero'}" data-act="go" data-go="${go}"${scope ? ` data-scope="${scope}"` : ''}>${CHEV}<span class="n num">${num}</span><span class="k">${k}</span><span class="d">${d}</span></button>`;
  return `
  <header class="head"><div><h1>Overview</h1><p class="lede">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}. ${S.scan.scannedAt ? `Last scan ${ago(S.scan.scannedAt)} across ${plural(okSources, 'source')}.` : 'No scan yet.'}</p></div></header>
  <div class="pipe" role="group" aria-label="Pipeline, from scanned to interviews">
    ${stage(jobs.length, 'Scanned', S.scan.scannedAt ? 'postings on the desk' : 'run a scan', '#jobs', 'all')}
    ${stage(withJd, 'Described', 'full text fetched', '#jobs', 'all')}
    ${stage(wanted, 'Wanted', 'starred for a CV', '#jobs', wanted ? 'wanted' : 'all')}
    ${stage(n('saved'), 'Saved', 'CV written, not sent', '#applications')}
    ${stage(n('applied'), 'Applied', 'waiting to hear back', '#applications')}
    ${stage(interviews.length, 'Interviews', next ? `next: ${esc(next.company)} ${until(next.interview)}` : n('offer') ? plural(n('offer'), 'offer') : 'none scheduled', '#applications')}
  </div>
  ${agendaCard()}
  <div class="cols">
    <section class="card">
      <div class="card-head"><h2>Next up</h2>${todo.length ? `<span class="aside num">${todo.length}</span>` : ''}</div>
      ${todo.length ? `<ul class="rows">${todo.map((t) => `<li class="todo"><span class="todo-ic ${t.tone || ''}">${I(t.icon)}</span><div class="grow"><div class="todo-title">${esc(t.title)}</div>${t.sub ? `<div class="sub" title="${esc(t.sub)}">${esc(t.sub)}</div>` : ''}</div>${t.cta ? `<button class="btn small" data-act="${t.act || 'go'}"${t.go ? ` data-go="${esc(t.go)}"` : ''}${t.scope ? ` data-scope="${t.scope}"` : ''}${t.elig ? ` data-elig="${t.elig}"` : ''}>${t.cta}</button>` : ''}</li>`).join('')}</ul>`
      : `<div class="clear">${I('check')}All caught up. No follow-ups, interviews or new postings are waiting.</div>`}
    </section>
    <section class="card">
      <div class="card-head"><h2>Before the interview</h2><span class="aside">${plural(committed.length, 'skill')} committed on CVs</span></div>
      ${committed.length ? `<ul class="rows">${committed.map((s) => `<li><span class="chip ${esc(s.state)}">${esc(nm(s.name))}</span><span class="grow clip small muted">${esc(s.app.company)}${s.app.interview ? `, interview ${until(s.app.interview)}` : ''}</span>${lesson(s.id, s.hasPack, true)}</li>`).join('')}</ul>`
      : '<div class="empty">Nothing committed yet. Skills you lack that a tailored CV lists land here.</div>'}
    </section>
  </div>
  <div class="cols">
    <section class="card">
      <div class="card-head"><h2>What the market wants</h2>${S.backlog.length ? `<a class="small" href="#learning">All ${S.backlog.length}</a>` : ''}</div>
      ${top.length ? `<p class="card-note">Counts only jobs you can do from Kosovo: skills you lack, by how many postings name them.</p><ul class="rows bars">${top.map((b) => `<li><span class="clip"><span class="chip ${esc(b.state)}">${esc(nm(b.name))}</span></span><span class="track ${esc(b.state)}"><i style="width:${Math.round((b.postings / most) * 100)}%"></i></span><span class="count num">${b.postings}</span><span class="lesson ok"${b.hasPack ? ' title="A lesson is in brian-brennt"' : ' title="No pack yet"'}>${b.hasPack ? I('check') : ''}</span></li>`).join('')}</ul>` : '<div class="empty">Scan the boards; the gap analysis fills this in.</div>'}
    </section>
    <section class="card">
      <div class="card-head"><h2>Sources</h2><a class="small" href="#sources">Postings kept, last scan · manage</a></div>
      ${S.scan.stats.length ? `<div class="sources">${S.scan.stats.map((s) => { const known = S.sources.entries.some((x) => x.name === s.name); return `<${known ? `a href="${srcUrl(s.name)}"` : 'div'} class="src${s.status === 'ok' ? (s.count ? '' : ' none') : ' bad'}" title="${esc(s.error || '')}"><span class="clip">${esc(s.name)}</span><b class="num">${s.status === 'ok' ? s.count : 'failed'}</b></${known ? 'a' : 'div'}>`; }).join('')}</div>` : '<div class="empty">No scan yet.</div>'}
    </section>
  </div>`;
}

// ───────────────────────────── jobs ─────────────────────────────
// Postings with an application that has gone out (or been answered). Saved ones stay: they are still to do.
function jobRows() {
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);   // every word, anywhere in title, company or place
  const eligOk = (j) => !filters.elig || (filters.elig === 'workable' ? workable(j) : filters.elig === 'eligible' ? j.elig?.level === 'eligible' : j.elig?.level === 'unclear');
  const rows = S.jobs.filter((j) => { const hay = `${j.title} ${j.company} ${j.location}`.toLowerCase(); return VIEWS[triage.view](j) && eligOk(j) && SCOPES[filters.scope](j) && (!filters.source || (j.via || j.source) === filters.source) && (j.coverage ?? 0) >= filters.minCov && words.every((w) => hay.includes(w)); });
  const when = (j) => j.postedAt || j.firstSeen || '';
  if (filters.sort === 'triage') rows.sort((a, b) => (b.coverage ?? -1) - (a.coverage ?? -1) || (when(b) < when(a) ? -1 : when(b) > when(a) ? 1 : 0) || a.idx - b.idx);   // fit to the master CV, then recency
  if (filters.sort === 'fit') rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.coverage ?? -1) - (a.coverage ?? -1));
  if (filters.sort === 'cov') rows.sort((a, b) => (b.coverage ?? -1) - (a.coverage ?? -1) || (b.requirements ?? 0) - (a.requirements ?? 0));
  if (filters.sort === 'new') rows.sort((a, b) => ((b.postedAt || b.firstSeen || '') < (a.postedAt || a.firstSeen || '') ? -1 : 1));
  if (filters.sort === 'idx') rows.sort((a, b) => a.idx - b.idx);
  return rows;
}

const JOB_PAGE = 250; let jobShow = JOB_PAGE; let jobShowSig = '';
function viewJobs() {
  const base = S.jobs.filter(VIEWS[triage.view]);
  const hiddenN = S.jobs.filter((j) => j.hidden).length;
  const blockedN = S.jobs.filter((j) => j.elig?.level === 'blocked' && (filters.showHidden || !j.hidden)).length;
  const inAll = triage.view === 'all'; const freshN = S.jobs.filter((j) => isFresh(j) && VIEWS.queue(j)).length;
  const vseg = (id) => `<button class="${triage.view === id ? 'active' : ''}" data-act="view" data-view="${id}" aria-pressed="${triage.view === id}">${VIEW_LABEL[id]}<span class="n num">${id === 'all' ? S.jobs.length : S.jobs.filter(VIEWS[id]).length}</span></button>`;
  const sources = [...new Set(S.jobs.map((j) => j.via || j.source))].sort((a, b) => a.localeCompare(b));
  const rows = jobRows(); visible = rows.map((j) => j.key);
  // Only the first page of rows is put in the DOM (thousands of rows make every render slow); `visible` still lists them all,
  // so stepping through postings works, and the selected one is always rendered.
  const fsig = JSON.stringify([filters.q, filters.scope, filters.source, filters.minCov, filters.showHidden, filters.showBlocked, filters.elig, filters.sort, triage.view, triage.hideApplied]);
  if (fsig !== jobShowSig) { jobShowSig = fsig; jobShow = JOB_PAGE; }
  const selAt = sel ? visible.indexOf(sel) : -1; if (selAt >= jobShow) jobShow = selAt + 1;
  const shown = Math.min(rows.length, jobShow);
  // Everything left on the desk is blocked from Kosovo: say so, and offer the blocked ones.
  const onlyBlocked = inAll && !rows.length && blockedN > 0 && !filters.showBlocked && !S.jobs.some((j) => (filters.showHidden || !j.hidden) && j.elig?.level !== 'blocked');
  const EMPTY = { queue: S.jobs.length ? `Queue clear. Nothing eligible and unseen is left. <button class="btn small" data-act="view" data-view="all">See all ${S.jobs.length}</button>` : 'No postings on the desk yet. Scan the boards to fill the queue.', saved: 'Nothing saved. Press <kbd>S</kbd> on a posting to keep it for later.', applied: 'No postings you applied to yet. Press <kbd>A</kbd> on one when you send it.', hidden: 'Nothing hidden.', all: '' };
  const narrowed = filters.q || filters.source || filters.minCov || filters.scope !== 'all' || filters.elig;
  const seg = (id, label) => `<button class="${filters.scope === id ? 'active' : ''}" data-act="scope" data-scope="${id}" aria-pressed="${filters.scope === id}">${label}${id === 'all' ? '' : `<span class="n num">${base.filter(SCOPES[id]).length}</span>`}</button>`;
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
  return `
  <header class="head"><div><h1>Jobs</h1><p class="lede">${plural(S.jobs.filter(VIEWS.queue).length, 'posting')} to triage${freshN ? `, ${freshN} new ${LAST_VISIT ? 'since your last visit' : 'in the last scan'}` : ''}. <kbd>J</kbd> <kbd>K</kbd> move, <kbd>S</kbd> save, <kbd>H</kbd> hide, <kbd>A</kbd> applied, <kbd>?</kbd> all keys.</p></div><button class="btn" data-act="add-posting">${I('plus')}Add posting</button></header>
  <div class="toolbar">
    <div class="seg" role="group" aria-label="Queue">${['queue', 'saved', 'applied', 'hidden', 'all'].map(vseg).join('')}</div>
    <label class="search">${I('search')}<input type="search" id="f-q" placeholder="Search title, company, place" value="${esc(filters.q)}" aria-label="Search postings"><kbd>/</kbd></label>
    <div class="seg" role="group" aria-label="Show">${seg('all', 'All')}${seg('new', 'New')}${seg('wanted', 'Wanted')}${base.some(SCOPES.apply) || filters.scope === 'apply' ? seg('apply', 'Can apply') : ''}${base.some(SCOPES.kosovo) || filters.scope === 'kosovo' ? seg('kosovo', 'Kosovo') : ''}${base.some(SCOPES.tracked) || filters.scope === 'tracked' ? seg('tracked', 'Tracked') : ''}${seg('nojd', 'No description')}</div>
    <div class="filters">
    <select id="f-source" aria-label="Source">${opt('', 'All sources', filters.source)}${sources.map((s) => opt(s, s, filters.source)).join('')}</select>
    <select id="f-cov" aria-label="Minimum match">${[[0, 'Any match'], [50, '50% and up'], [75, '75% and up'], [90, '90% and up']].map(([v, l]) => opt(v, l, filters.minCov)).join('')}</select>
    <select id="f-elig" aria-label="Eligibility from Kosovo">${[['', 'Any eligibility'], ['workable', 'Eligible + likely'], ['eligible', 'Eligible only'], ['unclear', 'Unclear']].map(([v, l]) => opt(v, l, filters.elig)).join('')}</select>
    <select id="f-sort" aria-label="Sort">${[['triage', 'Fit, then newest'], ['fit', 'Best fit first'], ['cov', 'Best match first'], ['new', 'Newest first'], ['idx', 'Scan order']].map(([v, l]) => opt(v, l, filters.sort)).join('')}</select>
    ${inAll && S.jobs.some(isApplied) ? `<button class="btn${triage.hideApplied ? ' on' : ''}" data-act="toggle-applied" aria-pressed="${triage.hideApplied}" title="Take the postings you applied to out of this list">Hide applied</button>` : ''}${!inAll ? '' : blockedN ? `<button class="btn${filters.showBlocked ? ' on' : ''}" data-act="toggle-blocked" aria-pressed="${filters.showBlocked}" title="Postings you cannot do from Kosovo, out of the list unless shown">Blocked <span class="num">${blockedN}</span></button>` : ''}${inAll && hiddenN ? `<button class="btn${filters.showHidden ? ' on' : ''}" data-act="toggle-hidden" aria-pressed="${filters.showHidden}" title="Show the postings you hid">${I('eyeoff')}Hidden <span class="num">${hiddenN}</span></button>` : ''}
    </div>
  </div>
  <div class="list">
    <div class="list-head"><span></span><span>Role</span><span class="h-posted">Posted</span><span>Match</span><span class="h-gaps">To learn</span><span></span></div>
    ${rows.slice(0, shown).map((j) => rowJob(j)).join('') || (onlyBlocked ? `<div class="empty" style="padding:28px 20px">Everything on the desk is blocked from Kosovo: ${plural(blockedN, 'posting')} the scan cannot make workable here. <button class="btn small" data-act="toggle-blocked">Show blocked</button></div>` : EMPTY[triage.view] && !narrowed ? `<div class="empty" style="padding:28px 20px">${EMPTY[triage.view]}</div>` : `<div class="empty" style="padding:28px 20px">${filters.scope === 'wanted' && !filters.q && !filters.source && !filters.minCov ? 'Nothing starred yet. Star a posting to keep it here. <button class="btn small" data-act="clear-filters">Show all</button>' : `Nothing matches. ${narrowed ? '<button class="btn small" data-act="clear-filters">Clear filters</button>' : ''}`}</div>`)}
    ${rows.length > shown ? `<div class="empty" style="padding:16px 20px">Showing the first ${shown} of ${rows.length}. <button class="btn small" data-act="more-jobs">Show ${Math.min(JOB_PAGE, rows.length - shown)} more</button></div>` : ''}
  </div>
  <p class="small faint num" style="margin-top:10px">${rows.length} of ${base.length} shown</p>`;
}

// Whether the posting can be applied for from home (jobscan/lib/eligibility.mjs). A 'home' row whose location is plainly Kosovo carries the Kosovo chip instead; 'local' is a Kosovo-and-Albania board row that names no town.
const APPLY = { 'home-remote': 'Remote from Kosovo', 'home-onsite': 'On-site in Kosovo', home: 'local', open: 'open from here', unclear: 'place unclear', relocate: 'needs a move' };
// The eligibility chip replaces the older apply chip; its tooltip is the scan's reason, then the signals it saw.
const eligChip = (j) => { if (!j.elig) return ''; const sig = (j.elig.signals || []).length ? ` (${j.elig.signals.join(', ')})` : ''; return `<span class="chip elig-${esc(j.elig.level)}" title="${esc((j.elig.reason || ELIG_LABEL[j.elig.level] || '') + sig)}">${esc(ELIG_LABEL[j.elig.level] || 'Unclear')}</span>`; };
// The application's state on a posting. Applied carries its date; a tailored one links to where it lives.
const appBadge = (j) => {
  const a = j.application; if (!a) return '';
  if (a.status === 'saved') return '<span class="chip saved" title="Saved for later. Not applied yet">Saved</span>';
  if (a.status === 'applied') {
    const t = `Applied${isDay(a.sent) ? ` on ${shortDate(a.sent)}` : ''}`;
    return a.origin ? `<span class="chip applied" title="${esc(t)}">${esc(t)}</span>` : `<a class="chip applied" href="#applications" title="Recorded on the Applications tab">${esc(t)}</a>`;
  }
  return statusPill(a.status);
};
const badges = (j) => `${isFresh(j) ? `<span class="chip new" title="${LAST_VISIT ? 'First seen since your last visit' : 'First seen in the last scan'}">new</span>` : ''}${j.kosovo ? '<span class="chip kosovo" title="This job is in Kosovo">Kosovo</span>' : ''}${j.apply === 'home-onsite' ? '<span class="chip apply-relocate" title="In Kosovo but not remote: not a fit, Alp works remotely">On-site in Kosovo</span>' : ''}${j.elig ? eligChip(j) : (APPLY[j.apply] && !(j.apply === 'home' && j.kosovo) ? `<span class="chip apply-${j.apply}" title="${esc(j.applyWhy)}">${APPLY[j.apply]}</span>` : '')}${(j.applyFlags || []).includes('contractor') ? '<span class="chip apply-open" title="The posting names a contract, freelance or employer-of-record arrangement">contract</span>' : ''}${j.source === 'manual' ? '<span class="chip" title="Added by hand, not found by the scan">added</span>' : ''}${j.gone ? `<span class="chip gone" title="No longer listed by its board${typeof j.gone === 'string' ? `; last seen ${esc(j.gone)}` : ''}">gone</span>` : ''}${appBadge(j)}`;
const short = (s, n = 64) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// Beside the title: what the posting says about pay, hours and remote terms, only when the scan or the description does.
function jobFacts(j) {
  const f = [];
  if (j.apply === 'home-remote') f.push(['Remote from Kosovo', 'Remote terms the scan read from the posting']);
  if (j.salary) f.push([j.salary, 'Salary, as the posting states it']);
  if (j.tz) f.push([j.tz, 'Time zone the posting names']);
  return f.length ? `<div class="job-facts">${f.map(([t, tip]) => `<span title="${esc(tip)}">${esc(t)}</span>`).join('')}</div>` : '';
}
// Why it matched: the posting's skills that are on the master CV (have), and the ones that are not (missing).
function jobWhy(j) {
  const have = (j.skills?.have || []).map((s) => nm(s.name)); const miss = [...(j.skills?.['not-yet'] || []), ...(j.skills?.learning || [])].map((s) => nm(s.name));
  if (!have.length && !miss.length) return '';
  const part = (arr, n) => `${esc(arr.slice(0, n).join(', '))}${arr.length > n ? ` +${arr.length - n}` : ''}`;
  return `<div class="job-why" title="Stack overlap with the skills on your master CV">${have.length ? `<span class="why-have">${part(have, 5)}</span>` : '<span class="why-none">No skill from your CV</span>'}${miss.length ? `<span class="why-miss">missing: ${part(miss, 3)}</span>` : ''}</div>`;
}
function rowJob(j, inCompany) {   // inCompany: on a company's own page, where its name need not repeat on every row
  const gaps = [...(j.skills?.['not-yet'] || []).map((s) => chip(s, 'not-yet')), ...(j.skills?.learning || []).map((s) => chip(s, 'learning'))];
  return `<div class="job${isFresh(j) ? ' fresh' : ''}${sel === j.key ? ' sel' : ''}${j.hidden ? ' dim' : ''}${j.gone ? ' gone' : ''}" data-row="${j.key}" tabindex="0">
    <button class="star${j.wanted ? ' on' : ''}" data-act="want" data-key="${j.key}" aria-pressed="${j.wanted}" aria-label="Want this" title="${j.wanted ? 'Wanted' : 'Want this'}">${I('star')}</button>
    <div class="job-main"><div class="job-title">${breakable(j.title)} ${badges(j)}</div>
      <div class="job-sub">${inCompany ? '' : j.companyKey ? `<a href="#companies/${esc(j.companyKey)}" title="Everything about ${esc(j.company)}">${esc(j.company)}</a>` : `<span>${esc(j.company)}</span>`}${j.location ? `<span class="loc">${esc(j.location)}</span>` : ''}${j.elig?.reason ? `<span class="elig-why" title="${esc(j.elig.reason)}">${esc(short(j.elig.reason))}</span>` : ''}${j.postedAt ? `<span class="when">${posted(j.postedAt)}</span>` : ''}<span class="idx num">#${j.idx}</span></div>${jobFacts(j)}${jobWhy(j)}</div>
    <div class="job-posted" title="${esc(j.postedAt || '')}">${posted(j.postedAt)}</div>
    <div class="job-match">${cov(j.coverage)}${j.jd?.status === 'ok' ? '' : `<span class="sub">${j.jd ? esc(j.jd.status === 'thin' ? 'no readable text' : j.jd.status) : 'title only'}</span>`}</div>
    <div class="job-gaps chips">${gaps.slice(0, 3).join('')}${gaps.length > 3 ? `<span class="chip more">+${gaps.length - 3}</span>` : ''}</div>
    <div class="job-tools">${rowApply(j)}<a class="job-open" href="${href(j.url)}" target="_blank" rel="noopener noreferrer" aria-label="Open the posting" title="Open the posting">${I('external')}</a></div>
  </div>`;
}
// Mark applied / save for later, icon-only, revealed on hover or focus. The slot is always there, so the link does not move.
function rowApply(j) {
  const a = j.application; const dis = jobBusy.has(j.key) ? ' disabled' : ''; const k = esc(j.key); const who = `${esc(j.title)} at ${esc(j.company)}`;
  if (a && a.status !== 'saved') return '<span class="job-apply-slot"></span>';
  const mark = `<button class="btn icon small job-apply" data-act="job-record" data-key="${k}" data-status="applied"${dis} aria-label="Mark applied: ${who}" title="Mark applied">${I('check')}</button>`;
  const save = a ? '' : `<button class="btn icon small job-apply" data-act="job-record" data-key="${k}" data-status="saved"${dis} aria-label="Save for later: ${who}" title="Save for later">${I('bookmark')}</button>`;
  return `<span class="job-apply-slot">${mark}${save}</span>`;
}

function inspector(j) {
  const app = j.application; const i = visible.indexOf(j.key); const ok = j.jd?.status === 'ok'; const c = jds.get(j.key);
  const tone = j.coverage >= 75 ? 'ok' : j.coverage >= 50 ? 'mid' : 'low';
  const also = [...new Set((j.alsoAt || []).map((a) => a.source))].filter((s) => s !== j.source);
  const why = !j.jd ? 'No description fetched yet, so the match is judged on the title.' : `No description here: ${j.jd.status === 'thin' ? 'the page had no readable text' : /^HTTP/.test(j.jd.status) ? `the board refused the request (${esc(j.jd.status)})` : esc(j.jd.status)}. Open the posting to read it, or fetch again.`;
  const grp = (label, arr, cls) => `<dt>${label}</dt><dd><div class="chips">${chips(arr, cls) || '<span class="faint small">None</span>'}</div></dd>`;
  return `
  <header class="insp-head">
    <button class="btn icon small" data-act="step" data-step="-1" aria-label="Previous posting" title="Previous posting"${i <= 0 ? ' disabled' : ''}>${I('up')}</button>
    <button class="btn icon small" data-act="step" data-step="1" aria-label="Next posting" title="Next posting"${i < 0 || i >= visible.length - 1 ? ' disabled' : ''}>${I('down')}</button>
    <span class="pos num">${i >= 0 ? `${i + 1} of ${visible.length}` : ''}</span><span class="spacer"></span>
    <a class="btn small" href="${href(j.url)}" target="_blank" rel="noopener noreferrer">${I('external')}Open posting</a>
    <button class="btn icon small" data-act="close-insp" aria-label="Close" title="Close">${I('x')}</button>
  </header>
  <div class="insp-body">
    <h2 class="insp-title">${breakable(j.title)}</h2>
    <p class="insp-co">${j.companyKey ? `<a href="#companies/${esc(j.companyKey)}" title="Everything about ${esc(j.company)}"><b>${esc(j.company)}</b></a>` : `<b>${esc(j.company)}</b>`}${j.location ? `<span>${esc(j.location)}</span>` : ''}</p>
    <div class="insp-tags">${badges(j)}</div>${jobFacts(j)}${jobWhy(j)}
    <div class="insp-actions insp-triage">
      ${!app ? `<button class="btn" data-act="tri-record" data-key="${j.key}" data-status="saved">${I('star')}Save <kbd>S</kbd></button>` : ''}${!app || app.status === 'saved' ? `<button class="btn" data-act="tri-record" data-key="${j.key}" data-status="applied">${I('check')}Applied <kbd>A</kbd></button>` : ''}${!j.muted && !j.hidden && j.companyKey ? `<button class="btn" data-act="tri-hide-co" data-key="${j.key}" title="Hide every posting from ${esc(j.company)}">${I('eyeoff')}Hide all from ${esc(short(j.company, 22))}</button>` : ''}
    </div>
    <div class="insp-actions">
      ${applyBlock(j)}
      ${app ? `${app.cvPdf ? `<a class="btn primary" href="${esc(app.cvPdf)}" target="_blank" rel="noopener">${I('external')}Open ${app.cvSource === 'tailored' ? 'Tailored CV' : 'Master CV'}</a>` : ''}<button class="btn" data-act="tailor" data-key="${j.key}" data-force="1" title="Writes cv/applications/${esc(app.slug)}.tex from the posting; this application then goes out with it">${j.tailored ? 'Regenerate tailored CV' : 'Tailor a CV for this posting'}</button>` : `<button class="btn primary" data-act="apply-master" data-key="${j.key}" title="Starts the application with your master CV">Apply with master CV</button><button class="btn" data-act="tailor" data-key="${j.key}" title="Writes a CV for this posting from your profile, and starts the application">Tailor a CV for this posting</button>`}
      <button class="btn${j.wanted ? ' on' : ''}" data-act="want" data-key="${j.key}" aria-pressed="${j.wanted}">${I('star', j.wanted ? 'solid' : '')}${j.wanted ? 'Wanted' : 'Want this'}</button>
      ${j.muted ? `<a class="btn on" href="#companies/${esc(j.companyKey)}" title="Its company is muted; unmute it on the company's page">${I('eyeoff')}Company muted</a>` : `<button class="btn" data-act="hide" data-key="${j.key}" data-val="${j.hidden ? 0 : 1}">${I('eyeoff')}${j.hidden ? 'Unhide' : 'Hide'}</button>`}
    </div>
    <section class="insp-sec"><h3>Match</h3>
      ${j.coverage == null ? '<p class="muted small">Not analysed yet. Fetch the description, or scan again.</p>' : `<div class="match ${tone}"><b class="num">${j.coverage}%</b><span class="muted small">across ${plural(j.requirements ?? 0, 'skill')} the posting names${ok ? '' : ', judged on the title'}</span></div>`}
      ${j.skills ? `<dl class="groups">${grp('You have', j.skills.have, 'have')}${grp('Learning', j.skills.learning, 'learning')}${grp('Not yet', j.skills['not-yet'], 'not-yet')}</dl>` : ''}
    </section>
    <section class="insp-sec"><h3><label for="note-${j.key}">Note</label></h3>
      <input type="text" id="note-${j.key}" data-note="${j.key}" value="${esc(j.note)}" placeholder="Why this one, who to contact, salary hint" style="width:100%">
    </section>
    <section class="insp-sec"><h3>Description<span class="spacer"></span><button class="btn small" data-act="paste" data-key="${j.key}" title="Open the posting in your browser, copy its text, paste it here">${I('pencil')}Paste</button>${j.jd?.method === 'pasted' ? '' : `<button class="btn small" data-act="fetch" data-idx="${j.idx}">${I('refresh')}${ok ? 'Refetch' : 'Fetch description'}</button>`}</h3>
      <div class="jd${ok ? '' : ' none'}" id="jd">${ok ? (c ? esc(c.text || '(empty)') : 'Loading the description') : why}</div>
      ${ok ? '<p class="sub" style="margin-top:6px">Postings are text written by strangers. The desk shows it; nothing here acts on it.</p>' : ''}
    </section>
    <section class="insp-sec"><dl class="meta">
      ${j.apply ? `<dt>Apply</dt><dd>${esc(APPLY[j.apply] || j.apply)}${j.applyWhy ? `: ${esc(j.applyWhy)}` : ''}</dd>` : ''}
      <dt>Source</dt><dd>${esc(j.source)}${also.length ? `, also on ${also.map(esc).join(', ')}` : ''}</dd>
      ${j.postedAt ? `<dt>Posted</dt><dd>${shortDate(j.postedAt)}</dd>` : ''}
      ${j.firstSeen ? `<dt>First seen</dt><dd>${shortDate(j.firstSeen)}</dd>` : ''}
      ${j.gone ? `<dt>Listing</dt><dd>No longer on its board${typeof j.gone === 'string' ? `, last seen ${shortDate(j.gone)}` : ''}</dd>` : ''}
      <dt>Row</dt><dd class="num">#${j.idx}</dd>
    </dl></section>
  </div>
  <footer class="keys"><span><kbd>J</kbd> <kbd>K</kbd> move</span><span><kbd>S</kbd> save</span><span><kbd>H</kbd> hide</span><span><kbd>A</kbd> applied</span><span><kbd>U</kbd> undo</span><span><kbd>?</kbd> keys</span><span><kbd>Esc</kbd> close</span></footer>`;
}

// The posting the inspector shows: the selected one, on Jobs or on the page of its own company.
function inspJob() {
  const [tab, arg] = route(); const j = sel ? S.jobs.find((x) => x.key === sel) : null;
  return j && (tab === 'jobs' || (tab === 'companies' && j.companyKey === arg) || (tab === 'sources' && arg && j.via === srcByArg(arg)?.name)) ? j : null;
}
function renderInspector() {
  const el = $('#inspector'); const j = inspJob();
  document.body.classList.toggle('has-inspector', !!j); el.hidden = !j; $('#scrim').hidden = !j;
  if (!j) { inspKey = null; return; }
  const top = inspKey === j.key ? $('.insp-body', el)?.scrollTop || 0 : 0;
  keepFocus(el, () => { el.innerHTML = inspector(j); });
  $('.insp-body', el).scrollTop = top; inspKey = j.key;
  if (j.jd?.status === 'ok') loadJd(j);
}
async function loadJd(j) {
  if (jds.get(j.key)?.at === j.jd.fetchedAt) return;
  let text; try { text = (await api(`/api/jd?key=${j.key}`)).text || ''; } catch (e) { text = e.message; }
  jds.set(j.key, { at: j.jd.fetchedAt, text });
  if (sel === j.key && $('#jd')) $('#jd').textContent = text || '(empty)';
}
function select(key, reveal, focus) {
  const was = sel; const inside = $('#inspector').contains(document.activeElement);
  sel = key;
  $$('.job.sel').forEach((r) => r.classList.remove('sel'));
  const row = key && $(`.job[data-row="${key}"]`);
  if (row) { row.classList.add('sel'); if (reveal) row.scrollIntoView({ block: 'nearest' }); }
  renderInspector();
  if (key && focus) $('#inspector').focus({ preventScroll: true });                                  // opened from the keyboard: Tab continues inside it
  else if (!key && inside) $(`.job[data-row="${was}"]`)?.focus({ preventScroll: true });           // closed from inside: back to its row
}
function step(d) {
  if (!visible.length) return;
  const i = visible.indexOf(sel);
  select(visible[i < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, i + d))], true);
}
function toggleWant(key) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  j.wanted = !j.wanted; render();
  act({ type: 'shortlist', key, wanted: j.wanted });
}
// Hiding is how the list gets triaged, so the inspector moves on to the next posting instead of closing.
function setHidden(key, hidden) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  const i = visible.indexOf(key);
  j.hidden = hidden;
  if (hidden && !filters.showHidden && sel === key && route()[0] === 'jobs') sel = visible[i + 1] ?? visible[i - 1] ?? null;
  render();
  act({ type: 'shortlist', key, hidden });
  if (hidden) offerUndo(`Hid the ${j.company} posting`, () => { sel = key; setHidden(key, false); });
}
// Save for later / mark applied through the Applications contract: action app-record { idx, status }, undone by app-unrecord or by restoring the previous status.
async function triageRecord(key, status) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  if (isApplied(j)) return toast(`Already applied to ${j.company}`);
  if (status === 'saved' && j.application) return toast(`Already saved: ${j.company}`);
  const i = visible.indexOf(key); const next = visible[i + 1] ?? visible[i - 1] ?? null;
  const r = await act({ type: 'app-record', idx: j.idx, status }); if (!r) return;
  if (sel === key && !visible.includes(key) && route()[0] === 'jobs') { sel = next; render(); }
  const undo = r.created ? () => act({ type: 'app-unrecord', slug: r.slug }) : (!r.unchanged && r.prevStatus ? () => act({ type: 'track', slug: r.slug, status: r.prevStatus }) : null);
  const msg = `${status === 'applied' ? 'Marked applied' : 'Saved'}: ${j.company}`;
  if (undo) offerUndo(msg, async () => { await undo(); sel = key; render(); }); else toast(msg);
}
// Every posting of one company, in one action; the undo restores exactly those.
function hideCompany(key) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  if (!j.companyKey) return setHidden(key, true);
  const keys = S.jobs.filter((x) => x.companyKey === j.companyKey && !x.hidden && !isApplied(x)).map((x) => x.key); if (!keys.length) return;
  const i = visible.indexOf(key); const next = visible.slice(i + 1).concat(visible.slice(0, i).reverse()).find((k) => !keys.includes(k)) ?? null;
  S.jobs.forEach((x) => { if (keys.includes(x.key)) x.hidden = true; });
  if (sel && keys.includes(sel) && route()[0] === 'jobs') sel = next;
  render();
  act({ type: 'shortlist-bulk', keys, hidden: true });
  offerUndo(`Hid ${plural(keys.length, 'posting')} from ${j.company}`, async () => { await act({ type: 'shortlist-bulk', keys, hidden: false }); sel = key; render(); });
}
function keyHelp() {
  const row = (k, t) => `<div class="kh-row"><span>${t}</span><span>${k.map((x) => `<kbd>${x}</kbd>`).join(' ')}</span></div>`;
  modal(`<h2>Keyboard shortcuts</h2><div class="kh">
    <div><h3>Move</h3>${row(['J', '↓'], 'Next posting')}${row(['K', '↑'], 'Previous posting')}${row(['/'], 'Search')}${row(['Esc'], 'Close the posting')}</div>
    <div><h3>Triage</h3>${row(['S'], 'Save for later')}${row(['H', 'X'], 'Hide')}${row(['Shift', 'H'], 'Hide all from this company')}${row(['A'], 'Mark applied')}${row(['W'], 'Star as wanted')}${row(['U'], 'Undo the last action')}${row(['?'], 'This list')}</div>
  </div><div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Close</button></div>`, (box) => { $('#m-cancel', box).onclick = closeModal; });
}
async function tailor(key, again) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  const app = j.application;
  if (!again || !app) return askSlug(j, (slug, cv) => act({ type: 'tailor', idx: j.idx, slug, ...(cv ? { cv } : {}) }));
  // Writing <slug>.tex for an application that already has that tailored CV replaces it; otherwise it is a new tailored CV for this application.
  const slug = app.slug; const exists = S.files.some((f) => f.slug === slug);
  const ask = app.cvSlug === slug
    ? { title: `Regenerate the tailored CV for ${j.company}?`, note: `This writes cv/applications/${slug}.tex again from the posting. Anything you edited in that file is replaced.`, ok: 'Regenerate', danger: true }
    : { title: `Tailor a CV for ${j.company}?`, note: `This writes cv/applications/${slug}.tex from the posting. The application then goes out with that CV instead of the master CV${exists ? '. A file of that name exists and is replaced' : ''}.`, ok: 'Write it', danger: exists };
  if (await confirmSheet(ask)) act({ type: 'tailor', idx: j.idx, slug, force: exists });
}
// Starting an application with the master CV: no CV is written, so only a name is asked for.
function applyMaster(key) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  const isApp = (n) => S.applications.some((a) => a.slug === n);
  modal(`<form id="am-form"><h2>Apply to ${esc(j.company)}</h2>
    <p class="sheet-note">${esc(j.title)}. It goes out with the master CV, which stays as it is.</p>
    ${S.master?.exists ? '' : '<p class="sheet-note warn">No master CV uploaded yet. Upload one in CVs before you send it.</p>'}
    <div class="field"><label for="am-slug">Name of the application</label><input type="text" id="am-slug" value="${esc(freeName(slugify(j.company), isApp))}" autocapitalize="off" spellcheck="false"></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Apply</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#am-form', box).onsubmit = (e) => {
      e.preventDefault(); const slug = $('#am-slug', box).value.trim();
      if (!NAME.test(slug)) return sheetError(box, 'Lowercase letters, digits and dashes only.', '#am-slug');
      if (isApp(slug)) return sheetError(box, `An application named ${slug} already exists. Give this one another name.`, '#am-slug');
      closeModal(); act({ type: 'tailor', idx: j.idx, slug, master: true });
    };
    $('#am-slug', box).focus(); $('#am-slug', box).select();
  });
}

// Marking a posting applied is one click, no sheet. Its buttons follow where the application stands.
function applyBlock(j) {
  const a = j.application; const dis = jobBusy.has(j.key) ? ' disabled' : ''; const k = esc(j.key);
  const bare = !!a && !!a.origin && !a.cv;   // recorded from the posting with no CV: safe to take back
  const mark = `<button class="btn primary wide" data-act="job-record" data-key="${k}" data-status="applied"${dis}>${I('check')}Mark applied</button>`;
  const save = `<button class="btn outline wide" data-act="job-record" data-key="${k}" data-status="saved"${dis}>Save for later</button>`;
  const unmark = (label) => `<button class="btn outline wide" data-act="job-unrecord" data-key="${k}"${dis}>${label}</button>`;
  let html = '';
  if (!a) html = mark + save;
  else if (a.status === 'saved') html = mark + (bare ? unmark('Remove from saved') : '');
  else html = bare ? unmark('Not applied') : '';
  return html ? `<div class="insp-apply">${html}</div>` : '';
}
async function recordJob(key, status) {
  const j = S.jobs.find((x) => x.key === key); if (!j || jobBusy.has(key)) return;
  if (!j.application && !S.master?.exists) return toast('No master CV uploaded yet. Upload it on the CVs tab first.', { error: true, action: ['Open CVs', () => { location.hash = '#cvs'; }] });
  const i = visible.indexOf(key); const next = visible[i + 1] ?? visible[i - 1] ?? null;   // where the selection goes if this posting leaves the list
  jobBusy.add(key); render();
  let r;
  try { r = await act({ type: 'app-record', idx: j.idx, status }); } finally { jobBusy.delete(key); render(); }
  if (!r) return;   // act() has shown the error
  if (status === 'applied' && triage.hideApplied && sel === key) { sel = next; render(); }
  const undo = r.created ? () => act({ type: 'app-unrecord', slug: r.slug }) : (!r.unchanged && r.prevStatus ? () => act({ type: 'track', slug: r.slug, status: r.prevStatus }) : null);
  toast(`${status === 'applied' ? 'Marked applied' : 'Saved for later'}: ${j.company}`, undo ? { action: ['Undo', undo] } : {});
}
async function unrecordJob(key) {
  const j = S.jobs.find((x) => x.key === key); const a = j?.application; if (!a || jobBusy.has(key)) return;
  jobBusy.add(key); render();
  let r;
  try { r = await act({ type: 'app-unrecord', slug: a.slug }); } finally { jobBusy.delete(key); render(); }
  if (r) toast(a.status === 'saved' ? `Removed ${j.company} from saved` : `${j.company} is no longer marked applied`);
}

// ───────────────────────────── companies ─────────────────────────────
// Employers come from three places: the postings on the desk, the applications, and what Alp wrote down (S.companies).
function companies() {
  const m = new Map();
  const at = (key, name) => { if (!key) return null; if (!m.has(key)) m.set(key, { key, name, jobs: [], apps: [], rec: S.companies[key] || {} }); return m.get(key); };
  for (const j of S.jobs) at(j.companyKey, j.company)?.jobs.push(j);
  for (const a of S.applications) at(a.companyKey, a.company)?.apps.push(a);
  for (const [key, r] of Object.entries(S.companies)) at(key, r.name || key);
  return [...m.values()].map((c) => {
    const live = c.jobs.filter((j) => !j.gone);
    return { ...c, tracked: !!c.rec.tracked, muted: !!c.rec.muted, live, fresh: live.filter((j) => j.isNew).length, best: Math.max(-1, ...live.map((j) => j.coverage ?? -1)) };
  });
}
const CO_SCOPES = { all: (c) => !c.muted, tracked: (c) => c.tracked, applied: (c) => c.apps.length > 0, muted: (c) => c.muted };
// A record is kept under the company's key with its name, so it still says who it is about once the postings are gone.
function saveCompany(key, patch) { const c = companies().find((x) => x.key === key); return act({ type: 'company', key, name: c?.name, ...patch }); }
async function muteCompany(key) {
  const c = companies().find((x) => x.key === key); if (!c) return;
  const r = await saveCompany(key, { muted: !c.muted });
  if (r && !c.muted) toast(`Muted ${c.name}${c.live.length ? `: ${plural(c.live.length, 'posting')} out of Jobs` : ''}`, { action: ['Undo', () => saveCompany(key, { muted: false, tracked: c.tracked })] });   // muting untracks, so undoing it puts that back too
}

function viewCompanies(arg) {
  const all = companies();
  const one = arg && all.find((c) => c.key === arg);
  if (one) return viewCompany(one);
  visible = [];
  const words = coFilters.q.toLowerCase().split(/\s+/).filter(Boolean);   // every word, anywhere in the name or the notes
  const rows = all.filter((c) => CO_SCOPES[coFilters.scope](c) && words.every((w) => `${c.name} ${c.rec.note || ''}`.toLowerCase().includes(w)));
  const by = { jobs: (a, b) => b.live.length - a.live.length, match: (a, b) => b.best - a.best, name: () => 0 }[coFilters.sort];
  rows.sort((a, b) => (b.tracked - a.tracked) || by(a, b) || a.name.localeCompare(b.name));   // tracked companies lead, whatever the order
  const n = (id) => all.filter(CO_SCOPES[id]).length;
  const seg = (id, label) => `<button class="${coFilters.scope === id ? 'active' : ''}" data-act="co-scope" data-scope="${id}" aria-pressed="${coFilters.scope === id}">${label}${id === 'all' ? '' : `<span class="n num">${n(id)}</span>`}</button>`;
  const opt = (v, label) => `<option value="${v}"${coFilters.sort === v ? ' selected' : ''}>${label}</option>`;
  return `
  <header class="head"><div><h1>Companies</h1><p class="lede">Every employer behind a posting or an application, and the ones you add yourself. Track the ones to keep an eye on, keep notes on them, mute the ones you never want to see.</p></div><button class="btn" data-act="add-company">${I('plus')}Add company</button></header>
  <div class="toolbar">
    <label class="search">${I('search')}<input type="search" id="co-q" placeholder="Search companies and notes" value="${esc(coFilters.q)}" aria-label="Search companies"><kbd>/</kbd></label>
    <div class="seg" role="group" aria-label="Show">${seg('all', 'All')}${seg('tracked', 'Tracked')}${seg('applied', 'Applied')}${n('muted') || coFilters.scope === 'muted' ? seg('muted', 'Muted') : ''}</div>
    <div class="filters"><select id="co-sort" aria-label="Sort">${opt('jobs', 'Most postings')}${opt('match', 'Best match')}${opt('name', 'By name')}</select></div>
  </div>
  <div class="list">
    <div class="list-head co-head"><span></span><span>Company</span><span>Postings</span><span class="h-match">Best match</span><span class="h-apps">Applications</span></div>
    ${rows.map(rowCompany).join('') || `<div class="empty" style="padding:28px 20px">${coFilters.scope === 'tracked' && !coFilters.q ? 'No tracked companies yet. Star one to keep it at the top of this list and hear about its new postings.' : coFilters.scope === 'applied' && !coFilters.q ? 'No applications yet.' : 'Nothing matches.'} ${coFilters.scope !== 'all' || coFilters.q ? '<button class="btn small" data-act="co-clear">Show all</button>' : ''}</div>`}
  </div>
  <p class="small faint num" style="margin-top:10px">${rows.length} of ${all.length} shown</p>`;
}

function rowCompany(c) {
  const where = [...new Set(c.live.map((j) => j.location).filter(Boolean))];
  const sub = c.rec.note ? c.rec.note.trim().split('\n')[0] : `${where.slice(0, 2).join(' · ')}${where.length > 2 ? ` +${where.length - 2}` : ''}`;
  return `<div class="co-row${c.muted ? ' dim' : ''}" data-co="${esc(c.key)}" tabindex="0">
    <button class="star${c.tracked ? ' on' : ''}" data-act="co-track" data-key="${esc(c.key)}" aria-pressed="${c.tracked}" aria-label="Track ${esc(c.name)}" title="${c.tracked ? 'Tracked' : 'Track this company'}">${I('star')}</button>
    <div class="co-who"><a class="co-name" href="#companies/${esc(c.key)}">${esc(c.name)}</a>${sub ? `<div class="sub clip">${esc(sub)}</div>` : ''}</div>
    <div class="co-count">${c.live.length ? `<b class="num">${c.live.length}</b> open${c.fresh ? ` <span class="chip new">${c.fresh} new</span>` : ''}` : `<span class="faint">${c.jobs.length ? 'None open' : 'None seen'}</span>`}</div>
    <div class="co-match">${cov(c.best < 0 ? null : c.best)}</div>
    <div class="co-apps chips">${c.apps.map((a) => statusPill(a.status)).join('')}</div>
  </div>`;
}

// One company: its postings (the inspector opens on them as it does in Jobs), its applications, and Alp's own notes.
function viewCompany(c) {
  const rank = (j) => (j.gone ? 2 : j.hidden && !j.muted ? 1 : 0);
  const jobs = [...c.jobs].sort((a, b) => rank(a) - rank(b) || ((b.postedAt || b.firstSeen || '') < (a.postedAt || a.firstSeen || '') ? -1 : 1));
  visible = jobs.map((j) => j.key);
  const r = c.rec; const k = esc(c.key); const gone = c.jobs.length - c.live.length;
  const link = (id, label) => `<div class="field"><label for="co-${id}">${label}</label><div class="with-link"><input type="text" id="co-${id}" data-co-field="${id}" data-key="${k}" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://" value="${esc(r[id] || '')}">${r[id] ? `<a class="btn icon" href="${href(r[id])}" target="_blank" rel="noopener noreferrer" aria-label="Open the ${label.toLowerCase()}" title="Open the ${label.toLowerCase()}">${I('external')}</a>` : ''}</div></div>`;
  return `
  <a class="back" href="#companies">${I('left')}Companies</a>
  <header class="head"><div><h1>${esc(c.name)}</h1><p class="lede">${c.jobs.length ? `${plural(c.live.length, 'open posting')} on the desk${gone ? `, ${gone} no longer listed` : ''}` : 'No postings on the desk'}${c.apps.length ? `. ${plural(c.apps.length, 'application')}.` : '.'}</p></div>
    <div class="head-actions">
      <button class="btn${c.tracked ? ' on' : ''}" data-act="co-track" data-key="${k}" aria-pressed="${c.tracked}" title="Tracked companies lead the list, and their new postings show up in Next up">${I('star', c.tracked ? 'solid' : '')}${c.tracked ? 'Tracked' : 'Track'}</button>
      <button class="btn${c.muted ? ' on' : ''}" data-act="co-mute" data-key="${k}" aria-pressed="${c.muted}" title="A muted company's postings stay out of Jobs and out of the counts">${I('eyeoff')}${c.muted ? 'Muted' : 'Mute'}</button>
      <button class="btn" data-act="add-posting" data-company="${esc(c.name)}">${I('plus')}Add posting</button>
    </div></header>
  ${c.muted ? `<div class="note-bar">${I('eyeoff')}<span>Muted: its postings stay out of Jobs and out of the counts. They are still listed here.</span></div>` : ''}
  <div class="co-cols">
    <div class="co-main">
      <div class="list">
        <div class="list-head"><span></span><span>Posting</span><span class="h-posted">Posted</span><span>Match</span><span class="h-gaps">To learn</span><span></span></div>
        ${jobs.map((j) => rowJob(j, true)).join('') || `<div class="empty" style="padding:22px 20px">No postings from ${esc(c.name)} on the desk. ${r.careers ? `Look through its <a href="${href(r.careers)}" target="_blank" rel="noopener noreferrer">careers page</a> and bring in what you find with Add posting.` : 'Save its careers page under About to keep it one click away, and bring in what you find there with Add posting.'}</div>`}
      </div>
      ${c.apps.length ? `<section class="card"><div class="card-head"><h2>Applications</h2><a class="small" href="#applications">All applications</a></div>
        <ul class="rows">${c.apps.map((a) => `<li><span class="grow"><span class="title">${esc(a.title)}</span><span class="sub"> Created ${shortDate(a.created)}${a.sent ? `, sent ${shortDate(a.sent)}` : ''}${isDay(a.interview) ? `, interview ${until(a.interview)}` : ''}</span></span>${statusPill(a.status)}${a.cvSlug ? `<a class="btn small" href="#cvs/${esc(a.cvSlug)}">${I('pencil')}CV</a>` : ''}</li>`).join('')}</ul></section>` : ''}
    </div>
    <aside class="card co-about"><div class="card-head"><h2>About</h2>${r.updated ? `<span class="aside">edited ${ago(r.updated)}</span>` : ''}</div>
      ${link('website', 'Website')}
      ${link('careers', 'Careers page')}
      <div class="field"><label for="co-note">Notes</label><textarea id="co-note" data-co-field="note" data-key="${k}" placeholder="What they build, who you spoke to, the salary range, why you want to work there, or why not">${esc(r.note || '')}</textarea></div>
      <p class="sub">Saved when you leave a field.</p>
    </aside>
  </div>`;
}

function askCompany() {
  modal(`<form id="co-form"><h2>Add a company</h2>
    <p class="sheet-note">For an employer the scan has not come across. It starts out tracked; postings found later under the same name land on its page.</p>
    <div class="field"><label for="cn-name">Name</label><input type="text" id="cn-name"></div>
    <div class="field"><label for="cn-website">Website <span class="faint">(optional)</span></label><input type="text" id="cn-website" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://"></div>
    <div class="field"><label for="cn-careers">Careers page <span class="faint">(optional)</span></label><input type="text" id="cn-careers" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://"></div>
    <div class="field"><label for="cn-note">Notes <span class="faint">(optional)</span></label><textarea id="cn-note"></textarea></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Add company</button></div></form>`, (box) => {
    const v = (id) => $(id, box).value.trim();
    $('#m-cancel', box).onclick = closeModal;
    $('#co-form', box).onsubmit = async (e) => {
      e.preventDefault();
      if (!/[a-z0-9]/i.test(v('#cn-name'))) return sheetError(box, 'Give the company a name.', '#cn-name');
      const r = await act({ type: 'company', name: v('#cn-name'), website: v('#cn-website'), careers: v('#cn-careers'), note: v('#cn-note'), tracked: true });
      if (r?.key) { closeModal(); location.hash = `#companies/${r.key}`; }
    };
    $('#cn-name', box).focus();
  });
}

// ───────────────────────────── sources ─────────────────────────────
// jobscan/config/portals.yml, one row per entry. Edits go to the server as one entry at a time; it changes that
// stanza in the text and keeps every comment around it (lib/sources.mjs). The whole file opens in Profile.
const SECTION = { job_boards: ['Job boards', 'One feed, many employers. Names its provider.'], tracked_companies: ['Company boards', "One employer's own ATS, found from its careers link."] };
const DROPS = { title: 'title not wanted', title_exclude: 'seniority or role excluded', exclude: 'excluded phrase', location: 'location', eligibility: 'not open from home' };
const PORTALS = 'Job-Scan-App/jobscan/config/portals.yml'; const SCAN_FILTERS = 'Job-Scan-App/jobscan/config/profile.yml';
let srcFilters = { q: '', scope: 'all' };
const srcDrafts = new Map();   // 'e:<name>' or 'add' → { section, entry, extra } as typed; outlives a redraw, dropped on save
let routeTimer = null;
function srcHealth(s) {
  if (!s.enabled) return 'off';
  if (s.route?.error || (s.stat && s.stat.status !== 'ok')) return 'bad';
  if (!s.stat) return 'new';
  return s.stat.count ? 'ok' : s.stat.raw ? 'filtered' : 'empty';
}
const SRC_SCOPES = { all: () => true, on: (s) => s.enabled, off: (s) => !s.enabled, bad: (s) => srcHealth(s) === 'bad', quiet: (s) => ['filtered', 'empty'].includes(srcHealth(s)) };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const routeText = (s) => (s.route?.error ? `<span class="warn">${esc(s.route.error)}</span>` : s.route ? `${esc(s.route.provider)}${s.route.auto ? ' <span class="faint">(detected from the link)</span>' : ''}` : '<span class="faint">routing unknown</span>');
const srcUrl = (name) => `#sources/${encodeURIComponent(name)}`;
const srcByArg = (arg) => { let n = null; try { n = decodeURIComponent(arg); } catch { /* mangled */ } return S.sources.entries.find((s) => s.name === n) || null; };
// What the form edits, from an entry as stored.
const srcForm = (s) => ({ section: s?.section || 'tracked_companies', extra: s?.extra || '', entry: { name: s?.entry?.name || '', careers_url: s?.entry?.careers_url || '', provider: s?.entry?.provider || '', enabled: s ? s.entry?.enabled !== false : true, remote_board: !!s?.entry?.remote_board, remote_scope: s?.entry?.remote_scope || '', max_pages: s?.entry?.max_pages ?? '', fetchDetails: !!s?.entry?.fetchDetails } });
const srcDraft = (key, s) => srcDrafts.get(key) || srcForm(s);
const srcDirty = (key, s) => srcDrafts.has(key) && JSON.stringify(srcDrafts.get(key)) !== JSON.stringify(srcForm(s));
// Sorted keys, so a probe's entry and the saved one compare by content, not by key order.
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));

function yieldCell(s) {
  const h = srcHealth(s); const st = s.stat;
  if (h === 'off') return '<span class="faint">Off</span>';
  if (h === 'bad') return `<span class="warn" title="${esc(st?.error || s.route?.error || '')}">${s.route?.error ? 'Cannot route' : 'Failed'}</span>`;
  if (h === 'new') return '<span class="faint">Not scanned yet</span>';
  return `<span><b class="num">${st.count}</b> <span class="faint">of ${st.raw}</span>${h === 'empty' ? ' <span class="faint">board empty</span>' : ''}</span>`;
}
function dropLine(dropped, merged) {
  const parts = Object.entries(dropped || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${DROPS[k] || k}`);
  if (merged) parts.push(`${merged} merged with a twin`);
  return parts.join(', ');
}

function viewSources(arg) {
  const X = S.sources;
  if (arg) { const one = srcByArg(arg); if (one) return viewSource(one); }
  visible = [];
  const words = srcFilters.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s) => SRC_SCOPES[srcFilters.scope](s) && words.every((w) => `${s.name} ${s.route?.provider || ''} ${s.entry?.careers_url || ''}`.toLowerCase().includes(w));
  const n = (id) => X.entries.filter(SRC_SCOPES[id]).length;
  const seg = (id, label) => `<button class="${srcFilters.scope === id ? 'active' : ''}" data-act="src-scope" data-scope="${id}" aria-pressed="${srcFilters.scope === id}">${label}${id === 'all' ? '' : `<span class="n num">${n(id)}</span>`}</button>`;
  const on = X.entries.filter((s) => s.enabled).length;
  const section = (sec) => {
    const rows = X.entries.filter((s) => s.section === sec && hit(s));
    if (!rows.length && (srcFilters.q || srcFilters.scope !== 'all')) return '';
    return `<div class="list src-list"><div class="list-head src-head"><span></span><span>${SECTION[sec][0]} <span class="faint">· ${SECTION[sec][1]}</span></span><span>Kept, last scan</span><span class="h-drops">Why the rest went</span><span class="h-posts">On the desk</span></div>
      ${rows.map(rowSource).join('') || '<div class="empty" style="padding:18px 20px">None yet.</div>'}</div>`;
  };
  return `
  <header class="head"><div><h1>Sources</h1><p class="lede">What the scan reads: ${plural(on, 'source')} on of ${X.entries.length}. Change one here and the next scan uses it; Test runs a single source now without touching the job list.</p></div>
    <div class="head-actions"><a class="btn" href="#profile/${encodeURIComponent(SCAN_FILTERS)}" title="Title, location and phrase filters every source passes through">Filters</a><a class="btn" href="#profile/${encodeURIComponent(PORTALS)}" title="The whole portals.yml, comments included">Edit as YAML</a><button class="btn primary" data-act="src-add">${I('plus')}Add source</button></div></header>
  ${X.error ? `<div class="note-bar warn">${I('alert')}<span>portals.yml does not parse: ${esc(X.error)}. <a href="#profile/${encodeURIComponent(PORTALS)}">Fix it in the YAML editor.</a></span></div>` : ''}
  ${X.routeError ? `<div class="note-bar">${I('alert')}<span>Could not ask the providers how each source routes: ${esc(X.routeError)}</span></div>` : ''}
  <div class="toolbar">
    <label class="search">${I('search')}<input type="search" id="src-q" placeholder="Search sources" value="${esc(srcFilters.q)}" aria-label="Search sources"><kbd>/</kbd></label>
    <div class="seg" role="group" aria-label="Show">${seg('all', 'All')}${seg('on', 'On')}${n('off') || srcFilters.scope === 'off' ? seg('off', 'Off') : ''}${n('bad') || srcFilters.scope === 'bad' ? seg('bad', 'Failing') : ''}${seg('quiet', 'Kept nothing')}</div>
  </div>
  <div class="stack">${section('job_boards')}${section('tracked_companies')}</div>`;
}

function rowSource(s) {
  const p = s.postings; const host = hostOf(s.entry?.careers_url);
  const ratio = s.stat?.raw ? Math.round((s.stat.count / s.stat.raw) * 100) : 0;
  return `<div class="src-row${s.enabled ? '' : ' dim'}" data-src="${esc(s.name)}" tabindex="0">
    <label class="switch" title="${s.enabled ? 'On: every scan reads it' : 'Off: the scan skips it'}"><input type="checkbox" data-src-toggle="${esc(s.name)}"${s.enabled ? ' checked' : ''} aria-label="Scan ${esc(s.name)}"><span></span></label>
    <div class="src-who"><a class="co-name" href="${srcUrl(s.name)}">${esc(s.name)}</a><div class="sub clip">${s.route?.provider ? esc(s.route.provider) : s.route?.error ? '<span class="warn">no provider</span>' : ''}${host ? ` · ${esc(host)}` : ''}</div></div>
    <div class="src-yield">${yieldCell(s)}${s.stat?.raw ? `<span class="track"><i style="width:${Math.max(ratio, s.stat.count ? 3 : 0)}%"></i></span>` : ''}</div>
    <div class="src-drops sub clip" title="${esc(dropLine(s.stat?.dropped, s.stat?.merged))}">${s.stat?.status === 'ok' ? esc(dropLine(s.stat.dropped, s.stat.merged)) : s.stat?.error ? esc(s.stat.error) : ''}</div>
    <div class="src-posts">${p.live ? `<b class="num">${p.live}</b>${p.fresh ? ` <span class="chip new">${p.fresh} new</span>` : ''}` : '<span class="faint">None</span>'}</div>
  </div>`;
}

function viewSource(s) {
  const k = `e:${s.name}`; const st = s.stat; const pr = s.probe; const nm_ = esc(s.name);
  const jobs = S.jobs.filter((j) => j.via === s.name).sort((a, b) => (a.gone ? 1 : 0) - (b.gone ? 1 : 0) || (b.coverage ?? -1) - (a.coverage ?? -1));
  visible = jobs.map((j) => j.key);
  const scan = !st ? `<div class="empty">${s.enabled ? 'Not in the last scan: it was added or turned on since. Scan, or Test it now.' : 'Off, so the last scan skipped it.'}</div>`
    : st.status !== 'ok' ? `<p class="warn">${esc(st.status === 'unrouted' ? 'No provider claimed it.' : st.error || st.status)}</p>`
    : `<div class="src-nums"><div><b class="num">${st.raw}</b><span>fetched</span></div><div><b class="num">${st.count}</b><span>kept</span></div>${st.merged ? `<div><b class="num">${st.merged}</b><span>merged</span></div>` : ''}<div><b class="num">${st.ms != null ? (st.ms < 1500 ? `${st.ms} ms` : `${Math.round(st.ms / 1000)} s`) : '—'}</b><span>took</span></div></div>
      ${Object.keys(st.dropped || {}).length ? `<ul class="rows bars">${Object.entries(st.dropped).sort((a, b) => b[1] - a[1]).map(([r, c]) => `<li><span class="clip">${esc(DROPS[r] || r)}</span><span class="track"><i style="width:${Math.round((c / st.raw) * 100)}%"></i></span><span class="count num">${c}</span></li>`).join('')}</ul><p class="card-note">Dropped by the <a href="#profile/${encodeURIComponent(SCAN_FILTERS)}">scan filters</a>; the same rules apply to every source.</p>` : ''}`;
  const sample = (rows, dropped) => `<ul class="rows">${rows.slice(0, 12).map((r) => `<li><span class="grow clip"><a href="${href(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><span class="sub"> ${esc(r.location || 'no location')}</span></span>${dropped ? `<span class="chip">${esc(DROPS[r.why] || r.why)}</span>` : r.apply && APPLY[r.apply] ? `<span class="chip apply-${esc(r.apply)}" title="${esc(r.applyWhy || '')}">${esc(APPLY[r.apply])}</span>` : ''}</li>`).join('')}</ul>`;
  const probe = !pr ? '<div class="empty">Not tested. Test fetches this source now, the way the scan would, and shows what it would keep. The job list stays as it is.</div>'
    : `<p class="card-note">${ago(pr.at)}${canon(pr.entry) !== canon(s.entry) ? ', <b>with settings that differ from the saved ones</b>' : ''}${pr.provider ? `, through ${esc(pr.provider)}` : ''}.</p>
      ${pr.status !== 'ok' ? `<p class="warn">${esc(pr.error || pr.status)}</p>` : `<p>${pr.raw} fetched, <b>${pr.kept}</b> would be kept${Object.keys(pr.dropped).length ? `. Dropped: ${esc(dropLine(pr.dropped))}` : ''}.</p>
        ${pr.keptRows.length ? `<h3>Would be kept</h3>${sample(pr.keptRows)}` : ''}${pr.droppedRows.length ? `<h3>Dropped, a sample</h3>${sample(pr.droppedRows, true)}` : ''}${!pr.raw ? '<p class="sub">The provider answered with no postings: the board is empty, or the link points at the wrong one.</p>' : ''}`}`;
  return `
  <a class="back" href="#sources">${I('left')}Sources</a>
  <header class="head"><div><h1>${nm_}</h1><p class="lede">${SECTION[s.section][0].replace(/s$/, '')}, routed to ${routeText(s)}. ${s.enabled ? 'Every scan reads it.' : 'Off: the scan skips it.'}</p></div>
    <div class="head-actions">
      <button class="btn${s.enabled ? ' on' : ''}" data-act="src-toggle" data-name="${nm_}" aria-pressed="${s.enabled}">${s.enabled ? `${I('check')}On` : 'Turn on'}</button>
      <button class="btn" data-act="src-probe" data-name="${nm_}" title="Fetch it now as the scan would; nothing on the desk changes">${I('refresh')}Test</button>
      ${s.entry?.careers_url ? `<a class="btn icon" href="${href(s.entry.careers_url)}" target="_blank" rel="noopener noreferrer" aria-label="Open the board" title="Open the board">${I('external')}</a>` : ''}
      <button class="btn icon danger" data-act="src-delete" data-name="${nm_}" aria-label="Remove ${nm_}" title="Remove from portals.yml">${I('trash')}</button>
    </div></header>
  <div class="co-cols">
    <div class="co-main">
      <section class="card"><div class="card-head"><h2>Last scan</h2><span class="aside">${S.scan.scannedAt ? ago(S.scan.scannedAt) : ''}</span></div>${scan}</section>
      <section class="card src-probe"><div class="card-head"><h2>Last test</h2></div>${probe}</section>
      ${s.excluded.length ? `<section class="card"><div class="card-head"><h2>Left out as not open from home</h2><span class="aside num">${s.excluded.length}</span></div><ul class="rows">${s.excluded.map((x) => `<li><span class="grow clip"><a href="${href(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><span class="sub"> ${esc(x.company)}, ${esc(x.location || 'no location')}</span></span><span class="sub clip">${esc(x.applyWhy)}</span></li>`).join('')}</ul></section>` : ''}
      <div class="list">
        <div class="list-head"><span></span><span>On the desk from ${nm_}</span><span class="h-posted">Posted</span><span>Match</span><span class="h-gaps">To learn</span><span></span></div>
        ${jobs.map((j) => rowJob(j)).join('') || '<div class="empty" style="padding:22px 20px">No postings from it on the desk.</div>'}
      </div>
    </div>
    <aside class="card co-about"><div class="card-head"><h2>Settings</h2><span class="aside" id="sf-state">${srcDirty(k, s) ? '<span class="warn">Unsaved</span>' : ''}</span></div>${srcFields('sf', k, srcDraft(k, s))}
      <div class="src-foot"><button class="btn primary" data-act="src-save" data-key="${esc(k)}" data-name="${nm_}">Save</button><button class="btn" data-act="src-probe-draft" data-key="${esc(k)}" title="Fetch with the settings as typed, before saving">Test as typed</button>${srcDirty(k, s) ? `<button class="btn quiet" data-act="src-discard" data-key="${esc(k)}">Discard</button>` : ''}</div>
    </aside>
  </div>`;
}

// The form, for a source's page (prefix sf) and the add sheet (sa). `key` names its draft.
function srcFields(px, key, d) {
  const e = d.entry; const X = S.sources; const k = esc(key);
  const f = (field, extra = '') => `id="${px}-${field}" data-sf="${field}" data-key="${k}"${extra}`;
  const val = (v) => ` value="${esc(v)}"`;
  return `
    <div class="field"><label for="${px}-name">Name</label><input type="text" ${f('name', val(e.name))} placeholder="Acme"></div>
    <div class="field"><label for="${px}-section">Kind</label><select ${f('section')}>${Object.entries(SECTION).map(([v, [l]]) => `<option value="${v}"${d.section === v ? ' selected' : ''}>${l.replace(/s$/, '')}</option>`).join('')}</select></div>
    <div class="field"><label for="${px}-careers_url">Link to the board</label><input type="text" ${f('careers_url', val(e.careers_url))} inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://jobs.ashbyhq.com/acme"></div>
    <div class="field"><label for="${px}-provider">Provider</label><select ${f('provider')}><option value="">Detect from the link</option>${X.providers.map((p) => `<option value="${esc(p)}"${e.provider === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select><span class="sub" id="${px}-route" aria-live="polite"></span></div>
    <label class="check"><input type="checkbox" ${f('enabled')}${e.enabled ? ' checked' : ''}>Scan it</label>
    <details class="src-more"${e.remote_board || e.remote_scope || e.max_pages !== '' || e.fetchDetails || d.extra ? ' open' : ''}><summary>More settings</summary>
      <label class="check"><input type="checkbox" ${f('remote_board')}${e.remote_board ? ' checked' : ''}>Every posting here is remote <span class="faint">(remote_board: an empty location passes)</span></label>
      <label class="check"><input type="checkbox" ${f('fetchDetails')}${e.fetchDetails ? ' checked' : ''}>Read each posting's page <span class="faint">(fetchDetails, where the provider supports it; slower)</span></label>
      <div class="field"><label for="${px}-remote_scope">Remote within <span class="faint">(remote_scope: where a remote row that names no country is remote)</span></label><input type="text" ${f('remote_scope', val(e.remote_scope))} placeholder="Germany"></div>
      <div class="field"><label for="${px}-max_pages">Pages to read <span class="faint">(max_pages)</span></label><input type="text" ${f('max_pages', val(e.max_pages))} inputmode="numeric" placeholder="the provider's default"></div>
      <div class="field"><label for="${px}-extra">Other settings, as YAML <span class="faint">(offices, and anything a provider reads)</span></label><textarea ${f('extra')} spellcheck="false" autocapitalize="off" rows="3" placeholder='offices:&#10;  "Prishtina, Kosovo": [prishtin, kosov]'>${esc(d.extra)}</textarea></div>
    </details>`;
}

function srcInput(t) {
  const { key, sf } = t.dataset; const s = key.startsWith('e:') ? S.sources.entries.find((x) => `e:${x.name}` === key) : null;
  const d = structuredClone(srcDraft(key, s));
  const v = t.type === 'checkbox' ? t.checked : t.value;
  if (sf === 'section') d.section = v; else if (sf === 'extra') d.extra = v; else d.entry[sf] = v;
  srcDrafts.set(key, d);
  const mark = $('#sf-state'); if (mark && key.startsWith('e:')) mark.innerHTML = srcDirty(key, s) ? '<span class="warn">Unsaved</span>' : '';
  if (['careers_url', 'provider', 'extra', 'name'].includes(sf)) { clearTimeout(routeTimer); routeTimer = setTimeout(() => srcRoute(t.id.split('-')[0], key), 450); }
}
// Which provider the form's entry would go to, asked of the server (no network) as the link or provider changes.
async function srcRoute(px, key) {
  const out = $(`#${px}-route`); const d = srcDrafts.get(key); if (!out || !d) return;
  if (!d.entry.careers_url && !d.entry.provider) { out.textContent = ''; return; }
  try {
    const r = await api('/api/action', { method: 'POST', body: JSON.stringify({ type: 'source-route', entry: d.entry, extra: d.extra }) });
    out.className = `sub${r.route.error ? ' warn' : ''}`;
    out.textContent = r.route.error ? (d.entry.provider ? r.route.error : 'No provider recognises this link. Pick one, or use Detect.') : `Goes to ${r.route.provider}${r.route.auto ? ', detected from the link' : ''}.`;
  } catch (e) { out.textContent = e.message; }
}
const srcBody = (key) => { const d = srcDrafts.get(key) || srcForm(S.sources.entries.find((x) => `e:${x.name}` === key)); return { section: d.section, entry: { ...d.entry, max_pages: d.entry.max_pages === '' ? undefined : Number(d.entry.max_pages) }, extra: d.extra }; };
async function srcSave(key, name) {
  const r = await act({ type: 'source-save', ...srcBody(key), ...(name != null ? { name } : {}), base: S.sources.hash });
  if (!r?.state) return null;
  srcDrafts.delete(key);
  toast(name == null ? `Added ${r.name}. The next scan reads it.` : 'Saved. The next scan uses it.');
  if (r.name !== name) location.hash = srcUrl(r.name); else render();
  return r;
}
async function srcDelete(name) {
  const s = S.sources.entries.find((x) => x.name === name); if (!s) return;
  if (!await confirmSheet({ title: `Remove ${name}?`, note: `It comes out of portals.yml and the next scan does not read it.${s.postings.live ? ` Its ${plural(s.postings.live, 'posting')} leave the desk at that scan, except any with an open application.` : ''} A comment written above it in the file stays; tidy it in the YAML editor if you like. To pause it instead, turn it off.`, ok: 'Remove', danger: true })) return;
  const r = await act({ type: 'source-delete', name, base: S.sources.hash });
  if (r?.state) { srcDrafts.delete(`e:${name}`); toast(`Removed ${name}`); location.hash = '#sources'; }
}
function askSource() {
  if (!srcDrafts.has('add')) srcDrafts.set('add', srcForm(null));
  modal(`<form id="sa-form"><h2>Add a source</h2>
    <p class="sheet-note">An employer's own board (Greenhouse, Lever, Ashby, Workable, Personio, …) needs only its link: the provider is detected from it. Not sure what a careers page runs on? Detect reads the page and says.</p>
    ${srcFields('sa', 'add', srcDrafts.get('add'))}
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn" type="button" id="sa-detect" title="Fetch the careers page and look for a known ATS">Detect</button><button class="btn" type="button" id="sa-test" title="Fetch it now as the scan would">Test</button><button class="btn primary" type="submit">Add source</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    const d = () => srcDrafts.get('add');
    $('#sa-detect', box).onclick = () => { const u = d().entry.careers_url.trim(); if (!/^https?:\/\/\S+$/.test(u)) return sheetError(box, 'Paste the careers page link first.', '#sa-careers_url'); closeModal(); act({ type: 'source-detect', url: u }); toast('Detect runs in the log below; open Add source again to carry on', { action: ['Open', askSource] }); };
    $('#sa-test', box).onclick = () => { if (!d().entry.name.trim()) return sheetError(box, 'Give it a name first.', '#sa-name'); act({ type: 'source-probe', ...srcBody('add') }); };
    $('#sa-form', box).onsubmit = async (e) => {
      e.preventDefault();
      if (!d().entry.name.trim()) return sheetError(box, 'Give it a name.', '#sa-name');
      if (S.sources.entries.some((s) => s.name === d().entry.name.trim())) return sheetError(box, 'A source with that name exists already.', '#sa-name');
      const r = await srcSave('add', null); if (r) closeModal();
    };
    srcRoute('sa', 'add'); $('#sa-name', box).focus();
  });
}

// ───────────────────────────── applications ─────────────────────────────
// Follow-up dates, the CV state and the stale flag: the chips a row shows under its interview date.
const EVENT_LABEL = { 'followed-up': 'Followed up', 'interview-set': 'Interview set', 'interview-cleared': 'Interview cleared', 'follow-up-set': 'Follow-up set', 'follow-up-cleared': 'Follow-up cleared', 'next-round': 'Next round' };
const outcomeBtns = (slug, pre) => {
  const id = `${pre}-${esc(slug)}`;
  return `<button class="btn small" data-act="outcome" data-slug="${esc(slug)}" data-outcome="offer">Offer</button><button class="btn small" data-act="outcome" data-slug="${esc(slug)}" data-outcome="rejected">Rejected</button><button class="btn small" data-act="outcome" data-slug="${esc(slug)}" data-outcome="ghosted">Ghosted</button><input type="date" id="${id}" aria-label="Date of the next round"><button class="btn small" data-act="outcome" data-slug="${esc(slug)}" data-outcome="next-round" data-for="${id}">Next round</button>`;
};
const healthChips = (a) => {
  const h = a.health; if (!h) return '';
  const out = []; const acts = [];
  if (h.followUpDue) out.push(`<span class="chip flag" title="${esc(`Follow-up due${isDay(a.followUp) ? ` ${shortDate(a.followUp)}` : ''}. Chase the company or the recruiter`)}">Follow up ${isDay(a.followUp) ? shortDate(a.followUp) : 'due'}</span>`);
  if (h.stale) out.push(`<span class="chip flag" title="Nothing has changed on this application for a while">Stale${h.daysSince != null ? `, ${esc(h.daysSince)} d` : ''}</span>`);
  if (h.ghostSuggested) {
    out.push(`<span class="chip flag" title="No reply for a while. Mark it ghosted if you have heard nothing">No reply${h.daysSinceSent != null ? `, ${esc(h.daysSinceSent)} d` : ''}</span>`);
    acts.push(`<div class="ag-acts"><button class="btn small" data-act="ghost" data-slug="${esc(a.slug)}" data-days="${esc(h.daysSinceSent ?? '')}">Mark ghosted</button></div>`);
  }
  if (h.outcomeDue) {
    out.push(`<span class="chip flag" title="The interview date has passed">Outcome needed${h.outcomeDays != null ? `, ${esc(h.outcomeDays)} d` : ''}</span>`);
    acts.push(`<div class="ag-acts">${outcomeBtns(a.slug, 'oc-round')}</div>`);
  }
  return out.length ? `<div class="app-flags"><div class="chips">${out.join('')}</div>${acts.join('')}</div>` : '';
};
// The desk's agenda (overdue, today, this week) on the Overview, and the calendar feed address.
const AG_ICON = { 'follow-up': 'send', interview: 'calendar', outcome: 'alert', ghost: 'alert' };
const AG_GROUPS = [['overdue', 'Overdue'], ['today', 'Today'], ['week', 'This week']];
const agendaItem = (it) => {
  const a = S.applications.find((x) => x.slug === it.slug);
  const n = daysTo(it.date); const late = Math.abs(n); const days = a?.health?.daysSinceSent;
  const what = it.kind === 'follow-up' ? (n < 0 ? `Follow-up was due ${late} ${late === 1 ? 'day' : 'days'} ago` : n === 0 ? 'Follow-up due today' : `Follow-up due ${until(it.date)}`)
    : it.kind === 'interview' ? `Interview ${until(it.date)}`
      : it.kind === 'outcome' ? `Interview ${shortDate(it.date)} passed: what happened?`
        : `${days != null ? `No reply after ${days} days` : 'No reply yet'}, ghosted?`;
  const id = `ag-${it.kind}-${it.slug}`;
  const actions = it.kind === 'follow-up'
    ? `<input type="date" id="${esc(id)}" aria-label="Next follow-up date, optional" title="Next follow-up date. Left empty, it is a week from now"><button class="btn small" data-act="followed-up" data-slug="${esc(it.slug)}" data-for="${esc(id)}">Followed up</button>`
    : it.kind === 'interview' ? '<button class="btn small" data-act="go" data-go="#learning">Prepare</button>'
      : it.kind === 'outcome' ? outcomeBtns(it.slug, 'ag-round')
        : `<button class="btn small" data-act="ghost" data-slug="${esc(it.slug)}" data-days="${esc(days ?? '')}">Mark ghosted</button>`;
  const tone = it.bucket === 'overdue' ? 'gap' : it.kind === 'interview' ? 'have' : 'learn';
  return `<li class="todo ag-item"><span class="todo-ic ${tone}">${I(AG_ICON[it.kind] || 'alert')}</span><div class="grow"><div class="todo-title">${esc(it.company)} <span class="faint">${esc(it.title)}</span></div><div class="sub">${esc(what)}</div></div><div class="ag-acts">${actions}</div></li>`;
};
const agendaCard = () => {
  const items = S.agenda || [];
  const body = AG_GROUPS.map(([b, label]) => [b, label, items.filter((x) => x.bucket === b)]).filter(([, , xs]) => xs.length)
    .map(([b, label, xs]) => `<h3 class="ag-group${b === 'overdue' ? ' warn' : ''}">${label}</h3><ul class="rows">${xs.map(agendaItem).join('')}</ul>`).join('');
  return `<section class="card agenda">
    <div class="card-head"><h2>Due and upcoming</h2>${items.length ? `<span class="aside num">${items.length}</span>` : ''}</div>
    ${body || `<div class="clear">${I('check')}Nothing due this week.</div>`}
    ${calendarFeed()}
  </section>`;
};
const calendarFeed = (cls = '') => {
  if (!S.icsPath) return '';
  const url = location.origin + S.icsPath;
  return `<div class="feed ${cls}"><div><b>Calendar feed</b> <span class="sub">Google Calendar or Apple Calendar can subscribe to this address.</span></div><div class="with-link"><input type="text" readonly value="${esc(url)}" aria-label="Calendar feed address"><button class="btn small" data-act="copy" data-copy="${esc(url)}">${I('copy')}Copy</button></div></div>`;
};
// The status history of one application, newest first.
const histItem = (e) => `<li><span class="sub num">${shortDate(e.date)}</span>${e.status ? statusPill(e.status) : `<span class="chip">${esc(EVENT_LABEL[e.event] ?? e.event ?? '')}</span>`}${e.note ? `<span class="grow sub">${esc(e.note)}</span>` : ''}</li>`;
const hist = (a) => {
  const h = [...(a.history || [])].reverse().sort((x, y) => (y.date > x.date ? 1 : y.date < x.date ? -1 : 0));
  return h.length ? `<details class="app-hist"><summary>History, ${plural(h.length, 'entry', 'entries')}</summary><ul class="rows">${h.map(histItem).join('')}</ul></details>` : '';
};
// lives in the hash query (#applications?view=board&q=...); a bare #applications falls back to what was last used here.
const AP_DEF = { view: 'board', q: '', status: '', source: '', from: '', to: '', sort: 'activity', dir: 'desc', arch: '' };
const AP_KEYS = Object.keys(AP_DEF);
const AP_SORT_LABEL = { applied: 'Applied date', activity: 'Last activity', company: 'Company' };
const CLOSED = ['accepted', 'declined', 'rejected', 'ghosted', 'withdrawn'];          // statuses that put an application in Archived
const STAGES = ['saved', 'applied', 'screening', 'technical', 'final', 'offer'];     // the open board columns, in order
const EMPTY_COL = { saved: 'No CV saved and waiting.', applied: 'Nothing waiting to hear back.', screening: 'No screening yet.', technical: 'No technical round yet.', final: 'No final round yet.', offer: 'No offer yet.' };
const SOURCE_LABEL = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', linkedin: 'LinkedIn' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CT_FIELDS = ['name', 'role', 'email', 'link'];
let apPop = false; let boardStage = null; let drawerFor = null; let drawerTab = 'overview'; let apReturn = null;
const apDraft = new Map();                                    // slug → contacts being edited and not yet saved
const apSalDraft = new Map();                                 // slug → salary fields being edited and not yet saved
let archOpen = false; try { archOpen = localStorage.getItem('desk-apps-archived') === '1'; } catch { /* private window */ }
const saveArchOpen = () => { try { localStorage.setItem('desk-apps-archived', archOpen ? '1' : '0'); } catch { /* private window */ } };

const archivedOf = (a) => !!(a.archivedView ?? (a.archived || CLOSED.includes(a.status)));
const appDay = (a) => String(a.sent || a.created || '').slice(0, 10);          // the applied date: sent, else created
const actOf = (a) => a.lastActivity || a.updated || a.sent || a.created || '';
const ts = (x) => Date.parse(x) || 0;
const colOf = (a) => (archivedOf(a) ? 'archived' : STAGES.includes(a.status) ? a.status : 'saved');
const srcLabel = (s) => (s ? (Object.hasOwn(SOURCE_LABEL, String(s).toLowerCase()) ? SOURCE_LABEL[String(s).toLowerCase()] : cap(String(s).replace(/[-_]+/g, ' '))) : '');
const sourceChip = (a) => (a.source ? `<span class="chip">${esc(srcLabel(a.source))}</span>` : '');
const sinceAct = (a) => (isDay(actOf(a)) ? until(actOf(a)) : '');
const stamp = (iso) => {
  if (!iso) return '';
  if (!String(iso).includes('T')) return shortDate(iso);
  const d = new Date(iso); return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

// The toolbar state: the hash query when it has one, else the last state used on this desk.
function routeQuery() { return new URLSearchParams(location.hash.split('?')[1] || ''); }
function AP() {
  const qs = routeQuery(); const has = AP_KEYS.some((k) => qs.has(k));
  let src = {};
  if (has) src = Object.fromEntries(qs);
  else { try { src = JSON.parse(localStorage.getItem('desk-apps') || '{}') || {}; } catch { src = {}; } }
  const s = { ...AP_DEF };
  for (const k of AP_KEYS) if (src[k] != null) s[k] = String(src[k]);
  if (!['board', 'table'].includes(s.view)) s.view = 'board';
  if (!Object.hasOwn(AP_SORT_LABEL, s.sort)) s.sort = 'activity';
  if (!['asc', 'desc'].includes(s.dir)) s.dir = 'desc';
  s.from = isDay(s.from) ? s.from.slice(0, 10) : ''; s.to = isDay(s.to) ? s.to.slice(0, 10) : '';
  s.arch = s.arch ? '1' : '';
  return s;
}
function apQuery(s) { const qs = new URLSearchParams(); for (const k of AP_KEYS) if (s[k] && s[k] !== AP_DEF[k]) qs.set(k, s[k]); const t = qs.toString(); return t ? `?${t}` : ''; }
// Replace the query without a hashchange (so typing keeps its place); the redraw keeps the focused field.
function apSet(patch) {
  const next = { ...AP(), ...patch }; const slug = route()[1];
  history.replaceState(null, '', `#applications${slug ? `/${slug}` : ''}${apQuery(next)}`);
  try { localStorage.setItem('desk-apps', JSON.stringify(next)); } catch { /* private window */ }
  render();
}
const openApp = (slug) => { location.hash = `#applications/${slug}${apQuery(AP())}`; };
function closeApp() { apReturn = route()[1] || null; location.hash = `#applications${apQuery(AP())}`; }

function apList(ap) {
  const q = ap.q.trim().toLowerCase();
  const out = S.applications.filter((a) => {
    const day = appDay(a);
    if (ap.status && a.status !== ap.status) return false;
    if (ap.source && a.source !== ap.source) return false;
    if (ap.from && day < ap.from) return false;
    if (ap.to && day > ap.to) return false;
    return !q || [a.company, a.title, a.note, ...(a.log || []).map((l) => l.text)].join('\n').toLowerCase().includes(q);
  });
  const key = { applied: (a) => ts(appDay(a)), activity: (a) => ts(actOf(a)), company: (a) => String(a.company || '').toLowerCase() }[ap.sort];
  const sign = ap.dir === 'asc' ? 1 : -1;
  return out.sort((x, y) => { const p = key(x); const r = key(y); return (p < r ? -1 : p > r ? 1 : 0) * sign; });
}
const apActive = (ap) => [ap.status, ap.source, ap.from, ap.to].filter(Boolean).length;

function viewApplications() {
  const ap = AP();
  const head = '<header class="head"><div><h1>Applications</h1><p class="lede">Each application with the stage it is at, the CV it goes out with and what it asks of you. Move one along the board, open it for dates, contacts and notes. Closed ones wait in Archived.</p></div><button class="btn primary" data-act="app-add">' + I('plus') + 'Add application</button></header>';
  if (!S.applications.length) return `${head}<div class="card ap-first"><div class="empty"><h2>No applications yet</h2><p class="sub">An application starts from a posting. Open one in Jobs and choose Tailor CV: that writes its CV and puts the application here, with its own countdown and notes.</p><div class="ap-go"><a class="btn primary" href="#jobs">Go to Jobs</a></div></div></div>`;
  const list = apList(ap);
  const sources = [...new Set(S.applications.map((a) => a.source).filter(Boolean))].sort();
  return `${head}${toolbar(ap, sources)}${!list.length
    ? '<div class="card ap-none"><div class="empty">Nothing matches these filters.<div class="ap-go"><button class="btn small" data-act="ap-clear">Clear filters</button></div></div></div>'
    : ap.view === 'table' ? table(list, ap) : board(list)}${hearingNote()}`;
}

function toolbar(ap, sources) {
  const n = apActive(ap);
  const view = (v, text, icon) => `<button id="ap-view-${v}" data-act="ap-view" data-view="${v}" aria-pressed="${ap.view === v}" class="${ap.view === v ? 'active' : ''}">${I(icon)}${text}</button>`;
  return `<div class="toolbar ap-bar">
    <div class="search">${I('search')}<input type="search" id="ap-q" value="${esc(ap.q)}" placeholder="Search company, title, notes, log" aria-label="Search applications" autocomplete="off" spellcheck="false"></div>
    <div class="seg" role="group" aria-label="View">${view('board', 'Board', 'grid')}${view('table', 'Table', 'table')}</div>
    ${ap.view === 'table' ? `<button class="btn${ap.arch ? ' on' : ''}" id="ap-arch-btn" data-act="ap-arch" aria-pressed="${!!ap.arch}">${I('archive')}Show archived</button>` : ''}
    <div class="ap-pop-wrap"><button class="btn${n ? ' on' : ''}" id="ap-filter-btn" data-act="ap-filters" aria-expanded="${apPop}" aria-controls="ap-pop">${I('filter')}Filters${n ? ` <span class="num">${n}</span>` : ''}</button>${apPop ? popover(ap, sources) : ''}</div>
    <div class="ap-sort"><label for="ap-sort">Sort</label><select id="ap-sort" data-ap="sort">${Object.entries(AP_SORT_LABEL).map(([k, text]) => `<option value="${k}"${ap.sort === k ? ' selected' : ''}>${text}</option>`).join('')}</select><button class="btn icon" id="ap-dir" data-act="ap-dir" aria-label="${ap.dir === 'asc' ? 'Ascending' : 'Descending'}, switch direction" title="${ap.dir === 'asc' ? 'Ascending' : 'Descending'}">${I(ap.dir === 'asc' ? 'up' : 'down')}</button></div>
  </div>`;
}
function popover(ap, sources) {
  return `<div class="ap-pop" id="ap-pop" role="group" aria-label="Filters">
    <div class="field"><label for="ap-f-status">Status</label><select id="ap-f-status" data-ap="status"><option value="">Any status</option>${S.statuses.map((s) => `<option value="${esc(s)}"${ap.status === s ? ' selected' : ''}>${esc(label(s))}</option>`).join('')}</select></div>
    <div class="field"><label for="ap-f-source">Source</label><select id="ap-f-source" data-ap="source"><option value="">Any source</option>${sources.map((s) => `<option value="${esc(s)}"${ap.source === s ? ' selected' : ''}>${esc(srcLabel(s))}</option>`).join('')}</select></div>
    <fieldset class="ap-range"><legend>Applied between</legend><div class="ap-range-in"><label>From<input type="date" id="ap-f-from" data-ap="from" value="${esc(ap.from)}"></label><label>To<input type="date" id="ap-f-to" data-ap="to" value="${esc(ap.to)}"></label></div></fieldset>
    <div class="sheet-foot"><button class="btn quiet" data-act="ap-clear">Clear filters</button><button class="btn primary" data-act="ap-filters">Done</button></div>
  </div>`;
}

function board(list) {
  const cols = [...STAGES.filter((s) => S.statuses.includes(s)), 'archived'];
  const groups = Object.fromEntries(cols.map((c) => [c, []]));
  for (const a of list) groups[colOf(a)]?.push(a);
  const stage = cols.includes(boardStage) ? boardStage : (cols.find((c) => groups[c].length) || cols[0]);   // the one column a phone shows
  const name = (c) => (c === 'archived' ? 'Archived' : label(c));
  return `<div class="seg ap-stages" role="group" aria-label="Stage">${cols.map((c) => `<button id="ap-stage-${c}" data-act="ap-stage" data-stage="${c}" aria-pressed="${stage === c}" class="${stage === c ? 'active' : ''}">${name(c)} <span class="num n">${groups[c].length}</span></button>`).join('')}</div>
  <div class="ap-board">${cols.map((c) => column(c, groups[c], stage, name(c))).join('')}</div>`;
}
function column(c, items, stage, name) {
  const arch = c === 'archived'; const open = !arch || archOpen;
  return `<section class="ap-col${stage === c ? ' on' : ''}${arch ? ' ap-col-arch' : ''}" data-col="${c}" aria-labelledby="ap-col-${c}">
    <header class="ap-col-head"><h2 id="ap-col-${c}">${name}</h2><span class="num ap-count">${items.length}</span>${arch ? `<button class="btn quiet small" id="ap-arch-toggle" data-act="ap-arch-toggle" aria-expanded="${open}">${open ? 'Hide' : 'Show'}</button>` : ''}</header>
    ${open ? `<div class="ap-col-body">${items.map(card).join('') || `<p class="ap-empty">${arch ? 'Nothing archived.' : esc(EMPTY_COL[c] || '')}</p>`}</div>` : `<p class="ap-empty">${plural(items.length, 'application')} hidden.</p>`}
  </section>`;
}
function card(a) {
  const slug = esc(a.slug); const n = a.committedSkills?.length || 0; const ago = sinceAct(a); const day = appDay(a);
  return `<article class="ap-card" draggable="true" data-card="${slug}" data-open="${slug}" tabindex="0" aria-label="${esc(`${a.company}, ${a.title}`)}">
    <div class="ap-card-top">${sourceChip(a)}${a.archived ? '<span class="chip">Archived</span>' : ''}</div>
    <div class="title ap-card-co">${esc(a.company)}</div>
    <div class="ap-card-title">${esc(a.title)}</div>
    <div class="sub">${isDay(day) ? `${a.sent ? 'Applied' : 'Created'} ${shortDate(day)}` : 'Not sent yet'}${ago ? `, last activity ${ago}` : ''}</div>
    ${isDay(a.interview) ? `<div class="ap-card-iv">${I('calendar')}Interview ${shortDate(a.interview)}, ${until(a.interview)}</div>` : ''}
    ${healthChips(a)}
    <div class="ap-card-foot"><span class="sub">${n ? plural(n, 'committed skill') : 'Nothing to learn'}</span><select id="mv-${slug}" class="ap-move" data-status="${slug}" aria-label="Move ${esc(a.company)} to">${S.statuses.map((s) => `<option value="${esc(s)}"${a.status === s ? ' selected' : ''}>${esc(label(s))}</option>`).join('')}</select></div>
  </article>`;
}

function table(list, ap) {
  const showArch = !!ap.arch || CLOSED.includes(ap.status);
  const rows = list.filter((a) => showArch || !archivedOf(a));
  const th = (key, text) => { const on = ap.sort === key; const dir = on ? (ap.dir === 'asc' ? 'ascending' : 'descending') : 'none'; return `<div class="ap-tcell" role="columnheader" aria-sort="${dir}"><button class="ap-th${on ? ' on' : ''}" id="th-${key}" data-act="ap-sort" data-key="${key}">${text}${on ? I(ap.dir === 'asc' ? 'up' : 'down') : ''}</button></div>`; };
  const plain = (text, c = '') => `<div class="ap-tcell${c}" role="columnheader">${text}</div>`;
  const cell = (lbl, html, c = '') => `<div class="ap-cell${c}" role="cell" data-label="${lbl}">${html}</div>`;
  const dash = '<span class="faint">—</span>';
  const row = (a) => `<div class="ap-tr${archivedOf(a) ? ' is-arch' : ''}" role="row" data-open="${esc(a.slug)}" tabindex="0">
    <div class="ap-cell ap-who" role="cell"><div class="title clip">${esc(a.company)}</div><div class="sub clip">${esc(a.title)}</div>${healthChips(a)}</div>
    ${cell('Source', sourceChip(a) || dash, ' ap-c-src')}
    ${cell('Status', `<select class="st st-${esc(a.status)}" id="st-${esc(a.slug)}" data-status="${esc(a.slug)}" aria-label="Status of the ${esc(a.company)} application">${S.statuses.map((s) => `<option value="${esc(s)}"${a.status === s ? ' selected' : ''}>${esc(label(s))}</option>`).join('')}</select>`)}
    ${cell('Applied', isDay(appDay(a)) ? shortDate(appDay(a)) : dash)}
    ${cell('Last activity', sinceAct(a) || dash)}
    ${cell('Interview', isDay(a.interview) ? `${shortDate(a.interview)}<span class="sub"> ${until(a.interview)}</span>` : dash)}
    ${cell('Follow up', isDay(a.followUp) ? shortDate(a.followUp) : dash, ' ap-c-fu')}
    ${cell('Match', cov(a.coverage))}
  </div>`;
  return `<div class="list ap-table" role="table" aria-label="Applications">
    <div class="ap-tr ap-tr-head" role="row">${th('company', 'Company')}${plain('Source', ' ap-c-src')}${plain('Status')}${th('applied', 'Applied')}${th('activity', 'Last activity')}${plain('Interview')}${plain('Follow up', ' ap-c-fu')}${plain('Match')}</div>
    ${rows.map(row).join('') || `<div class="ap-tr-empty">${showArch ? 'Nothing here.' : 'Only archived applications match. <button class="btn small" data-act="ap-arch">Show archived</button>'}</div>`}
  </div>`;
}

// ── the drawer: one application, Overview / Notes / Activity ──
function paintAppDrawer(slug) {
  const el = $('#appdrawer'); const a = slug ? S.applications.find((x) => x.slug === slug) : null;
  if (!a) {
    el.hidden = true;
    if (apReturn) $(`[data-open="${CSS.escape(apReturn)}"]`)?.focus({ preventScroll: true });   // closed: back to the card or row
    apReturn = null; drawerFor = null; return;
  }
  const fresh = drawerFor !== a.slug; drawerFor = a.slug;
  if (fresh) drawerTab = 'overview';
  keepFocus(el, () => { el.innerHTML = appDrawer(a); });
  el.hidden = false;
  if (fresh) $('#dr-title', el)?.focus({ preventScroll: true });
}
function appDrawer(a) {
  const tabs = [['overview', 'Overview'], ['notes', 'Notes'], ['activity', 'Activity']];
  const body = drawerTab === 'notes' ? notesTab(a) : drawerTab === 'activity' ? activityTab(a) : overviewTab(a);
  return `<header class="insp-head">${statusPill(a.status)}<span class="spacer"></span><button class="btn icon small" data-act="ap-close" id="dr-close" aria-label="Close" title="Close (Esc)">${I('x')}</button></header>
  <div class="insp-body">
    <h2 class="insp-title" id="dr-title" tabindex="-1">${esc(a.company)}</h2>
    <p class="insp-co"><span>${esc(a.title)}</span>${sourceChip(a)}</p>
    <div class="insp-actions">${a.url ? `<a class="btn small" href="${href(a.url)}" target="_blank" rel="noopener noreferrer">${I('external')}Posting</a>` : ''}${a.companyKey ? `<a class="btn small" href="#companies/${esc(a.companyKey)}">${I('building')}Company</a>` : ''}</div>
    <div class="seg ap-dr-tabs" role="group" aria-label="Sections">${tabs.map(([id, text]) => `<button id="dr-tab-${id}" data-act="ap-dr-tab" data-tab="${id}" aria-pressed="${drawerTab === id}" class="${drawerTab === id ? 'active' : ''}">${text}</button>`).join('')}</div>
    ${body}
  </div>`;
}
function overviewTab(a) {
  const s = esc(a.slug); const cv = esc(a.cv || '');
  const sd = apSalDraft.get(a.slug) || { min: a.salary?.min ?? '', max: a.salary?.max ?? '', cur: a.salary?.currency || '', text: a.salary?.text || '' };
  const archNote = a.archived ? 'Archived: out of the open columns and the countdown. Nothing is deleted.'
    : archivedOf(a) ? `It is ${esc(label(a.status).toLowerCase())}, so it sits in Archived. Set an open stage to bring it back.`
      : 'Archiving takes it out of the open columns and the countdown. Nothing is deleted.';
  const archBtn = a.archived ? `<button class="btn" data-act="ap-archive" data-slug="${s}" data-val="0">${I('archive')}Unarchive</button>`
    : archivedOf(a) ? '' : `<button class="btn" data-act="ap-archive" data-slug="${s}" data-val="1">${I('archive')}Archive</button>`;
  const ctRows = apDraft.get(a.slug) || a.contacts || [];
  const ctHtml = ctRows.map((c, i) => `<div class="ap-ct" data-ct-row>${CT_FIELDS.map((f) => `<div class="field"><label for="ct-${s}-${i}-${f}">${cap(f)}</label><input type="${f === 'email' ? 'email' : f === 'link' ? 'url' : 'text'}" id="ct-${s}-${i}-${f}" data-f="${f}" value="${esc(c[f] || '')}" maxlength="${f === 'link' ? 500 : 160}" autocapitalize="off" spellcheck="false"></div>`).join('')}<button class="btn small quiet danger" data-act="ap-ct-del" data-slug="${s}" data-i="${i}">Remove contact</button></div>`).join('');
  const saved = (a.contacts || []).length ? `<ul class="ap-ct-view">${a.contacts.map((c) => `<li><b>${esc(c.name || 'Contact')}</b>${c.role ? `<span class="sub">${esc(c.role)}</span>` : ''}${EMAIL.test(c.email || '') ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}${c.link ? `<a href="${href(c.link)}" target="_blank" rel="noopener noreferrer">${I('external')}Link</a>` : ''}</li>`).join('')}</ul>` : '';
  return `
  <section class="insp-sec"><div class="ap-dr-grid">
    <div class="field"><label for="dr-st-${s}">Status</label><select id="dr-st-${s}" class="st st-${esc(a.status)}" data-status="${s}">${S.statuses.map((x) => `<option value="${esc(x)}"${a.status === x ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}</select></div>
    <div class="field"><label for="dr-iv-${s}">Interview</label><input type="date" id="dr-iv-${s}" data-interview="${s}" value="${esc(a.interview || '')}"></div>
    <div class="field"><label for="dr-fu-${s}">Follow up</label><input type="date" id="dr-fu-${s}" data-followup="${s}" value="${esc(a.followUp || '')}"></div>
  </div>${healthChips(a)}</section>
  <section class="insp-sec"><h3>CV</h3>
    <p>${a.file ? `<a href="#cvs/${cv}">${cv}.tex</a>${a.cvState?.state === 'shared' ? ' <span class="warn">shared, not written for this posting</span>' : ''}${a.cvState?.state === 'untailored' ? ' <span class="warn">not tailored to this posting yet</span>' : ''}` : '<span class="warn">No CV attached</span>'}</p>
    <div class="insp-actions">${a.file?.hasPdf ? `<a class="btn small" href="/pdf/${cv}.pdf" target="_blank" rel="noopener">${I('external')}Built PDF</a>` : ''}${a.pdf ? `<a class="btn small" href="/pdf/${esc(a.pdf)}" target="_blank" rel="noopener" title="The PDF as it was sent${a.sent ? ` on ${esc(a.sent)}` : ''}">${I('external')}Sent PDF</a>` : ''}${a.file ? `<a class="btn small" href="#cvs/${cv}">${I('pencil')}Edit CV</a>` : ''}<button class="btn small" data-act="app-cv" data-slug="${s}">${a.file ? 'Change CV' : 'Choose a CV'}</button></div>
  </section>
  <section class="insp-sec"><h3>Salary</h3>
    <div class="ap-sal">
      <div class="field"><label for="sal-min-${s}">Min</label><input type="number" id="sal-min-${s}" min="0" step="1" inputmode="numeric" value="${esc(sd.min)}"></div>
      <div class="field"><label for="sal-max-${s}">Max</label><input type="number" id="sal-max-${s}" min="0" step="1" inputmode="numeric" value="${esc(sd.max)}"></div>
      <div class="field"><label for="sal-cur-${s}">Currency</label><input type="text" id="sal-cur-${s}" maxlength="3" value="${esc(sd.cur)}" placeholder="EUR" autocapitalize="characters" spellcheck="false"></div>
      <div class="field"><label for="sal-text-${s}">Details</label><input type="text" id="sal-text-${s}" maxlength="200" value="${esc(sd.text)}" placeholder="Bonus, equity, range not stated"></div>
    </div>
    <div class="insp-actions"><button class="btn small" data-act="ap-salary" data-slug="${s}">Save salary</button></div>
  </section>
  <section class="insp-sec"><h3>Contacts</h3>
    ${saved}
    <div id="ct-list-${s}">${ctHtml || '<p class="sub">No contacts yet.</p>'}</div>
    <div class="insp-actions"><button class="btn small" data-act="ap-ct-add" data-slug="${s}">${I('plus')}Add contact</button><button class="btn small primary" data-act="ap-ct-save" data-slug="${s}">Save contacts</button></div>
  </section>
  <section class="insp-sec"><h3>Committed to learn</h3>
    <div class="chips">${a.committedSkills.map(packChip).join('') || '<span class="faint small">Nothing: you have it all</span>'}</div>
    ${hearingCount(a)}
    ${a.unlistedSkills?.length ? `<p class="sub" title="The posting names these and you lack them, but the CV this application goes out with does not list them">Also asked for, not on this CV: ${esc(a.unlistedSkills.map((x) => nm(x.name)).join(', '))}</p>` : ''}
  </section>
  <section class="insp-sec"><h3>${a.archivedView ? 'Archived' : 'Archive'}</h3>
    <p class="sub">${archNote}</p>
    <div class="insp-actions">${archBtn}${a.archivedView ? `<button class="btn danger" data-act="app-delete" data-slug="${s}">${I('trash')}Delete permanently</button>` : ''}</div>
  </section>`;
}
function notesTab(a) {
  const s = esc(a.slug);
  const log = [...(a.log || [])].sort((x, y) => ts(y.at) - ts(x.at));
  return `<section class="insp-sec"><h3><label for="dr-note-${s}">Note</label></h3>
    <textarea id="dr-note-${s}" data-ap-note="${s}" maxlength="2000" rows="6" placeholder="Who you spoke to, what they asked, what is left to do">${esc(a.note || '')}</textarea>
    <p class="sub">Saved when you leave the box.</p>
  </section>
  <section class="insp-sec"><h3><label for="dr-log-${s}">Log</label></h3>
    <div class="ap-log-add"><input type="text" id="dr-log-${s}" data-ap-log="${s}" maxlength="1000" placeholder="A call, a reply, a date they gave you"><button class="btn small" data-act="ap-log-add" data-slug="${s}">Add</button></div>
    ${log.length ? `<ul class="ap-log">${log.map((l) => `<li><div class="sub">${stamp(l.at)}</div><button class="btn quiet small icon" data-act="ap-log-del" data-slug="${s}" data-at="${esc(l.at)}" aria-label="Remove this entry" title="Remove">${I('x')}</button><p>${esc(l.text)}</p></li>`).join('')}</ul>` : '<p class="sub">No entries yet.</p>'}
  </section>`;
}
function activityTab(a) {
  // Applications from before the history was kept show what the record does say: created, sent, last change.
  const hist = Array.isArray(a.history) && a.history.length ? a.history
    : [{ status: 'saved', at: a.created }, { status: 'applied', at: a.sent }, { status: a.status, at: a.updated }];
  const items = [
    ...hist.filter((h) => h && h.at).map((h) => ({ kind: 'status', at: h.at, status: h.status })),
    ...(a.log || []).filter((l) => l && l.at).map((l) => ({ kind: 'log', at: l.at, text: l.text })),
  ].sort((x, y) => ts(x.at) - ts(y.at));
  if (!items.length) return '<section class="insp-sec"><p class="sub">Nothing recorded yet.</p></section>';
  return `<section class="insp-sec"><ol class="ap-tl">${items.map((x) => (x.kind === 'status'
    ? `<li><span class="ap-dot ${esc(x.status)}"></span><div><div class="title">${esc(label(x.status))}</div><time class="sub">${stamp(x.at)}</time></div></li>`
    : `<li><span class="ap-dot"></span><div><div class="sub">Note</div><time class="sub">${stamp(x.at)}</time><p>${esc(x.text)}</p></div></li>`)).join('')}</ol></section>`;
}

// ── saving from the drawer ──
const saveNote = (slug, text) => { const a = S.applications.find((x) => x.slug === slug); if (a && (a.note || '') !== text) act({ type: 'app-edit', slug, note: text }); };
async function addLog(slug) {
  const text = $(`#dr-log-${slug}`)?.value.trim();
  if (!text) return toast('Write the entry first', { error: true });
  const r = await act({ type: 'app-edit', slug, addLog: text });
  if (r?.state) { const t = $(`#dr-log-${slug}`); if (t) t.value = ''; }   // the redraw put the typed text back; the entry is saved
}
const readSalary = (slug) => ({ min: $(`#sal-min-${slug}`)?.value ?? '', max: $(`#sal-max-${slug}`)?.value ?? '', cur: $(`#sal-cur-${slug}`)?.value ?? '', text: $(`#sal-text-${slug}`)?.value ?? '' });
async function saveSalary(slug) {
  const { min: a0, max: b0, cur, text } = readSalary(slug);
  const num = (x) => (x === '' ? null : Number(x));
  const min = num(a0); const max = num(b0);
  if ((min != null && !(min >= 0)) || (max != null && !(max >= 0))) return toast('A salary is a number, zero or more', { error: true });
  if (min != null && max != null && min > max) return toast('The minimum is above the maximum', { error: true });
  const r = await act({ type: 'app-edit', slug, salary: { min, max, currency: cur.trim().toUpperCase().slice(0, 3), text: text.trim() } });
  if (r?.state) { apSalDraft.delete(slug); render(); }
}
// The contacts being edited, read from the inputs (a redraw would otherwise drop what was typed).
function readContacts(slug) {
  return $$(`#ct-list-${slug} [data-ct-row]`).map((row) => Object.fromEntries(CT_FIELDS.map((f) => [f, $(`[data-f="${f}"]`, row).value.trim()])));
}
async function saveContacts(slug) {
  const rows = readContacts(slug).filter((c) => CT_FIELDS.some((f) => c[f]));
  const bad = rows.find((c) => (c.email && !EMAIL.test(c.email)) || (c.link && !/^https?:\/\/\S+$/i.test(c.link)));
  if (bad) return toast(`${bad.name || 'A contact'}: the email or the link is not valid`, { error: true });
  const r = await act({ type: 'app-edit', slug, contacts: rows });
  if (r?.state) { apDraft.delete(slug); render(); }
}

// ── moving an application between columns ──
async function moveApp(slug, status) {
  const a = S.applications.find((x) => x.slug === slug); if (!a || a.status === status) return;
  if (a.archived && !CLOSED.includes(status)) { const r = await act({ type: 'app-archive', slug, archived: false }); if (!r) return; }   // an open stage brings it back
  act({ type: 'track', slug, status });   // a refused move (a sent PDF that cannot be frozen, say) is toasted by act()
}
function dropOn(slug, col) {
  const a = S.applications.find((x) => x.slug === slug); if (!a) return;
  if (col === 'archived') { if (!archivedOf(a)) askArchiveAs(slug); return; }
  moveApp(slug, col);
}
function askArchiveAs(slug) {
  const a = S.applications.find((x) => x.slug === slug); if (!a) return;
  let end = CLOSED[0];
  modal(`<form id="aa-form"><h2>Archive the ${esc(a.company)} application?</h2>
    <p class="sheet-note">How did it end? It leaves the open columns and the countdown. Nothing is deleted.</p>
    <div class="seg sheet-seg" role="group" aria-label="How it ended">${CLOSED.map((x) => `<button type="button" data-end="${x}" class="${x === end ? 'active' : ''}" aria-pressed="${x === end}">${cap(x)}</button>`).join('')}</div>
    <div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Archive</button></div></form>`, (box) => {
    $$('[data-end]', box).forEach((b) => {
      b.onclick = () => { end = b.dataset.end; $$('[data-end]', box).forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); }); };
    });
    $('#m-cancel', box).onclick = closeModal;
    $('#aa-form', box).onsubmit = (e) => { e.preventDefault(); closeModal(); act({ type: 'track', slug, status: end }); };
    $('[data-end].active', box).focus();
  });
}
// Drag a card onto a column. The card's Move to select does the same from the keyboard and on a phone.
document.addEventListener('dragstart', (e) => { const c = e.target.closest?.('[data-card]'); if (!c) return; e.dataTransfer.setData('text/plain', c.dataset.card); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
document.addEventListener('dragend', () => { $$('.ap-card.dragging').forEach((c) => c.classList.remove('dragging')); $$('.ap-col.over').forEach((c) => c.classList.remove('over')); });
document.addEventListener('dragover', (e) => {
  const col = e.target.closest?.('[data-col]'); if (!col || !e.dataTransfer || ![...e.dataTransfer.types].includes('text/plain')) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  $$('.ap-col.over').forEach((c) => { if (c !== col) c.classList.remove('over'); }); col.classList.add('over');
});
document.addEventListener('dragleave', (e) => { const col = e.target.closest?.('[data-col]'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
document.addEventListener('drop', (e) => {
  const col = e.target.closest?.('[data-col]'); if (!col || !e.dataTransfer) return;
  e.preventDefault(); $$('.ap-col.over').forEach((c) => c.classList.remove('over'));
  dropOn(e.dataTransfer.getData('text/plain'), col.dataset.col);
});

// The details an application was recorded with, compact: channel, salary, terms, contact, note.
const CHANNEL = { linkedin: 'LinkedIn', email: 'Email', referral: 'Referral', 'company-site': 'Company site', other: 'Other' };
function contactTag(c) {
  const name = esc(c.name || c.link); const link = String(c.link || '');
  if (/^https:\/\/\S+$/i.test(link)) return `<a href="${href(link)}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(link)) return `<a href="mailto:${esc(link)}">${name}</a>`;
  return name;
}
function appFacts(a) {
  const c = a.contact || {};
  const parts = [a.channel ? esc(CHANNEL[a.channel] || a.channel) : '', a.salary ? esc(a.salary) : '', a.terms ? esc(a.terms) : '', c.name || c.link ? contactTag(c) : '', a.note ? `<span class="clip" title="${esc(a.note)}">${esc(short(a.note, 70))}</span>` : ''].filter(Boolean);
  return parts.length ? `<div class="sub app-facts">${parts.join(' · ')}</div>` : '';
}

// One form for adding an application and for editing one. Applied or saved is chosen on add only (app-edit does not
// change status). It calls the server itself so an error stays in the sheet, where the form can be fixed.
const todayISO = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
const validDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= '2000-01-01' && s <= '2100-12-31';
function askApplication(app = null) {
  const edit = !!app; const c = app?.contact || {}; const v = (x) => esc(x ?? '');
  let st = 'applied';
  const chOpts = (edit && !app.channel ? '<option value="" selected>Not recorded</option>' : '')
    + Object.entries(CHANNEL).map(([k, l]) => `<option value="${k}"${(edit ? app.channel === k : k === 'linkedin') ? ' selected' : ''}>${l}</option>`).join('');
  const dateVal = edit ? (isDay(app.sent) ? app.sent.slice(0, 10) : '') : todayISO();
  const more = edit && (app.salary || app.terms || c.name || c.link || app.note);
  modal(`<form id="af-form" novalidate><h2>${edit ? 'Edit application' : 'Add application'}</h2>
    ${edit ? '' : '<div class="seg sheet-seg" role="group" aria-label="Applied or saved"><button type="button" data-st="applied" aria-pressed="true">Applied</button><button type="button" data-st="saved" aria-pressed="false">Saved for later</button></div>'}
    <div class="form-row">
      <div class="field"><label for="af-company">Company <span class="req" aria-hidden="true">*</span></label><input type="text" id="af-company" value="${v(app?.company)}" required aria-required="true" autocomplete="off"></div>
      <div class="field"><label for="af-title">Title <span class="req" aria-hidden="true">*</span></label><input type="text" id="af-title" value="${v(app?.title)}" required aria-required="true" autocomplete="off"></div>
    </div>
    <div class="form-row">
      <div class="field"><label for="af-channel">Where applied</label><select id="af-channel">${chOpts}</select></div>
      <div class="field"><label for="af-date">Date applied</label><input type="date" id="af-date" value="${v(dateVal)}"></div>
    </div>
    <div class="field"><label for="af-url">Link to the posting <span class="faint">(optional)</span></label><input type="text" id="af-url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://" value="${v(app?.url)}"></div>
    <details class="form-more"${more ? ' open' : ''}><summary>More details</summary>
      <div class="field"><label for="af-salary">Salary range <span class="faint">(optional)</span></label><input type="text" id="af-salary" placeholder="e.g. €50–60k" value="${v(app?.salary)}"></div>
      <div class="field"><label for="af-terms">Location or remote terms <span class="faint">(optional)</span></label><input type="text" id="af-terms" placeholder="e.g. Remote, EU time zones" value="${v(app?.terms)}"></div>
      <div class="form-row">
        <div class="field"><label for="af-contact">Contact name <span class="faint">(optional)</span></label><input type="text" id="af-contact" value="${v(c.name)}"></div>
        <div class="field"><label for="af-contact-link">Contact email or LinkedIn <span class="faint">(optional)</span></label><input type="text" id="af-contact-link" autocapitalize="off" spellcheck="false" value="${v(c.link)}"></div>
      </div>
      <div class="field"><label for="af-note">Notes <span class="faint">(optional)</span></label><textarea id="af-note">${v(app?.note)}</textarea></div>
    </details>
    ${edit ? '' : `<label class="check"><input type="checkbox" id="af-master"${S.master?.exists ? ' checked' : ''}> Attach the master CV</label>
    ${S.master?.exists ? '' : '<p class="sheet-note warn">No master CV uploaded yet. <a href="#cvs" id="af-cvs">Upload it on the CVs tab</a>, or untick this to record without one.</p>'}`}
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit" id="af-ok">${edit ? 'Save changes' : 'Add application'}</button></div></form>`, (box) => {
    const q = (id) => $(id, box); const txt = (id) => q(id).value.trim();
    const paint = () => $$('[data-st]', box).forEach((b) => { const on = b.dataset.st === st; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    $$('[data-st]', box).forEach((b) => { b.onclick = () => { st = b.dataset.st; paint(); }; });
    paint();
    $('#m-cancel', box).onclick = closeModal;
    const cvLink = $('#af-cvs', box); if (cvLink) cvLink.onclick = () => closeModal();
    $('#af-form', box).onsubmit = async (e) => {
      e.preventDefault(); const ok = q('#af-ok'); if (ok.disabled) return;
      const company = txt('#af-company'); const title = txt('#af-title'); const url = txt('#af-url'); const date = q('#af-date').value;
      if (!company) return sheetError(box, 'Give the company name.', '#af-company');
      if (!title) return sheetError(box, 'Give the job title.', '#af-title');
      if (url && !/^https?:\/\/\S+$/i.test(url)) return sheetError(box, 'The link has to start with https:// (or http://).', '#af-url');
      if (date && !validDay(date)) return sheetError(box, 'That date is not a real one. Pick it again.', '#af-date');
      if (!edit && st === 'applied' && !date) return sheetError(box, 'Give the date you applied, or save it for later.', '#af-date');
      const f = { company, title, url, channel: q('#af-channel').value, salary: txt('#af-salary'), terms: txt('#af-terms'), contactName: txt('#af-contact'), contactLink: txt('#af-contact-link'), note: q('#af-note').value.trim() };
      const body = edit ? { type: 'app-edit', slug: app.slug, ...f, sent: date }   // an empty field clears what was stored
        : { type: 'app-add', ...Object.fromEntries(Object.entries({ ...f, date, status: st }).filter(([, x]) => x !== '')), attachMaster: q('#af-master').checked };
      const label = ok.textContent; ok.disabled = true; ok.textContent = edit ? 'Saving…' : 'Adding…';
      try {
        const r = await api('/api/action', { method: 'POST', body: JSON.stringify(body) });
        closeModal();
        if (r.state) { S = r.state; render(); } else await load();
        toast(edit ? 'Saved' : `Added ${company}`);
      } catch (err) { ok.disabled = false; ok.textContent = label; sheetError(box, err.message); }
    };
    q('#af-company').focus();
  });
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

// ───────────────────────────── CVs ─────────────────────────────
const cvDirty = (slug) => { const d = docs.get(slug); return !!d && d.draft !== d.text; };
function viewCvs(arg) {
  const files = S.files; const has = (s) => files.some((f) => f.slug === s);
  cvSel = has(arg) ? arg : has(cvSel) ? cvSel : (files[0]?.slug || null);
  const f = files.find((x) => x.slug === cvSel);
  return `
  <header class="head"><div><h1>CVs</h1><p class="lede">The master CV every application goes out with, and the LaTeX files of tailored ones. Edit the summary, cut blocks, build, read the PDF.</p></div></header>
  <section class="card master-cv">
    <div class="card-head"><h2>Master CV</h2><span class="aside">${S.master?.exists ? 'Used by every application' : ''}</span></div>
    <p class="sub">${S.master?.exists ? `master-cv.pdf, updated ${shortDate(S.master.updated)}, ${Math.max(1, Math.round(S.master.size / 1024))} KB` : 'No master CV uploaded yet'}</p>
    <div class="insp-actions">
      ${S.master?.exists ? `<a class="btn" href="/pdf/master.pdf" target="_blank" rel="noopener">${I('external')}View / download</a>` : ''}
      <button class="btn primary" data-act="master-upload">Upload / replace PDF</button>
      <input type="file" id="master-file" accept="application/pdf" hidden>
    </div>
  </section>
  ${files.length ? `<nav class="doc-tabs" aria-label="Application files">${files.map((x) => `<a href="#cvs/${esc(x.slug)}" class="doc-tab${x.slug === cvSel ? ' active' : ''}" data-doc="${esc(x.slug)}" title="${x.hasPdf ? `PDF built ${ago(x.pdfUpdated)}` : 'No PDF yet'}"><span class="dot${cvDirty(x.slug) ? ' dirty' : x.hasPdf ? ' pdf' : ''}"></span>${esc(x.slug)}</a>`).join('')}</nav>` : '<div class="card"><div class="empty">No tailored CVs yet. Tailor one for a posting in Jobs, or apply with the master CV.</div></div>'}
  ${f ? `<section class="cv">
    <div class="cv-bar">
      <div class="cv-id"><span class="cv-name">${esc(f.slug)}.tex</span><span class="cv-state" id="cv-state"></span><span class="cv-used">${f.usedBy.length ? `Goes out to ${esc(usedBy(f).join(', '))}` : 'No application uses it'}</span></div>
      <div class="seg cv-panes" role="group" aria-label="Pane">${[['editor', 'Editor'], ['pdf', 'PDF']].map(([p, l]) => `<button class="${cvPane === p ? 'active' : ''}" data-act="cv-pane" data-pane="${p}">${l}</button>`).join('')}</div>
      <button class="btn" id="cv-save" data-act="cv-save" title="Ctrl or ⌘ S">Save</button>
      <button class="btn primary" data-act="cv-build" title="Ctrl or ⌘ Enter">Save and build</button>
      ${f.hasPdf ? `<a class="btn icon" href="/pdf/${esc(f.slug)}.pdf" target="_blank" aria-label="Open the PDF in a new tab" title="Open the PDF in a new tab">${I('external')}</a>` : ''}
      <button class="btn icon" data-act="cv-copy" aria-label="Duplicate this CV" title="Duplicate this CV">${I('copy')}</button>
      <button class="btn icon danger" data-act="cv-delete" aria-label="Delete this CV" title="Delete this CV">${I('trash')}</button>
    </div>
    <div class="cv-split" data-pane="${cvPane}">
      <textarea id="cv-tex" data-doc="${esc(f.slug)}" spellcheck="false" autocapitalize="off" aria-label="LaTeX source of ${esc(f.slug)}" disabled></textarea>
      <div class="cv-out">${f.hasPdf ? `<iframe src="/pdf/${esc(f.slug)}.pdf?v=${encodeURIComponent(f.pdfUpdated || '')}#toolbar=0&view=FitH" title="PDF of ${esc(f.slug)}"></iframe>` : '<div class="empty">No PDF yet. Save and build to make one.</div>'}</div>
    </div>
  </section>` : ''}`;
}
// The textarea is filled from the session's copy, not from markup: what was typed outlives a redraw.
function fillCv() {
  const ta = $('#cv-tex'); const d = docs.get(cvSel); if (!ta) return;
  if (d) { ta.value = d.draft; ta.disabled = false; } else ta.placeholder = 'Loading';
  cvMark();
  const strip = $('.doc-tabs'); const on = $('.doc-tab.active');   // a redraw scrolls the strip back; bring the open file into view
  if (strip && on) strip.scrollLeft += on.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - on.offsetWidth) / 2;
}
function cvMark() {
  const f = S.files.find((x) => x.slug === cvSel); const d = docs.get(cvSel); const st = $('#cv-state'); if (!f || !st) return;
  const dirty = cvDirty(cvSel);
  st.textContent = dirty ? 'Unsaved changes' : d?.saved ? `Saved ${ago(d.saved)}` : `Edited ${ago(f.updated)}`;
  st.classList.toggle('dirty', dirty);
  $('#cv-save').disabled = !dirty;
  const dot = $(`.doc-tab[data-doc="${cvSel}"] .dot`); if (dot) dot.className = `dot${dirty ? ' dirty' : f.hasPdf ? ' pdf' : ''}`;
}
async function loadCv() {
  const slug = cvSel; const f = S.files.find((x) => x.slug === slug); const d = docs.get(slug);
  if (!f || (d && (d.mtime === f.updated || d.draft !== d.text))) return;   // read already, or being edited: the typed text wins until it is saved
  try {
    const r = await api(`/api/tex?slug=${encodeURIComponent(slug)}`);
    docs.set(slug, { text: r.text, draft: r.text, hash: r.hash, mtime: f.updated, saved: d?.saved });
    const ta = $('#cv-tex');
    if (ta && cvSel === slug) { if (!d || ta.value !== r.text) ta.value = r.text; ta.disabled = false; cvMark(); }
  } catch (e) { toast(e.message, { error: true }); const ta = $('#cv-tex'); if (ta && cvSel === slug) ta.placeholder = 'Could not read this file. Select it again to retry.'; }
}
async function cvSave() {
  const slug = cvSel; const d = docs.get(slug); if (!d) return false;
  const body = d.draft;
  const r = await putChecked(`/api/tex?slug=${encodeURIComponent(slug)}`, body, d, `${slug}.tex`); if (!r) return false;
  d.text = body; d.hash = r.hash; d.saved = new Date().toISOString(); cvMark();
  return true;
}
// A save names the version it was typed over (x-base). When the file changed since (Claude edited it through
// the desk's MCP endpoint, or another tab saved), the server refuses, and the choice is the user's.
async function putChecked(url, body, d, name) {
  const put = (base) => api(url, { method: 'PUT', headers: { 'content-type': 'text/plain', ...(base ? { 'x-base': base } : {}) }, body });
  try { return await put(d.hash); } catch (e) {
    if (e.status !== 409 || !e.body?.conflict) throw e;
    const ok = await confirmSheet({ title: `${name} changed since you opened it`, note: 'It was saved from somewhere else after you loaded it, perhaps by Claude through the desk. Overwrite that version with what is on your screen, or cancel to keep yours unsaved and copy out what you need first.', ok: 'Overwrite', danger: true });
    return ok ? put(null) : null;
  }
}
async function cvDelete() {
  const f = S.files.find((x) => x.slug === cvSel); if (!f) return;
  const n = f.usedBy.length; const who = usedBy(f).join(', ');
  const note = `The file and the PDF built from it are removed${cvDirty(f.slug) ? ', along with your unsaved changes' : ''}. ${n ? `${who} ${n === 1 ? 'goes' : 'go'} out with it: ${n === 1 ? 'that application stays' : 'those applications stay'} on the list with no CV attached. A PDF that was already sent is kept.` : 'No application uses it.'}`;
  if (!await confirmSheet({ title: `Delete ${f.slug}.tex?`, note, ok: 'Delete', danger: true })) return;
  const r = await act({ type: 'cv-delete', slug: f.slug });
  if (!r?.state) return;
  docs.delete(f.slug); toast(`Deleted ${f.slug}.tex`);
  if (location.hash !== '#cvs') location.hash = '#cvs';
}
function askCopy() {
  const f = S.files.find((x) => x.slug === cvSel); if (!f) return;
  const has = (n) => S.files.some((x) => x.slug === n);
  modal(`<form id="cc-form"><h2>Duplicate ${esc(f.slug)}.tex</h2>
    <p class="sheet-note">A copy to rework for another posting. No application uses it until you pick it for one.</p>
    <div class="field"><label for="cc-name">Name of the copy, saved as cv/applications/&lt;name&gt;.tex</label><input type="text" id="cc-name" value="${esc(freeName(f.slug, has))}" autocapitalize="off" spellcheck="false"></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Duplicate</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#cc-form', box).onsubmit = async (e) => {
      e.preventDefault(); const to = $('#cc-name', box).value.trim();
      if (!NAME.test(to)) return sheetError(box, 'Lowercase letters, digits and dashes only.', '#cc-name');
      if (has(to)) return sheetError(box, `A CV named ${to}.tex already exists.`, '#cc-name');
      closeModal();
      try { if (cvDirty(f.slug)) await cvSave(); } catch (err) { return toast(err.message, { error: true }); }   // the copy is of what is on the page, so that is saved first
      const r = await act({ type: 'cv-copy', from: f.slug, to });
      if (r?.state) location.hash = `#cvs/${to}`;
    };
    $('#cc-name', box).select();
  });
}
async function cvBuild() { try { if (!docs.get(cvSel)) return toast('This file has not loaded yet'); if (!cvDirty(cvSel) || await cvSave()) await act({ type: 'build', slug: cvSel }); } catch (e) { toast(e.message, { error: true }); } }
// The master CV is a PDF the desk keeps as is: upload replaces it, and every application without a tailored CV goes out with it.
async function uploadMaster(input) {
  const file = input.files?.[0]; input.value = '';
  if (!file) return;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return toast('The master CV must be a PDF', { error: true });
  try {
    await api('/api/master-cv', { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: file });
    toast('Master CV uploaded'); await load();
  } catch (e) { toast(e.message, { error: true }); }
}

// ───────────────────────────── profile ─────────────────────────────
const PF_ABOUT = {
  profile: 'Who you are, for every script: contact, work history (each role points at its block and lists the skills it is evidence for), projects, education, languages. tailor.mjs builds each CV from it.',
  block: 'A shared CV block. Bullets are \\tb{skill-ids}{text}: the ids say which postings a bullet answers, and tailor keeps the bullets that carry the most of them. A block is evidence on every CV that inputs it, so it says only what is true.',
  readonly: 'Generated from skills.yml by render-skills.mjs: the skills you have, with evidence. A skill reaches it only through promote.mjs.',
  portals: 'What the scan reads: job boards (one feed, many employers) and company boards (one employer\'s ATS). The Sources tab edits one entry at a time and keeps these comments; edit here for anything else. A save is checked: valid YAML, one name per entry, a known provider.',
  filters: 'The scan\'s pre-filters and Apply rules: which titles, places and phrases a posting from any source must pass. The Sources tab shows how many each source loses to each filter. Claude can propose changes here but not save them.',
};
const pfFile = () => (S.profileFiles || []).find((x) => x.path === pfSel);
const pfDirty = (p) => cvDirty(`p:${p}`);
function viewProfile(arg) {
  const files = S.profileFiles || []; const has = (p) => files.some((f) => f.path === p);
  let want = null; try { want = arg ? decodeURIComponent(arg) : null; } catch { /* a mangled link opens the first file */ }
  pfSel = has(want) ? want : has(pfSel) ? pfSel : (files[0]?.path || null);
  const f = pfFile(); let group = null;
  const tabs = files.map((x) => {
    const head = x.group !== group && x.group !== 'Profile' ? `<span class="doc-group">${esc(x.group)}</span>` : ''; group = x.group;
    return `${head}<a href="#profile/${encodeURIComponent(x.path)}" class="doc-tab${x.path === pfSel ? ' active' : ''}" data-pf="${esc(x.path)}" title="${esc(x.path)}"><span class="dot${pfDirty(x.path) ? ' dirty' : ''}"></span>${esc(x.label)}</a>`;
  }).join('');
  const notes = pfNotes.get(pfSel) || [];
  const ro = f?.kind === 'readonly';
  const own = f?.kind === 'block' && f.inputBy.length ? S.files.map((x) => x.slug).filter((s) => !f.inputBy.includes(s)) : [];
  return `
  <header class="head"><div><h1>Profile</h1><p class="lede">What every CV is assembled from: profile.yml and the shared blocks. Each save is checked first. Claude edits the same files through the desk.</p></div><button class="btn" data-act="pf-new">${I('plus')}New block</button></header>
  <nav class="doc-tabs" aria-label="Profile files">${tabs}</nav>
  ${f ? `<section class="cv">
    <div class="cv-bar">
      <div class="cv-id"><span class="cv-name">${esc(f.path)}</span><span class="cv-state" id="pf-state"></span></div>
      <div class="seg cv-panes" role="group" aria-label="Pane">${[['editor', 'Editor'], ['pdf', 'About']].map(([p, l]) => `<button class="${pfPane === p ? 'active' : ''}" data-act="pf-pane" data-pane="${p}">${l}</button>`).join('')}</div>
      ${ro ? '<span class="cv-state">Read-only</span>' : '<button class="btn primary" id="pf-save" data-act="pf-save" title="Ctrl or ⌘ S">Save</button>'}
    </div>
    <div class="cv-split" data-pane="${pfPane}">
      <textarea id="pf-text" spellcheck="false" autocapitalize="off" aria-label="${esc(f.path)}" disabled${ro ? ' readonly' : ''}></textarea>
      <div class="cv-out pf-about">
        <p>${esc(PF_ABOUT[f.kind] || '')}</p>
        ${f.kind === 'block' ? `<h3>Where it prints</h3>
          <p>${f.entry ? `In profile.yml as <b>${esc(f.entry)}</b>.` : `<span class="warn">No profile.yml entry points at it yet.</span> Add it under history or projects with <code>block: ${esc(f.path.replace(/^cv\//, ''))}</code>.`}</p>
          <p>${f.inputBy.length ? `Input by ${f.inputBy.map((s) => `<a href="#cvs/${esc(s)}">${esc(s)}</a>`).join(', ')}. Rebuild those to see the change.` : 'No application CV inputs it today.'}</p>
          ${own.length ? `<p class="faint">These carry their own text instead and do not change: ${own.map(esc).join(', ')}.</p>` : ''}` : ''}
        ${notes.length ? `<h3>From the last save</h3><ul class="pf-notes">${notes.map((n) => `<li>${I('alert')}<span>${esc(n)}</span></li>`).join('')}</ul>` : ''}
      </div>
    </div>
  </section>` : '<div class="card"><div class="empty">No profile files on this desk.</div></div>'}`;
}
function fillPf() {
  const ta = $('#pf-text'); const d = docs.get(`p:${pfSel}`); if (!ta) return;
  if (d) { ta.value = d.draft; ta.disabled = false; } else ta.placeholder = 'Loading';
  pfMark();
  const strip = $('.doc-tabs'); const on = $('.doc-tab.active');
  if (strip && on) strip.scrollLeft += on.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - on.offsetWidth) / 2;
}
function pfMark() {
  const f = pfFile(); const d = docs.get(`p:${pfSel}`); const st = $('#pf-state'); if (!f || !st) return;
  const dirty = pfDirty(pfSel);
  st.textContent = dirty ? 'Unsaved changes' : d?.saved ? `Saved ${ago(d.saved)}` : `Edited ${ago(f.updated)}`;
  st.classList.toggle('dirty', dirty);
  const b = $('#pf-save'); if (b) b.disabled = !dirty;
  const dot = $(`.doc-tab[data-pf="${CSS.escape(pfSel)}"] .dot`); if (dot) dot.className = `dot${dirty ? ' dirty' : ''}`;
}
async function loadPf() {
  const p = pfSel; const f = pfFile(); const key = `p:${p}`; const d = docs.get(key);
  if (!f || (d && (d.mtime === f.updated || d.draft !== d.text))) return;   // read already, or being edited: the typed text wins until it is saved
  try {
    const r = await api(`/api/file?path=${encodeURIComponent(p)}`);
    docs.set(key, { text: r.text, draft: r.text, hash: r.hash, mtime: f.updated, saved: d?.saved });
    const ta = $('#pf-text');
    if (ta && pfSel === p) { if (!d || ta.value !== r.text) ta.value = r.text; ta.disabled = false; pfMark(); }
  } catch (e) { toast(e.message, { error: true }); }
}
async function pfSave() {
  const p = pfSel; const d = docs.get(`p:${p}`); if (!d || !pfDirty(p)) return;
  const body = d.draft;
  try {
    const r = await putChecked(`/api/file?path=${encodeURIComponent(p)}`, body, d, p.split('/').pop()); if (!r) return;
    d.text = body; d.hash = r.hash; d.saved = r.saved;
    pfNotes.set(p, r.warnings || []);
    toast(r.warnings?.length ? `Saved, with ${plural(r.warnings.length, 'note')} beside the editor` : 'Saved');
    await load();   // where each block prints, and the file times, follow from what was saved
    d.mtime = pfFile()?.updated ?? d.mtime;
  } catch (e) { toast(e.status === 422 ? `Not saved. ${e.message}` : e.message, { error: true }); }
}
function askBlock() {
  modal(`<form id="nb-form"><h2>New block</h2>
    <p class="sheet-note">A skeleton in cv/content to fill in. Point a history or projects entry in profile.yml at it, and tailor uses it in the CVs it writes from then on.</p>
    <div class="field"><label for="nb-kind">Kind</label><select id="nb-kind"><option value="projects">Project</option><option value="experience">Experience</option></select></div>
    <div class="field"><label for="nb-name">Name, saved as cv/content/&lt;kind&gt;/&lt;name&gt;.tex</label><input type="text" id="nb-name" autocapitalize="off" spellcheck="false" placeholder="my-project"></div>
    ${SHEET_ERR}<div class="sheet-foot"><button class="btn" type="button" id="m-cancel">Cancel</button><button class="btn primary" type="submit">Create</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#nb-form', box).onsubmit = async (e) => {
      e.preventDefault(); const kind = $('#nb-kind', box).value; const name = $('#nb-name', box).value.trim();
      if (!NAME.test(name)) return sheetError(box, 'Lowercase letters, digits and dashes only.', '#nb-name');
      if ((S.profileFiles || []).some((f) => f.path === `cv/content/${kind}/${name}.tex`)) return sheetError(box, 'That block already exists.', '#nb-name');
      closeModal();
      const r = await act({ type: 'block-new', kind, name });
      if (r?.path) location.hash = `#profile/${encodeURIComponent(r.path)}`;
    };
    $('#nb-name', box).focus();
  });
}

// ───────────────────────────── learning ─────────────────────────────
function viewLearning() {
  const open = S.applications.filter((a) => isOpen(a) && a.committedSkills.length);
  const cloud = S.mode === 'cloud';
  const most = Math.max(1, ...S.backlog.map((b) => b.postings));
  return `
  <header class="head"><div><h1>Learning</h1><p class="lede">Commitments first, the market second. Each row is a brian-brennt tier, or one waiting to be written.</p></div></header>
  ${cloud ? `<div class="note-bar">${I('book')}<span>Packs are written on the PC with <code>/learn &lt;id&gt;</code>, committed and pushed; the game redeploys with them.</span></div>` : ''}
  <div class="stack">
  <section class="card"><div class="card-head"><h2>Committed on CVs</h2>${open.length ? `<span class="aside">${plural(open.reduce((n, a) => n + a.committedSkills.length, 0), 'skill')}</span>` : ''}</div>
    ${open.map((a) => `<div class="group"><div class="group-head"><span class="title">${esc(a.company)}</span><span class="sub">${esc(a.title)}</span><span class="sub when">${a.interview ? `Interview ${until(a.interview)}` : 'No interview date'}</span></div>
      <ul class="rows">${a.committedSkills.map((s) => `<li><span class="chip ${esc(s.state)}">${esc(nm(s.name))}</span><span class="spacer"></span>${s.state === 'have' ? `<span class="lesson ok">${I('check')}Have</span>` : beatenHearing(s) ? `<span class="lesson ok">${I('check')}Hearing beaten</span>${promoteBtn(s)}` : s.hasPack && H?.ok ? '<span class="lesson">Hearing not beaten yet</span>' : lesson(s.id, s.hasPack)}</li>`).join('')}</ul></div>`).join('') || '<div class="empty">No commitments yet. They appear when a CV lists a skill you do not have.</div>'}
    ${hearingNote()}
  </section>
  ${S.pendingPacks.length ? `<section class="card"><div class="card-head"><h2>Packs waiting to be written</h2><span class="aside">in Int-Prep/brian-brennt/content</span></div>
    <ul class="rows">${S.pendingPacks.map((id) => `<li><span class="grow clip"><span class="title">${esc(skillName(id))}</span> <code class="faint">packs/${esc(id)}.json</code></span><button class="cmd" data-act="copy" data-copy="/learn ${esc(id)}" title="Copy the command"><code>/learn ${esc(id)}</code>${I('copy')}</button>${cloud ? '' : `<button class="btn small" data-act="register" data-id="${esc(id)}" title="Validates content/packs/${esc(id)}.json and adds it to the game">Register</button>`}</li>`).join('')}</ul></section>` : ''}
  <section class="card"><div class="card-head"><h2>What the market wants</h2><span class="aside">${S.gapsGeneratedAt ? `gap analysis ${ago(S.gapsGeneratedAt)}` : ''}</span></div>
    <p class="card-note">Counts only jobs you can do from Kosovo.</p>
    ${S.backlog.length ? `<ul class="rows market">${S.backlog.map((b) => `<li><span class="clip"><span class="title">${esc(nm(b.name))}</span></span><span class="st">${statusPill(b.state)}</span><span class="track ${esc(b.state)}"><i style="width:${Math.round((b.postings / most) * 100)}%"></i></span><span class="count num" title="${plural(b.postings, 'posting')}">${b.postings}</span><span class="ex clip">${b.examples.map((e, i, all) => `<a href="${href(e.url)}" target="_blank" rel="noopener noreferrer" title="${esc(e.title)}, ${esc(e.company)}">${esc(all.some((o, n) => n !== i && o.company === e.company) ? e.title : e.company)}</a>`).join(', ')}</span><span class="act">${lesson(b.id, !!b.hasPack)}</span></li>`).join('')}</ul>` : '<div class="empty">Scan the boards first.</div>'}
  </section>
  </div>`;
}

// ───────────────────────────── skills ─────────────────────────────
function viewSkills() {
  const q = skillQ.trim().toLowerCase();
  const hit = (s) => !q || `${nm(s.name)} ${s.id} ${s.category}`.toLowerCase().includes(q);
  const proof = (e) => { const s = String(e); return /^https?:\/\//i.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer" title="${esc(s)}">${esc(s.replace(/\/+$/, '').split('/').pop())}</a>` : `<span title="${esc(s)}">${esc(s.split('/').pop().replace(/\.tex$/, ''))}</span>`; };
  const right = (s) => (s.state === 'have'
    ? (s.proven ? `<span class="proof">${s.evidence.map(proof).join(', ')}</span>` : `<span class="proof bad">No evidence, so not on the shared CV${s.confirm ? `<span class="sub">${esc(s.confirm)}</span>` : ''}</span>`)
    : `<span class="proof plain">${s.hasPack ? 'In brian-brennt' : s.pending ? 'Pack to write' : '<span class="faint">No lesson</span>'}</span>`);
  const col = (st, title, note) => {
    const all = S.skills.filter((s) => s.state === st); const arr = all.filter(hit); const cats = [...new Set(arr.map((s) => s.category))];
    return `<section class="card"><div class="card-head"><h2>${title}</h2><span class="aside num">${q ? `${arr.length} of ${all.length}` : all.length}</span></div><p class="card-note">${note}</p>
      ${cats.map((c) => `<h3 class="cat">${esc(label(c))}</h3><ul class="rows">${arr.filter((s) => s.category === c).map((s) => `<li class="skill"><span><span class="skill-name">${esc(nm(s.name))}</span>${s.tier ? `<span class="sub">tier ${esc(s.tier)}${s.hasPack ? '' : ' · no pack'}</span>` : ''}</span>${right(s)}</li>`).join('')}</ul>`).join('') || '<p class="faint small">Nothing here matches.</p>'}</section>`;
  };
  return `
  <header class="head"><div><h1>Skills</h1><p class="lede">The states behind every CV. They change in profile/skills.yml or through promote.mjs; this page shows, it does not edit.</p></div>
    <label class="search">${I('search')}<input type="search" id="skill-q" placeholder="Filter skills" value="${esc(skillQ)}" aria-label="Filter skills"></label></header>
  <div class="skill-cols">
    ${col('have', 'Have', 'On the shared CV block when evidenced.')}
    ${col('learning', 'Learning', 'Committed on a CV or being drilled. Promote with evidence and a beaten hearing.')}
    ${col('not-yet', 'Not yet', 'Known to the matcher, so postings asking for these show up as gaps.')}
  </div>`;
}

// ───────────────────────────── events ─────────────────────────────
const ACTS = {
  scan: () => act({ type: 'scan', since: 3 }),
  more: () => { moreOpen = !moreOpen; render(); },
  go: (d) => { if (d.scope) filters = { ...filters, q: '', source: '', minCov: 0, scope: d.scope, elig: d.elig || '' }; if (location.hash === d.go) render(); else location.hash = d.go; },
  want: (d) => toggleWant(d.key),
  hide: (d) => setHidden(d.key, d.val === '1'),
  fetch: (d) => act({ type: 'fetch', idx: Number(d.idx) }),
  paste: (d) => pasteDescription(d.key),
  tailor: (d) => tailor(d.key, !!d.force),
  'apply-master': (d) => applyMaster(d.key),
  'master-upload': () => $('#master-file').click(),
  learn: (d) => act({ type: 'learn', id: d.id }),
  register: (d) => act({ type: 'register', id: d.id }),
  promote: (d) => askPromote(d.id),
  step: (d) => step(Number(d.step)),
  'close-insp': () => select(null),
  'add-posting': (d) => askPosting({ company: d.company }),
  'add-company': () => askCompany(),
  'co-track': (d) => { const c = companies().find((x) => x.key === d.key); if (c) saveCompany(d.key, { tracked: !c.tracked }); },
  'co-mute': (d) => muteCompany(d.key),
  'co-scope': (d) => { coFilters.scope = d.scope; render(); },
  'co-clear': () => { coFilters = { ...coFilters, q: '', scope: 'all' }; render(); },
  'src-add': () => askSource(),
  'src-scope': (d) => { srcFilters.scope = d.scope; render(); },
  'src-toggle': (d) => { const x = S.sources.entries.find((y) => y.name === d.name); if (x) act({ type: 'source-toggle', name: d.name, enabled: !x.enabled, base: S.sources.hash }); },
  'src-probe': (d) => act({ type: 'source-probe', name: d.name }),
  'src-probe-draft': (d) => act({ type: 'source-probe', ...srcBody(d.key) }),
  'src-save': (d) => srcSave(d.key, d.name),
  'src-discard': (d) => { srcDrafts.delete(d.key); render(); },
  'src-delete': (d) => srcDelete(d.name),
  'app-cv': (d) => askAppCv(d.slug),
  'app-delete': (d) => askDeleteApp(d.slug),
  'ap-view': (d) => apSet({ view: d.view }),
  'ap-filters': () => { apPop = !apPop; render(); },
  'ap-clear': () => apSet({ q: '', status: '', source: '', from: '', to: '' }),
  'ap-dir': () => apSet({ dir: AP().dir === 'asc' ? 'desc' : 'asc' }),
  'ap-sort': (d) => { const ap = AP(); apSet(d.key === ap.sort ? { dir: ap.dir === 'asc' ? 'desc' : 'asc' } : { sort: d.key, dir: d.key === 'company' ? 'asc' : 'desc' }); },
  'ap-arch': () => apSet({ arch: AP().arch ? '' : '1' }),
  'ap-stage': (d) => { boardStage = d.stage; if (d.stage === 'archived') { archOpen = true; saveArchOpen(); } render(); },
  'ap-arch-toggle': () => { archOpen = !archOpen; saveArchOpen(); render(); },
  'ap-dr-tab': (d) => { drawerTab = d.tab; render(); },
  'ap-close': () => closeApp(),
  'ap-archive': (d) => act({ type: 'app-archive', slug: d.slug, archived: d.val === '1' }),
  'ap-salary': (d) => saveSalary(d.slug),
  'ap-ct-add': (d) => { const rows = readContacts(d.slug); rows.push({ name: '', role: '', email: '', link: '' }); apDraft.set(d.slug, rows); render(); },
  'ap-ct-del': (d) => { const rows = readContacts(d.slug); rows.splice(Number(d.i), 1); apDraft.set(d.slug, rows); render(); },
  'ap-ct-save': (d) => saveContacts(d.slug),
  'ap-log-add': (d) => addLog(d.slug),
  'ap-log-del': (d) => act({ type: 'app-edit', slug: d.slug, removeLog: d.at }),
  retry: () => { $('#view').innerHTML = '<p class="sub">Loading…</p>'; boot(); },
  'cv-copy': () => askCopy(),
  'cv-delete': () => cvDelete(),
  scope: (d) => { filters.scope = d.scope; render(); },
  view: (d) => { triage.view = d.view; render(); },
  'toggle-applied': () => { triage.hideApplied = !triage.hideApplied; try { localStorage.setItem('desk-hide-applied', triage.hideApplied ? '1' : '0'); } catch { /* private window */ } render(); },
  'tri-record': (d) => triageRecord(d.key, d.status),
  'tri-hide-co': (d) => hideCompany(d.key),
  'toggle-hidden': () => { filters.showHidden = !filters.showHidden; render(); },
  'more-jobs': () => { jobShow += JOB_PAGE; render(); },
  'clear-filters': () => { filters = { ...filters, q: '', source: '', minCov: 0, scope: 'all', elig: '' }; render(); },
  'toggle-blocked': () => { filters.showBlocked = !filters.showBlocked; render(); },
  'job-record': (d) => recordJob(d.key, d.status),
  'job-unrecord': (d) => unrecordJob(d.key),
  'app-add': () => askApplication(),
  'app-edit': (d) => { const a = S.applications.find((x) => x.slug === d.slug); if (a) askApplication(a); },
  theme: (d) => setTheme(d.theme),
  copy: (d) => copy(d.copy),
  'cv-save': () => cvDirty(cvSel) && cvSave().then((ok) => ok && toast('Saved')).catch((e) => toast(e.message, { error: true })),
  'cv-build': () => cvBuild(),
  'pf-save': () => pfSave(),
  'pf-new': () => askBlock(),
  'pf-pane': (d) => { pfPane = d.pane; $('.cv-split').dataset.pane = pfPane; $$('.cv-panes button').forEach((b) => b.classList.toggle('active', b.dataset.pane === pfPane)); },
  'cv-pane': (d) => { cvPane = d.pane; $('.cv-split').dataset.pane = cvPane; $$('.cv-panes button').forEach((b) => b.classList.toggle('active', b.dataset.pane === cvPane)); },
  'run-toggle': () => { const l = $('#runlog'); l.hidden = !l.hidden; $('#run-toggle').textContent = l.hidden ? 'Show log' : 'Hide log'; if (!l.hidden) l.scrollTop = 1e9; },
  'run-close': () => { $('#runbar').hidden = true; },
  'followed-up': (d) => { const v = d.for ? document.getElementById(d.for)?.value : ''; act({ type: 'followedUp', slug: d.slug, ...(isDay(v) ? { next: v } : {}) }); },
  outcome: (d) => {
    const body = { type: 'outcome', slug: d.slug, outcome: d.outcome };
    if (d.outcome === 'next-round') { body.date = document.getElementById(d.for)?.value || ''; if (!isDay(body.date)) return toast('Pick the date of the next round first', { error: true }); }
    act(body);
  },
  ghost: (d) => act({ type: 'track', slug: d.slug, status: 'ghosted', historyNote: d.days ? `no reply after ${d.days} days` : 'no reply' }),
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
const boot = () => load().then(() => { if (S.running && !S.running.done) watchRun(); }).catch((e) => { $('#view').removeAttribute('aria-busy'); $('#view').innerHTML = `<div class="card"><div class="empty">The desk could not load: ${esc(e.message)} <button class="btn small" data-act="retry">Try again</button></div></div>`; });
boot();
})();
