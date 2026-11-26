// Tab: jobs. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

const jobBusy = new Set();    // job keys with an application request in flight: their buttons are off until it answers
const jds = new Map();        // job key → { at: fetchedAt, text }
let filtersOpen = false;      // the Filters popover on Jobs: module state, so the re-render keeps it open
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
// An empty list says what happened, what it means, and the one thing to do next (title, sentence, optional button).
const jobEmpty = (title, text, act = '') => `<div class="job-empty"><p class="job-empty-title">${title}</p>${text ? `<p class="job-empty-text">${text}</p>` : ''}${act}</div>`;
function viewJobs() {
  const base = S.jobs.filter(VIEWS[triage.view]);
  const hiddenN = S.jobs.filter((j) => j.hidden).length;
  const blockedN = S.jobs.filter((j) => j.elig?.level === 'blocked' && (filters.showHidden || !j.hidden)).length;
  const inAll = triage.view === 'all'; const freshN = S.jobs.filter((j) => isFresh(j) && VIEWS.queue(j)).length;
  const vseg = (id) => `<button class="${triage.view === id ? 'active' : ''}" data-act="view" data-view="${id}" aria-pressed="${triage.view === id}">${VIEW_LABEL[id]}<span class="n num">${id === 'all' ? S.jobs.length : S.jobs.filter(VIEWS[id]).length}</span></button>`;
  const sources = [...new Set(S.jobs.map((j) => j.via || j.source))].sort((a, b) => a.localeCompare(b));
  const nOn = [filters.source, filters.minCov, filters.elig, filters.sort !== 'triage', filters.showHidden, filters.showBlocked, triage.hideApplied].filter(Boolean).length;   // non-default filters, shown on the Filters button
  const rows = jobRows(); visible = rows.map((j) => j.key);
  // Only the first page of rows is put in the DOM (thousands of rows make every render slow); `visible` still lists them all,
  // so stepping through postings works, and the selected one is always rendered.
  const fsig = JSON.stringify([filters.q, filters.scope, filters.source, filters.minCov, filters.showHidden, filters.showBlocked, filters.elig, filters.sort, triage.view, triage.hideApplied]);
  if (fsig !== jobShowSig) { jobShowSig = fsig; jobShow = JOB_PAGE; }
  const selAt = sel ? visible.indexOf(sel) : -1; if (selAt >= jobShow) jobShow = selAt + 1;
  const shown = Math.min(rows.length, jobShow);
  // Everything left on the desk is blocked from Kosovo: say so, and offer the blocked ones.
  const onlyBlocked = inAll && !rows.length && blockedN > 0 && !filters.showBlocked && !S.jobs.some((j) => (filters.showHidden || !j.hidden) && j.elig?.level !== 'blocked');
  const EMPTY = { queue: jobEmpty('Queue clear', 'Nothing eligible and unseen is left.', `<button class="btn small" data-act="view" data-view="all">See all ${S.jobs.length}</button>`), saved: jobEmpty('Nothing saved', 'Press <kbd>S</kbd> on a posting to keep it for later.'), applied: jobEmpty('No applications yet', 'Press <kbd>A</kbd> on a posting once you have sent it.'), hidden: jobEmpty('Nothing hidden', 'Postings you hide are kept here until you unhide them.'), all: '' };
  const narrowed = filters.q || filters.source || filters.minCov || filters.scope !== 'all' || filters.elig;
  const seg = (id, label) => `<button class="${filters.scope === id ? 'active' : ''}" data-act="scope" data-scope="${id}" aria-pressed="${filters.scope === id}">${label}${id === 'all' ? '' : `<span class="n num">${base.filter(SCOPES[id]).length}</span>`}</button>`;
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
  return `
  <header class="head"><div><h1>Jobs</h1><p class="lede">${plural(S.jobs.filter(VIEWS.queue).length, 'posting')} to triage${freshN ? `, ${freshN} new ${LAST_VISIT ? 'since your last visit' : 'in the last scan'}` : ''}.</p></div><button class="btn" data-act="add-posting">${I('plus')}Add posting</button></header>
  <div class="toolbar"><div class="tb-row">
    <div class="seg" role="group" aria-label="Queue">${['queue', 'saved', 'applied', 'hidden', 'all'].map(vseg).join('')}</div>
    <label class="search">${I('search')}<input type="search" id="f-q" placeholder="Search title, company, place" value="${esc(filters.q)}" aria-label="Search postings"><kbd>/</kbd></label></div><div class="tb-row">
    <div class="seg" role="group" aria-label="Show">${seg('all', 'All')}${seg('new', 'New')}${seg('wanted', 'Wanted')}${base.some(SCOPES.apply) || filters.scope === 'apply' ? seg('apply', 'Can apply') : ''}${base.some(SCOPES.kosovo) || filters.scope === 'kosovo' ? seg('kosovo', 'Kosovo') : ''}${base.some(SCOPES.tracked) || filters.scope === 'tracked' ? seg('tracked', 'Tracked') : ''}${seg('nojd', 'No description')}</div>
    <div class="filters${filtersOpen ? ' open' : ''}">
    <button class="btn filters-btn" type="button" id="f-more" aria-expanded="${filtersOpen}" aria-controls="f-panel">Filters${nOn ? ` <span class="n num">${nOn}</span>` : ''}</button>
    <div class="filters-body" id="f-panel" role="group" aria-label="Filters">
    <select id="f-source" aria-label="Source">${opt('', 'All sources', filters.source)}${sources.map((s) => opt(s, s, filters.source)).join('')}</select>
    <select id="f-cov" aria-label="Minimum match">${[[0, 'Any match'], [50, '50% and up'], [75, '75% and up'], [90, '90% and up']].map(([v, l]) => opt(v, l, filters.minCov)).join('')}</select>
    <select id="f-elig" aria-label="Eligibility from Kosovo">${[['', 'Any eligibility'], ['workable', 'Eligible + likely'], ['eligible', 'Eligible only'], ['unclear', 'Unclear']].map(([v, l]) => opt(v, l, filters.elig)).join('')}</select>
    <select id="f-sort" aria-label="Sort">${[['triage', 'Fit, then newest'], ['fit', 'Best fit first'], ['cov', 'Best match first'], ['new', 'Newest first'], ['idx', 'Scan order']].map(([v, l]) => opt(v, l, filters.sort)).join('')}</select>
    ${inAll && S.jobs.some(isApplied) ? `<button class="btn${triage.hideApplied ? ' on' : ''}" data-act="toggle-applied" aria-pressed="${triage.hideApplied}" title="Take the postings you applied to out of this list">Hide applied</button>` : ''}${!inAll ? '' : blockedN ? `<button class="btn${filters.showBlocked ? ' on' : ''}" data-act="toggle-blocked" aria-pressed="${filters.showBlocked}" title="Postings you cannot do from Kosovo, out of the list unless shown">Blocked <span class="num">${blockedN}</span></button>` : ''}${inAll && hiddenN ? `<button class="btn${filters.showHidden ? ' on' : ''}" data-act="toggle-hidden" aria-pressed="${filters.showHidden}" title="Show the postings you hid">${I('eyeoff')}Hidden <span class="num">${hiddenN}</span></button>` : ''}
    </div></div>
  </div></div>
  <div class="list">
    <div class="list-head"><span></span><span>Role</span><span class="h-posted">Posted</span><span>Match</span><span class="h-gaps">To learn</span><span></span></div>
    ${rows.slice(0, shown).map((j) => rowJob(j)).join('') || (!S.jobs.length ? jobEmpty('No postings yet', 'Scan the boards and the postings they find land here.', '<button class="btn primary small" data-act="scan">Scan now</button>') : onlyBlocked ? jobEmpty('Everything here is blocked from Kosovo', `${plural(blockedN, 'posting')} the scan cannot make workable here.`, '<button class="btn small" data-act="toggle-blocked">Show blocked</button>') : EMPTY[triage.view] && !narrowed ? EMPTY[triage.view] : filters.scope === 'wanted' && !filters.q && !filters.source && !filters.minCov ? jobEmpty('Nothing starred yet', 'Star a posting to keep it here.', '<button class="btn small" data-act="clear-filters">Show all</button>') : jobEmpty('No postings match', 'Nothing fits these filters.', narrowed ? '<button class="btn small" data-act="clear-filters">Clear filters</button>' : ''))}
    ${rows.length > shown ? `<div class="job-more">Showing the first ${shown} of ${rows.length}. <button class="btn small" data-act="more-jobs">Show ${Math.min(JOB_PAGE, rows.length - shown)} more</button></div>` : ''}
  </div>
  <p class="job-count num">${rows.length} of ${base.length} shown</p>`;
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
  // The row's chips: the eligibility chip, a gone listing, and the application's state. The rest is in the inspector.
  const rowChips = `${j.elig ? eligChip(j) : ''}${j.gone ? `<span class="chip gone" title="No longer listed by its board">gone</span>` : ''}${appBadge(j)}`;
  // The eligibility reason is shown only when it says something the location does not already say.
  const eligShown = j.elig?.reason && !(j.location && j.elig.reason.toLowerCase().includes(j.location.toLowerCase()));
  const note = j.jd?.status === 'ok' ? '' : (j.jd ? (j.jd.status === 'thin' ? 'no readable text' : j.jd.status) : '');
  return `<div class="job${isFresh(j) ? ' fresh' : ''}${sel === j.key ? ' sel' : ''}${j.hidden ? ' dim' : ''}${j.gone ? ' gone' : ''} is-pressable" data-row="${j.key}" tabindex="0">
    <button class="star${j.wanted ? ' on' : ''}" data-act="want" data-key="${j.key}" aria-pressed="${j.wanted}" aria-label="Want this" title="${j.wanted ? 'Wanted' : 'Want this'}">${I('star')}</button>
    <div class="job-main"><div class="job-title"><span class="job-name">${breakable(j.title)}</span>${isFresh(j) ? '<span class="chip new" title="First seen since your last visit">new</span>' : ''}${rowChips}</div>
      <div class="job-sub">${inCompany ? '' : j.companyKey ? `<a href="#companies/${esc(j.companyKey)}" title="Everything about ${esc(j.company)}">${esc(j.company)}</a>` : `<span>${esc(j.company)}</span>`}${j.location ? `<span class="loc">${esc(j.location)}</span>` : ''}${eligShown ? `<span class="elig-why" title="${esc(j.elig.reason)}">${esc(short(j.elig.reason))}</span>` : ''}${j.postedAt ? `<span class="when">${posted(j.postedAt)}</span>` : ''}</div>${jobFacts(j)}${jobWhy(j)}</div>
    <div class="job-posted" title="${esc(j.postedAt || '')}">${posted(j.postedAt)}</div>
    <div class="job-match">${j.coverage == null ? `<span class="sub">${esc(note || 'Title only')}</span>` : cov(j.coverage)}${j.coverage != null && note ? `<span class="sub">${esc(note)}</span>` : ''}</div>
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

function inspector(j, fresh) {   // fresh: another posting than the one shown before, so the body eases in (a re-render of the same one does not)
  const app = j.application; const i = visible.indexOf(j.key); const ok = j.jd?.status === 'ok'; const c = jds.get(j.key);
  // The triage bar: the primary actions, kept under the header while the body scrolls.
  const bar = [!app ? `<button class="btn" data-act="tri-record" data-key="${j.key}" data-status="saved">${I('bookmark')}Save <kbd>S</kbd></button>` : '', !app || app.status === 'saved' ? `<button class="btn primary" data-act="tri-record" data-key="${j.key}" data-status="applied">${I('check')}Applied <kbd>A</kbd></button>` : '', j.muted ? '' : `<button class="btn" data-act="hide" data-key="${j.key}" data-val="${j.hidden ? 0 : 1}">${I('eyeoff')}${j.hidden ? 'Unhide' : 'Hide'} <kbd>H</kbd></button>`].join('');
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
  ${bar ? `<div class="insp-triage" role="group" aria-label="Triage">${bar}</div>` : ''}
  <div class="insp-body${fresh ? ' anim-fade' : ''}">
    <h2 class="insp-title">${breakable(j.title)}</h2>
    <p class="insp-co">${j.companyKey ? `<a href="#companies/${esc(j.companyKey)}" title="Everything about ${esc(j.company)}"><b>${esc(j.company)}</b></a>` : `<b>${esc(j.company)}</b>`}${j.location ? `<span>${esc(j.location)}</span>` : ''}</p>
    <div class="insp-tags">${badges(j)}</div>${jobFacts(j)}${jobWhy(j)}
    <div class="insp-actions">
      ${applyBlock(j)}
      ${app ? `${app.cvPdf ? `<a class="btn" href="${esc(app.cvPdf)}" target="_blank" rel="noopener">${I('external')}Open ${app.cvSource === 'tailored' ? 'Tailored CV' : 'Master CV'}</a>` : ''}<button class="btn" data-act="tailor" data-key="${j.key}" data-force="1" title="Writes cv/applications/${esc(app.slug)}.tex from the posting; this application then goes out with it">${j.tailored ? 'Regenerate tailored CV' : 'Tailor a CV for this posting'}</button>` : `<button class="btn" data-act="tailor" data-key="${j.key}" title="Writes a CV for this posting from your profile, and starts the application">Tailor a CV for this posting</button>`}
      <button class="btn${j.wanted ? ' on' : ''}" data-act="want" data-key="${j.key}" aria-pressed="${j.wanted}">${I('star', j.wanted ? 'solid' : '')}${j.wanted ? 'Wanted' : 'Want this'}</button>
      ${j.muted ? `<a class="btn on" href="#companies/${esc(j.companyKey)}" title="Its company is muted; unmute it on the company's page">${I('eyeoff')}Company muted</a>` : ''}
    </div>
    ${!j.muted && !j.hidden && j.companyKey ? `<div class="insp-quiet"><button class="btn quiet small" data-act="tri-hide-co" data-key="${j.key}" title="Hide every posting from ${esc(j.company)}">${I('eyeoff')}Hide all from ${esc(short(j.company, 22))}</button></div>` : ''}
    <section class="insp-sec"><h3>Match</h3>
      ${j.coverage == null ? '<p class="muted small">Not analysed yet. Fetch the description, or scan again.</p>' : `<div class="match ${tone}"><b class="num">${j.coverage}%</b><span class="muted small">across ${plural(j.requirements ?? 0, 'skill')} the posting names${ok ? '' : ', judged on the title'}</span></div>`}
      ${j.skills ? `<dl class="groups">${grp('You have', j.skills.have, 'have')}${grp('Learning', j.skills.learning, 'learning')}${grp('Not yet', j.skills['not-yet'], 'not-yet')}</dl>` : ''}
    </section>
    <section class="insp-sec"><h3><label for="note-${j.key}">Note</label></h3>
      <input type="text" id="note-${j.key}" data-note="${j.key}" value="${esc(j.note)}" placeholder="Why this one, who to contact, salary hint" style="width:100%">
    </section>
    <section class="insp-sec"><h3>Description<span class="spacer"></span><button class="btn small" data-act="paste" data-key="${j.key}" title="Open the posting in your browser, copy its text, paste it here">${I('pencil')}Paste</button>${j.jd?.method === 'pasted' ? '' : `<button class="btn small" data-act="fetch" data-idx="${j.idx}">${I('refresh')}${ok ? 'Refetch' : 'Fetch description'}</button>`}</h3>
      <div class="jd${ok ? (c ? '' : ' jd-load') : ' none'}" id="jd"${ok && !c ? ' aria-busy="true" aria-label="Loading the description"' : ''}>${ok ? (c ? esc(c.text || '(empty)') : '<span class="skeleton"></span><span class="skeleton"></span><span class="skeleton"></span>') : why}</div>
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
  const top = inspKey === j.key ? $('.insp-body', el)?.scrollTop || 0 : 0; const fresh = inspKey !== j.key;
  keepFocus(el, () => { el.innerHTML = inspector(j, fresh); });
  $('.insp-body', el).scrollTop = top; inspKey = j.key;
  if (j.jd?.status === 'ok') loadJd(j);
}
async function loadJd(j) {
  if (jds.get(j.key)?.at === j.jd.fetchedAt) return;
  let text; try { text = (await api(`/api/jd?key=${j.key}`)).text || ''; } catch (e) { text = e.message; }
  jds.set(j.key, { at: j.jd.fetchedAt, text });
  if (sel === j.key && $('#jd')) { $('#jd').classList.remove('jd-load'); $('#jd').removeAttribute('aria-busy'); $('#jd').textContent = text || '(empty)'; }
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
// A row that is about to leave the list fades out first, then the change runs. Not on screen, or reduced motion: at once.
function leaveRows(keys) {
  const rows = keys.map((k) => $(`.job[data-row="${k}"]`)).filter(Boolean);
  if (!rows.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  rows.forEach((r) => r.classList.add('leaving'));
  const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur')) || 200;
  return new Promise((done) => setTimeout(done, ms));
}
// Whether an action on a posting takes its row out of the list on screen (the queue hides saved and applied postings).
const leavesOn = (status) => status === 'applied' ? triage.view !== 'applied' && triage.view !== 'hidden' && (triage.view !== 'all' || triage.hideApplied) : triage.view === 'queue';
// Hiding is how the list gets triaged, so the inspector moves on to the next posting instead of closing.
async function setHidden(key, hidden) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  if (hidden && !filters.showHidden) await leaveRows([key]);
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
  if (leavesOn(status)) await leaveRows([key]);
  const i = visible.indexOf(key); const next = visible[i + 1] ?? visible[i - 1] ?? null;
  const r = await act({ type: 'app-record', idx: j.idx, status }); if (!r) return;
  if (sel === key && !visible.includes(key) && route()[0] === 'jobs') { sel = next; render(); }
  const undo = r.created ? () => act({ type: 'app-unrecord', slug: r.slug }) : (!r.unchanged && r.prevStatus ? () => act({ type: 'track', slug: r.slug, status: r.prevStatus }) : null);
  const msg = `${status === 'applied' ? 'Marked applied' : 'Saved'}: ${j.company}`;
  if (undo) offerUndo(msg, async () => { await undo(); sel = key; render(); }); else toast(msg);
}
// Every posting of one company, in one action; the undo restores exactly those.
async function hideCompany(key) {
  const j = S.jobs.find((x) => x.key === key); if (!j) return;
  if (!j.companyKey) return setHidden(key, true);
  const keys = S.jobs.filter((x) => x.companyKey === j.companyKey && !x.hidden && !isApplied(x)).map((x) => x.key); if (!keys.length) return;
  const i = visible.indexOf(key); const next = visible.slice(i + 1).concat(visible.slice(0, i).reverse()).find((k) => !keys.includes(k)) ?? null;
  if (!filters.showHidden) await leaveRows(keys);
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
  // Save and Applied are on the triage bar; this only takes back what was recorded from the posting.
  const unmark = (label) => `<button class="btn" data-act="job-unrecord" data-key="${k}"${dis}>${label}</button>`;
  let html = '';
  if (a && a.status === 'saved' && bare) html = unmark('Remove from saved');
  else if (a && a.status === 'applied' && bare) html = unmark('Not applied');
  return html ? `<div class="insp-apply">${html}</div>` : '';
}
async function recordJob(key, status) {
  const j = S.jobs.find((x) => x.key === key); if (!j || jobBusy.has(key)) return;
  if (!j.application && !S.master?.exists) return toast('No master CV uploaded yet. Upload it on the CVs tab first.', { error: true, action: ['Open CVs', () => { location.hash = '#cvs'; }] });
  const i = visible.indexOf(key); const next = visible[i + 1] ?? visible[i - 1] ?? null;   // where the selection goes if this posting leaves the list
  jobBusy.add(key); render();
  if (leavesOn(status)) await leaveRows([key]);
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


Object.assign(ACTS, {
  want: (d) => toggleWant(d.key),
  hide: (d) => setHidden(d.key, d.val === '1'),
  fetch: (d) => act({ type: 'fetch', idx: Number(d.idx) }),
  paste: (d) => pasteDescription(d.key),
  tailor: (d) => tailor(d.key, !!d.force),
  'apply-master': (d) => recordJob(d.key, 'saved'),   // was a tailor.mjs run that fails for postings missing from gaps.json; recording needs only the posting
  step: (d) => step(Number(d.step)),
  'close-insp': () => select(null),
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
});

// The Filters popover: its button toggles it. Esc closes it and returns focus to the button (capture, so the inspector's Esc does not also run).
// A press outside closes it. The press is caught on pointerdown: a click can re-render the toolbar first and detach its target.
function setFilters(open, back) {
  filtersOpen = open;
  const btn = $('#f-more'); const box = btn?.parentElement;
  if (box) box.classList.toggle('open', open);
  if (btn) btn.setAttribute('aria-expanded', String(open));
  if (back && btn) btn.focus();
}
document.addEventListener('click', (e) => { if (e.target.closest?.('#f-more')) setFilters(!filtersOpen); });
document.addEventListener('pointerdown', (e) => { if (filtersOpen && !e.target.closest?.('.filters')) setFilters(false); }, true);
window.addEventListener('keydown', (e) => {
  const btn = $('#f-more');
  if (e.key !== 'Escape' || !filtersOpen || !btn || btn.offsetParent === null) return;
  e.preventDefault(); e.stopImmediatePropagation(); setFilters(false, true);
}, true);
