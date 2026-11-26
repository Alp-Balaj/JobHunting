// Tab: applications. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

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
let landed = null;                                            // slug of the card just dropped in a new column: it settles in once
let noteSaved = null;                                         // slug whose note was just saved: the notes tab says so until it is typed in again
const noteSaving = new Map();                                 // slug → the note text on its way to the server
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

const apHead = (action = '') => `<header class="head"><div><h1>Applications</h1><p class="lede">Each application with the stage it is at, the CV it goes out with and what it asks of you. Move one along the board, open it for dates, contacts and notes. Closed ones wait in Archived.</p></div>${action}</header>`;

// Shown while the state loads: the real header over the board's shape. Decor only, so it is hidden from screen readers and takes no clicks.
const apLoading = () => {
  const col = (c, n, on = false) => `<section class="ap-col${on ? ' on' : ''}${c === 'archived' ? ' ap-col-arch' : ''}"><header class="ap-col-head"><span class="skeleton ap-sk-h"></span></header><div class="ap-col-body">${Array.from({ length: n }, () => '<div class="ap-card ap-sk-card"><span class="skeleton ap-sk-co"></span><span class="skeleton ap-sk-line"></span><span class="skeleton ap-sk-line short"></span></div>').join('')}</div></section>`;
  return `${apHead()}<div class="ap-board ap-sk" aria-hidden="true">${col('saved', 3, true)}${col('applied', 2)}${col('screening', 1)}${col('technical', 2)}${col('final', 1)}${col('offer', 0)}${col('archived', 0)}</div>`;
};
// The first load failed: one line, the message small, and Retry (data-act="retry" reloads the state and shows loading again).
const apError = (message) => `${apHead()}<div class="ap-state" role="alert"><span class="todo-ic gap">${I('alert')}</span><div><h2>Couldn't load your applications.</h2><p class="sub">${esc(message)}</p></div><button class="btn primary small" data-act="retry">Retry</button></div>`;
window.DeskStates.applications = { loading: apLoading, error: apError };

function viewApplications() {
  const ap = AP();
  const head = apHead(`<button class="btn primary" data-act="app-add">${I('plus')}Add application</button>`);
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
    ${(() => { const on = ap.view === 'table' ? !!ap.arch : archOpen; return `<button class="btn${on ? ' on' : ''}" id="ap-arch-btn" data-act="ap-arch" aria-pressed="${on}">${I('archive')}${on ? 'Hide' : 'Show'} archived</button>`; })()}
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
  // The phone's chip row: one stage at a time. Archived has its own fold here, since the column head is hidden on a phone.
  return `<div class="ap-stages"><div class="seg ap-stage-seg" role="group" aria-label="Stage">${cols.map((c) => `<button id="ap-stage-${c}" data-act="ap-stage" data-stage="${c}" aria-pressed="${stage === c}" class="${stage === c ? 'active' : ''}">${name(c)} <span class="num n">${groups[c].length}</span></button>`).join('')}</div>${stage === 'archived' ? `<button class="btn quiet small" id="ap-arch-toggle-m" data-act="ap-arch-toggle" aria-expanded="${archOpen}">${archOpen ? 'Hide' : 'Show'} archived</button>` : ''}</div>
  <div class="ap-board${archOpen ? ' arch-open' : ''}">${cols.map((c) => column(c, groups[c], stage, name(c))).join('')}</div>`;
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
  const settle = landed === a.slug ? ' anim-pop-down' : ''; if (landed === a.slug) landed = null;
  // Company and role first; one meta line (dates); the interview and the health flags on their own row, the move below.
  const iv = isDay(a.interview) ? `<span class="chip learning">${I('calendar')}Interview ${shortDate(a.interview)}, ${until(a.interview)}</span>` : '';
  return `<article class="ap-card${settle}" draggable="true" data-card="${slug}" data-open="${slug}" tabindex="0" aria-label="${esc(`${a.company}, ${a.title}`)}">
    <div class="ap-card-top">${iv}${sourceChip(a)}${a.archived ? '<span class="chip">Archived</span>' : ''}</div>
    <div class="title ap-card-co">${esc(a.company)}</div>
    <div class="ap-card-title">${esc(a.title)}</div>
    <div class="sub ap-card-meta" title="${isDay(day) ? `${a.sent ? 'Applied' : 'Created'} ${shortDate(day)}` : 'Not sent yet'}${ago ? `, last activity ${ago}` : ''}">${isDay(day) ? `${a.sent ? 'Applied' : 'Created'} ${shortDate(day)}` : 'Not sent yet'}${ago ? `, last activity ${ago}` : ''}</div>
    ${healthChips(a)}
    <div class="ap-card-foot"><span class="sub">${n ? plural(n, 'committed skill') : 'Nothing to learn'}</span><span class="ap-card-move"><select id="mv-${slug}" class="ap-move" data-status="${slug}" aria-label="Move ${esc(a.company)} to">${S.statuses.map((s) => `<option value="${esc(s)}"${a.status === s ? ' selected' : ''}>${esc(label(s))}</option>`).join('')}</select>${moveBtn(a)}</span></div>
  </article>`;
}
// On a phone the stage is changed in a sheet: this button shows the current stage and opens it.
const moveBtn = (a) => `<button class="btn small ap-move-open" data-act="ap-move-open" data-slug="${esc(a.slug)}" aria-label="Move ${esc(a.company)}, now ${esc(label(a.status))}">${esc(label(a.status))}${I('down')}</button>`;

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
    ${cell('Status', `<select class="st st-${esc(a.status)} ap-move" id="st-${esc(a.slug)}" data-status="${esc(a.slug)}" aria-label="Status of the ${esc(a.company)} application">${S.statuses.map((s) => `<option value="${esc(s)}"${a.status === s ? ' selected' : ''}>${esc(label(s))}</option>`).join('')}</select>${moveBtn(a)}`)}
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
  if (fresh) { drawerTab = 'overview'; noteSaved = null; }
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
    <div class="seg ap-dr-tabs" role="tablist" aria-label="Sections">${tabs.map(([id, text]) => { const on = drawerTab === id; return `<button type="button" id="dr-tab-${id}" role="tab" aria-selected="${on}" aria-controls="dr-panel" tabindex="${on ? 0 : -1}" data-act="ap-dr-tab" data-tab="${id}" class="${on ? 'active' : ''}">${text}</button>`; }).join('')}</div>
    <div class="ap-dr-panel" id="dr-panel" role="tabpanel" aria-labelledby="dr-tab-${drawerTab}">${body}</div>
  </div>`;
}
function overviewTab(a) {
  const s = esc(a.slug); const cv = esc(a.cv || '');
  const sd = apSalDraft.get(a.slug) || { min: a.salary?.min ?? '', max: a.salary?.max ?? '', cur: a.salary?.currency || '', text: a.salary?.text || '' };
  const archNote = a.archived ? 'Archived: out of the open columns and the countdown. Nothing is deleted.'
    : archivedOf(a) ? `It is ${esc(label(a.status).toLowerCase())}, so it sits in Archived. Set an open stage to bring it back.`
      : 'Archiving takes it out of the open columns and the countdown. Nothing is deleted.';
  const archBtn = a.archived ? `<button class="btn quiet" data-act="ap-archive" data-slug="${s}" data-val="0">${I('archive')}Unarchive</button>`
    : archivedOf(a) ? '' : `<button class="btn quiet" data-act="ap-archive" data-slug="${s}" data-val="1">${I('archive')}Archive</button>`;
  const ctRows = apDraft.get(a.slug) || a.contacts || [];
  const ctHtml = ctRows.map((c, i) => `<div class="ap-ct" data-ct-row>${CT_FIELDS.map((f) => `<div class="field"><label for="ct-${s}-${i}-${f}">${cap(f)}</label><input type="${f === 'email' ? 'email' : f === 'link' ? 'url' : 'text'}" id="ct-${s}-${i}-${f}" data-f="${f}" value="${esc(c[f] || '')}" maxlength="${f === 'link' ? 500 : 160}" autocapitalize="off" spellcheck="false"></div>`).join('')}<button class="btn small quiet danger" data-act="ap-ct-del" data-slug="${s}" data-i="${i}">Remove contact</button></div>`).join('');
  const saved = (a.contacts || []).length ? `<ul class="ap-ct-view">${a.contacts.map((c) => `<li><b>${esc(c.name || 'Contact')}</b>${c.role ? `<span class="sub">${esc(c.role)}</span>` : ''}${EMAIL.test(c.email || '') ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}${c.link ? `<a href="${href(c.link)}" target="_blank" rel="noopener noreferrer">${I('external')}Link</a>` : ''}</li>`).join('')}</ul>` : '';
  return `
  <section class="insp-sec"><h3>Stage and dates</h3><div class="ap-dr-grid">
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
  <section class="insp-sec ap-archive"><h3>${a.archivedView ? 'Archived' : 'Archive'}</h3>
    <p class="sub">${archNote}</p>
    <div class="insp-actions">${archBtn}${a.archivedView ? `<button class="btn danger" data-act="app-delete" data-slug="${s}">${I('trash')}Delete permanently</button>` : ''}</div>
  </section>`;
}
function notesTab(a) {
  const s = esc(a.slug);
  const log = [...(a.log || [])].sort((x, y) => ts(y.at) - ts(x.at));
  return `<section class="insp-sec"><h3><label for="dr-note-${s}">Note</label></h3>
    <textarea id="dr-note-${s}" data-ap-note="${s}" maxlength="2000" rows="6" placeholder="Who you spoke to, what they asked, what is left to do">${esc(a.note || '')}</textarea>
    ${noteSaved === a.slug ? `<p class="ap-saved" role="status">${I('check')}Saved</p>` : '<p class="sub">Saved when you leave the box.</p>'}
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
// Saved when the box is left. The change and blur events both call this: the second is a no-op while the first is on its way.
async function saveNote(slug, text) {
  const a = S.applications.find((x) => x.slug === slug);
  if (!a || (a.note || '') === text || noteSaving.get(slug) === text) return;
  noteSaving.set(slug, text);
  const r = await act({ type: 'app-edit', slug, note: text });
  noteSaving.delete(slug);
  if (r?.state) { noteSaved = slug; render(); }
}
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
  if (!CLOSED.includes(status)) landed = slug;
  const r = await act({ type: 'track', slug, status });   // a refused move is toasted by act(), which also reloads: the card goes back
  if (!r && landed === slug) landed = null;
}
// The phone's sheet: one radio per stage and a full-width Update. It moves through moveApp, like the select does.
function askMove(slug) {
  const a = S.applications.find((x) => x.slug === slug); if (!a) return;
  modal(`<form id="mv-form"><h2>Move ${esc(a.company)}</h2>
    <p class="sheet-note">${esc(a.title)}. Closed outcomes go to Archived.</p>
    <fieldset class="ap-opts"><legend class="sub">Stage</legend>${S.statuses.map((s) => `<label class="ap-opt"><input type="radio" name="mv-stage" value="${esc(s)}"${a.status === s ? ' checked' : ''}><span>${esc(label(s))}</span></label>`).join('')}</fieldset>
    <div class="ap-sheet-foot"><button class="btn primary wide" type="submit">Update</button><button class="btn quiet wide" type="button" id="m-cancel">Cancel</button></div></form>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#mv-form', box).onsubmit = (e) => {
      e.preventDefault(); const to = box.querySelector('[name=mv-stage]:checked')?.value;
      closeModal(); if (to) moveApp(slug, to);
    };
    box.querySelector('[name=mv-stage]:checked')?.focus();
  });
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
document.addEventListener('dragstart', (e) => { const c = e.target.closest?.('[data-card]'); if (!c) return; e.dataTransfer.setData('text/plain', c.dataset.card); e.dataTransfer.effectAllowed = 'move'; requestAnimationFrame(() => c.classList.add('dragging')); });   // after the drag image is taken: the ghost stays opaque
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

Object.assign(ACTS, {
  'app-cv': (d) => askAppCv(d.slug),
  'app-delete': (d) => askDeleteApp(d.slug),
  'ap-view': (d) => apSet({ view: d.view }),
  'ap-filters': () => { apPop = !apPop; render(); (apPop ? $('#ap-f-status') : $('#ap-filter-btn'))?.focus(); },
  'ap-move-open': (d) => askMove(d.slug),
  'ap-clear': () => apSet({ q: '', status: '', source: '', from: '', to: '' }),
  'ap-dir': () => apSet({ dir: AP().dir === 'asc' ? 'desc' : 'asc' }),
  'ap-sort': (d) => { const ap = AP(); apSet(d.key === ap.sort ? { dir: ap.dir === 'asc' ? 'desc' : 'asc' } : { sort: d.key, dir: d.key === 'company' ? 'asc' : 'desc' }); },
  'ap-arch': () => { if (AP().view === 'table') apSet({ arch: AP().arch ? '' : '1' }); else { archOpen = !archOpen; saveArchOpen(); render(); } },
  'ap-stage': (d) => { boardStage = d.stage; if (d.stage === 'archived') { archOpen = true; saveArchOpen(); } render(); document.querySelector('.ap-stage-seg .active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); },
  'ap-arch-toggle': () => { archOpen = !archOpen; saveArchOpen(); render(); },
  'ap-dr-tab': (d) => { drawerTab = d.tab; noteSaved = null; render(); },
  'ap-close': () => closeApp(),
  'ap-archive': (d) => act({ type: 'app-archive', slug: d.slug, archived: d.val === '1' }),
  'ap-salary': (d) => saveSalary(d.slug),
  'ap-ct-add': (d) => { const rows = readContacts(d.slug); rows.push({ name: '', role: '', email: '', link: '' }); apDraft.set(d.slug, rows); render(); },
  'ap-ct-del': (d) => { const rows = readContacts(d.slug); rows.splice(Number(d.i), 1); apDraft.set(d.slug, rows); render(); },
  'ap-ct-save': (d) => saveContacts(d.slug),
  'ap-log-add': (d) => addLog(d.slug),
  'ap-log-del': (d) => act({ type: 'app-edit', slug: d.slug, removeLog: d.at }),
  'app-add': () => askApplication(),
  'app-edit': (d) => { const a = S.applications.find((x) => x.slug === d.slug); if (a) askApplication(a); },
  'followed-up': (d) => { const v = d.for ? document.getElementById(d.for)?.value : ''; act({ type: 'followedUp', slug: d.slug, ...(isDay(v) ? { next: v } : {}) }); },
  outcome: (d) => {
    const body = { type: 'outcome', slug: d.slug, outcome: d.outcome };
    if (d.outcome === 'next-round') { body.date = document.getElementById(d.for)?.value || ''; if (!isDay(body.date)) return toast('Pick the date of the next round first', { error: true }); }
    act(body);
  },
  ghost: (d) => act({ type: 'track', slug: d.slug, status: 'ghosted', historyNote: d.days ? `no reply after ${d.days} days` : 'no reply' }),
});

// Keys the shared handler does not cover here: Escape closes the filter popover (app.js would only blur a field in it)
// and hands focus back to its button; arrows move between the drawer's tabs; typing in a note clears "Saved".
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#ap-pop') && $('#modal').hidden) {
    e.preventDefault(); e.stopPropagation(); apPop = false; render(); $('#ap-filter-btn')?.focus();
    return;
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.getAttribute?.('role') === 'tab') {
    const tabs = $$('[role=tab]', e.target.closest('[role=tablist]'));
    const next = tabs[(tabs.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    e.preventDefault(); next.focus(); next.click();
  }
}, true);
document.addEventListener('input', (e) => {
  if (e.target.dataset?.apNote === undefined || noteSaved !== e.target.dataset.apNote) return;
  noteSaved = null;
  $('.ap-saved')?.replaceWith(Object.assign(document.createElement('p'), { className: 'sub', textContent: 'Saved when you leave the box.' }));
});
