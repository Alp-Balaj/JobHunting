/* Job desk — plain JS, one state object, hash routes. Posting text is untrusted: everything is escaped. */
(() => {
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => iso ? String(iso).slice(0, 10) : '';
const ago = (iso) => { if (!iso) return 'never'; const h = Math.round((Date.now() - new Date(iso).getTime()) / 3.6e6); if (h < 1) return 'just now'; if (h < 48) return `${h} h ago`; return `${Math.round(h / 24)} d ago`; };
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'posting';

let S = null;                 // server state
let openRow = null;           // expanded job key
let filters = { q: '', source: '', minCov: 0, onlyWanted: false, onlyNew: false, showHidden: false, needJd: false, sort: 'cov' };
let cvSel = null;
let logFrom = 0; let logTimer = null;

// ───────────────────────────── data ─────────────────────────────
async function api(path, opts) {
  const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 && body.needsPassphrase) { await login(); return api(path, opts); }
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}
async function load() { S = await api('/api/state'); render(); }
async function act(body) {
  try {
    const r = await api('/api/action', { method: 'POST', body: JSON.stringify(body) });
    if (r.state) { S = r.state; render(); }
    if (r.started) watchRun();
    return r;
  } catch (e) { toast(e.message); render(); }
}

function login() {
  return new Promise((resolve) => {
    modal(`<h2>Passphrase</h2><p class="muted small" style="margin:6px 0 10px">This desk is exposed beyond localhost, so it asks once per browser.</p><input type="text" id="pp" style="width:100%" autocomplete="off"><div class="row"><button class="btn primary" id="pp-ok">Unlock</button></div>`, (box) => {
      const go = async () => { const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: $('#pp', box).value }) }); if (r.ok) { closeModal(); resolve(); } else toast('Wrong passphrase'); };
      $('#pp-ok', box).onclick = go; $('#pp', box).onkeydown = (e) => { if (e.key === 'Enter') go(); }; $('#pp', box).focus();
    });
  });
}

// ───────────────────────────── run log ─────────────────────────────
function watchRun() {
  const bar = $('#runbar'); bar.hidden = false; bar.className = 'runbar'; $('#runlog').textContent = ''; logFrom = 0; $('#run-close').hidden = true;
  clearInterval(logTimer);
  const tick = async () => {
    const r = await api(`/api/log?from=${logFrom}`);
    if (!r.running) { clearInterval(logTimer); return; }
    $('#run-label').textContent = r.running.label + (r.running.done ? (r.running.ok ? ' — done' : ' — failed') : '…');
    if (r.lines.length) { $('#runlog').textContent += (logFrom ? '\n' : '') + r.lines.join('\n'); $('#runlog').scrollTop = 1e9; logFrom = r.next; }
    if (r.running.done) { clearInterval(logTimer); bar.classList.add(r.running.ok ? 'done' : 'failed'); $('#run-close').hidden = false; if (!r.running.ok) { $('#runlog').hidden = false; $('#run-toggle').textContent = 'Hide log'; } await load(); }
  };
  tick(); logTimer = setInterval(tick, 900);
}
$('#run-toggle').onclick = () => { const l = $('#runlog'); l.hidden = !l.hidden; $('#run-toggle').textContent = l.hidden ? 'Show log' : 'Hide log'; };
$('#run-close').onclick = () => { $('#runbar').hidden = true; };

// ───────────────────────────── ui bits ─────────────────────────────
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true; }, Math.max(2600, 60 * String(msg).length)); }
function modal(html, bind) { const m = $('#modal'); $('#modal-body').innerHTML = html; m.hidden = false; bind?.($('#modal-body')); m.onclick = (e) => { if (e.target === m) closeModal(); }; }
function closeModal() { $('#modal').hidden = true; }
function cov(c) { if (c == null) return '<span class="faint">—</span>'; const cls = c >= 75 ? '' : c >= 50 ? 'mid' : 'low'; return `<span class="cov ${cls}"><span class="num">${c}%</span><span class="bar"><i style="width:${c}%"></i></span></span>`; }
const chips = (arr, cls) => (arr || []).map((s) => `<span class="chip ${cls}" title="${esc((s.terms || []).join(', '))}">${esc(s.name)}</span>`).join('');
const statusPill = (st) => `<span class="status ${esc(st)}">${esc(st)}</span>`;

function askPosting() {
  modal(`<h2>Add a posting</h2>
    <p class="muted small" style="margin:6px 0 12px">For a listing the scan does not cover, such as one on a company's own site. Title and company are read from the page when it states them; fill them in when it does not, or when you paste the description.</p>
    <label for="ap-url">Link to the posting</label><input type="text" id="ap-url" placeholder="https://…" style="width:100%;margin:4px 0 10px">
    <label for="ap-title">Title</label><input type="text" id="ap-title" style="width:100%;margin:4px 0 10px">
    <label for="ap-company">Company</label><input type="text" id="ap-company" style="width:100%;margin:4px 0 10px">
    <label for="ap-location">Where <span class="faint">(optional)</span></label><input type="text" id="ap-location" style="width:100%;margin:4px 0 10px">
    <label for="ap-text">Description <span class="faint">(optional: paste it when the page cannot be read)</span></label><textarea id="ap-text" style="min-height:120px;margin-top:4px"></textarea>
    <div class="row"><button class="btn" id="m-cancel">Cancel</button><button class="btn primary" id="m-ok">Add</button></div>`, (box) => {
    const v = (id) => $(id, box).value.trim();
    $('#m-cancel', box).onclick = closeModal;
    $('#m-ok', box).onclick = () => {
      if (!/^https?:\/\/\S+$/.test(v('#ap-url'))) return toast('Paste the link to the posting');
      if (v('#ap-text') && !(v('#ap-title') && v('#ap-company'))) return toast('With a pasted description, give the title and the company too');
      closeModal();
      act({ type: 'add', url: v('#ap-url'), title: v('#ap-title'), company: v('#ap-company'), location: v('#ap-location'), text: v('#ap-text') });
    };
    $('#ap-url', box).focus();
  });
}

function askSlug(job, onOk) {
  const def = slugify(job.company);
  modal(`<h2>Generate a CV for ${esc(job.company)}</h2>
    <p class="muted small" style="margin:6px 0 12px">${esc(job.title)}. Every skill the posting names goes on this CV; the ones you lack become lessons in brian-brennt.</p>
    <label for="slug">File name (cv/applications/&lt;name&gt;.tex)</label><br><input type="text" id="slug" value="${esc(def)}" pattern="[a-z0-9-]+" style="width:100%;margin-top:4px">
    ${job.jd?.status === 'ok' ? '' : '<p class="small" style="margin-top:10px;color:var(--gap)">No full description fetched for this posting yet; the CV will be judged on the title. Fetch it first for a better result.</p>'}
    <div class="row"><button class="btn" id="m-cancel">Cancel</button><button class="btn primary" id="m-ok">Generate and build</button></div>`, (box) => {
    $('#m-cancel', box).onclick = closeModal;
    $('#m-ok', box).onclick = () => { const slug = $('#slug', box).value.trim(); if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug)) return toast('Lowercase letters, digits and dashes only'); closeModal(); onOk(slug); };
    $('#slug', box).focus();
  });
}

// ───────────────────────────── views ─────────────────────────────
function route() { return (location.hash || '#overview').slice(1).split('/'); }

function render() {
  if (!S) return;
  const [tab, arg] = route();
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${tab}`));
  const sm = S.scan.summary;
  $('#scan-info').textContent = S.scan.scannedAt ? `Last scan ${ago(S.scan.scannedAt)}, ${S.scan.total} postings${sm ? `, ${sm.newToday} new` : ''}` : 'No scan yet';
  $('#btn-scan').disabled = !!(S.running && !S.running.done);
  $('#foot').textContent = S.version?.short ? `${S.mode === 'cloud' ? 'Cloud desk' : 'Local desk'} · commit ${S.version.short} · started ${ago(S.version.startedAt)}` : '';
  const fn = { overview: viewOverview, jobs: viewJobs, applications: viewApplications, cvs: viewCvs, learning: viewLearning, skills: viewSkills }[tab] || viewOverview;
  $('#view').innerHTML = fn(arg);
  bind($('#view'));
  if (tab === 'cvs') loadCv(arg);
}

function viewOverview() {
  const jobs = S.jobs.filter((j) => !j.hidden);
  const withJd = jobs.filter((j) => j.jd?.status === 'ok').length;
  const wanted = jobs.filter((j) => j.wanted).length;
  const apps = S.applications;
  const n = (st) => apps.filter((a) => a.status === st).length;
  const interviews = apps.filter((a) => a.status === 'interview');
  const next = interviews.filter((a) => a.interview).sort((a, b) => (a.interview < b.interview ? -1 : 1))[0];
  const committed = apps.filter((a) => !['rejected', 'withdrawn', 'offer'].includes(a.status)).flatMap((a) => a.committedSkills.map((s) => ({ ...s, app: a })));
  const stage = (n, k, d, s, href) => `<div class="stage${href ? ' is-link' : ''}" style="--s:${s}" ${href ? `data-go="${href}"` : ''}><span class="n num">${n}</span><span class="k">${k}</span><span class="d">${d}</span></div>`;
  return `
  <div class="head"><div><h1>Your pipeline</h1><p class="muted">From the last scan to the next interview. Click a stage to go there.</p></div></div>
  <div class="pipe">
    ${stage(jobs.length, 'Scanned', S.scan.scannedAt ? `${ago(S.scan.scannedAt)} from ${S.scan.stats.filter((s) => s.status === 'ok').length} sources` : 'Run a scan', 'var(--rule)', '#jobs')}
    ${stage(withJd, 'Described', 'full text fetched', 'var(--act-soft)', '#jobs')}
    ${stage(wanted, 'Wanted', 'starred for a CV', 'var(--learn)', '#jobs')}
    ${stage(n('drafted'), 'Drafted', 'CV written, not sent', 'var(--act)', '#applications')}
    ${stage(n('sent'), 'Sent', 'waiting to hear back', 'var(--act)', '#applications')}
    ${stage(interviews.length, 'Interviews', next ? `next: ${esc(next.company)} on ${esc(next.interview)}` : n('offer') ? `${n('offer')} offer` : 'none scheduled', 'var(--have)', '#applications')}
  </div>
  <div class="grid-2">
    <section class="block">
      <div class="block-head"><h2>Before the interview</h2><span class="small muted">${committed.length} skills committed on CVs</span></div>
      ${committed.length ? `<table><thead><tr><th>Skill</th><th>For</th><th>Lesson</th></tr></thead><tbody>${committed.map((s) => `<tr><td><span class="chip ${esc(s.state)}">${esc(s.name)}</span></td><td>${esc(s.app.company)}${s.app.interview ? `<span class="sub"> · interview ${esc(s.app.interview)}</span>` : ''}</td><td>${s.hasPack ? '<span class="have">in brian-brennt</span>' : s.pending ? `<span style="color:var(--learn)">skeleton written, pack to write</span>` : `<button class="btn small" data-learn="${esc(s.id)}">Start a lesson</button>`}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Nothing committed yet. Generate a CV for a posting you want; whatever it asks for that you lack lands here.</div>'}
    </section>
    <section class="block">
      <div class="block-head"><h2>What the market wants</h2><a class="small" href="#learning">all</a></div>
      ${S.backlog.length ? `<table><thead><tr><th>Skill</th><th class="r">Postings</th><th>Lesson</th></tr></thead><tbody>${S.backlog.slice(0, 8).map((b) => `<tr><td><span class="chip ${esc(b.state)}">${esc(b.name)}</span></td><td class="r num">${b.postings}</td><td class="small">${b.tier ? 'in brian-brennt' : '<span class="faint">none yet</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Run a scan, then the gap analysis fills this in.</div>'}
    </section>
  </div>
  <section class="block">
    <div class="block-head"><h2>Sources</h2><span class="small muted">last scan</span></div>
    ${S.scan.stats.length ? `<div class="chips">${S.scan.stats.map((s) => `<span class="chip ${s.status === 'ok' ? 'have' : 'gap'}" title="${esc(s.error || '')}">${esc(s.name)} <span class="num">${s.count}</span></span>`).join('')}</div>` : '<p class="muted">No scan yet.</p>'}
  </section>`;
}

function viewJobs() {
  const sources = [...new Set(S.jobs.map((j) => j.source))].sort();
  let rows = S.jobs.filter((j) => (filters.showHidden || !j.hidden) && (!filters.onlyWanted || j.wanted) && (!filters.needJd || j.jd?.status !== 'ok') && (!filters.source || j.source === filters.source) && (j.coverage ?? 0) >= filters.minCov && (!filters.q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(filters.q.toLowerCase())));
  if (filters.sort === 'cov') rows.sort((a, b) => (b.coverage ?? -1) - (a.coverage ?? -1) || (b.requirements ?? 0) - (a.requirements ?? 0));
  if (filters.sort === 'new') rows.sort((a, b) => ((b.postedAt || b.firstSeen || '') < (a.postedAt || a.firstSeen || '') ? -1 : 1));
  if (filters.onlyNew) rows = rows.filter((j) => j.isNew);
  if (filters.sort === 'idx') rows.sort((a, b) => a.idx - b.idx);
  return `
  <div class="head"><div><h1>Jobs</h1><p class="muted">${S.jobs.length} postings from the last scan. Star what you want, generate a CV when you are ready.</p></div><button class="btn" id="add-posting">Add posting</button></div>
  <div class="toolbar">
    <input type="search" id="f-q" placeholder="Search title, company, place" value="${esc(filters.q)}" style="min-width:240px">
    <select id="f-source"><option value="">All sources</option>${sources.map((s) => `<option ${filters.source === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <label>Min coverage <input type="number" id="f-cov" min="0" max="100" step="5" value="${filters.minCov}" style="width:72px"></label>
    <select id="f-sort"><option value="cov" ${filters.sort === 'cov' ? 'selected' : ''}>Best coverage first</option><option value="new" ${filters.sort === 'new' ? 'selected' : ''}>Newest first</option><option value="idx" ${filters.sort === 'idx' ? 'selected' : ''}>Scan order</option></select>
    <button class="btn small ${filters.onlyNew ? 'on' : ''}" id="f-new">New today</button>
    <button class="btn small ${filters.onlyWanted ? 'on' : ''}" id="f-wanted">Wanted only</button>
    <button class="btn small ${filters.needJd ? 'on' : ''}" id="f-needjd">Missing description</button>
    <button class="btn small ${filters.showHidden ? 'on' : ''}" id="f-hidden">Show hidden</button>
    <span class="spacer"></span><span class="small muted num">${rows.length} shown</span>
  </div>
  <table>
    <thead><tr><th class="r">#</th><th>Role</th><th>Company</th><th>Where</th><th>Posted</th><th>Coverage</th><th>Not yet</th><th></th></tr></thead>
    <tbody>${rows.map((j) => rowJob(j)).join('') || `<tr><td colspan="8"><div class="empty">Nothing matches these filters.</div></td></tr>`}</tbody>
  </table>`;
}

function rowJob(j) {
  const open = openRow === j.key;
  const app = j.application;
  const main = `<tr class="row ${open ? 'open' : ''} ${j.hidden ? 'dim' : ''}" data-row="${j.key}">
    <td class="r num faint">${j.idx}</td>
    <td><span class="title">${j.wanted ? '<span class="star">★</span> ' : ''}${esc(j.title)}</span>${j.isNew ? ' <span class="chip learning" title="first seen in the last scan">new</span>' : ''}${j.source === 'manual' ? ' <span class="chip" title="added by hand, not found by the scan">added</span>' : ''}${j.gone ? ` <span class="chip gap" title="no longer listed by its board${typeof j.gone === 'string' ? `; last seen ${esc(j.gone)}` : ''}">gone</span>` : ''}${app ? `<div class="sub">${statusPill(app.status)} ${esc(app.slug)}</div>` : ''}</td>
    <td>${esc(j.company)}</td>
    <td class="small">${esc(j.location)}</td>
    <td class="small nowrap">${esc(j.postedAt || '')}</td>
    <td>${cov(j.coverage)}${j.jd?.status === 'ok' ? '' : `<div class="sub">${j.jd ? esc(j.jd.status) : 'title only'}</div>`}</td>
    <td><div class="chips">${chips(j.skills?.['not-yet'], 'not-yet')}${j.skills?.learning?.length ? chips(j.skills.learning, 'learning') : ''}</div></td>
    <td class="nowrap"><a href="${esc(j.url)}" target="_blank" rel="noopener noreferrer" class="small">open</a></td>
  </tr>`;
  if (!open) return main;
  return main + `<tr class="detail"><td colspan="8">
    <div class="toolbar">
      <button class="btn small ${j.wanted ? 'on' : ''}" data-want="${j.key}" data-val="${j.wanted ? 0 : 1}">${j.wanted ? '★ Wanted' : '☆ Want this'}</button>
      <button class="btn small" data-fetch="${j.idx}">${j.jd?.status === 'ok' ? 'Refetch description' : 'Fetch description'}</button>
      ${app ? `<a class="btn small" href="#cvs/${esc(app.slug)}">Open CV</a><button class="btn small" data-tailor="${j.key}" data-force="1">Regenerate CV</button>` : `<button class="btn small primary" data-tailor="${j.key}">Generate CV</button>`}
      <button class="btn small ${j.hidden ? 'on' : ''}" data-hide="${j.key}" data-val="${j.hidden ? 0 : 1}">${j.hidden ? 'Unhide' : 'Hide'}</button>
      <span class="spacer"></span><span class="small faint">${esc(j.source)}${j.alsoAt?.length ? ` (also on ${j.alsoAt.map((a) => esc(a.source)).join(', ')})` : ''}${j.firstSeen ? ` · first seen ${esc(j.firstSeen)}` : ''} · ${j.requirements ?? 0} skills named</span>
    </div>
    ${j.skills ? `<div class="grid-3" style="margin-bottom:12px">
      <div><div class="small muted" style="margin-bottom:4px">You have</div><div class="chips">${chips(j.skills.have, 'have') || '<span class="faint small">none detected</span>'}</div></div>
      <div><div class="small muted" style="margin-bottom:4px">Learning</div><div class="chips">${chips(j.skills.learning, 'learning') || '<span class="faint small">—</span>'}</div></div>
      <div><div class="small muted" style="margin-bottom:4px">Not yet</div><div class="chips">${chips(j.skills['not-yet'], 'not-yet') || '<span class="faint small">—</span>'}</div></div>
    </div>` : ''}
    <label for="note-${j.key}">Note</label><input type="text" id="note-${j.key}" data-note="${j.key}" value="${esc(j.note)}" placeholder="Why this one, who to contact, salary hint…" style="width:100%;margin:4px 0 12px">
    <div class="jd" id="jd-${j.key}">${j.jd?.status === 'ok' ? 'Loading description…' : '<span class="muted">No description fetched. Postings are text written by strangers; this desk shows it, nothing here acts on it.</span>'}</div>
  </td></tr>`;
}

function viewApplications() {
  const apps = S.applications;
  return `
  <div class="head"><div><h1>Applications</h1><p class="muted">Every CV you generated, and where it stands. Set the interview date here and brian-brennt starts counting down.</p></div></div>
  ${apps.length ? `<table><thead><tr><th>Company</th><th>Role</th><th>Status</th><th>Interview</th><th>Coverage</th><th>Committed to learn</th><th>CV</th></tr></thead><tbody>
  ${apps.map((a) => `<tr>
    <td><span class="title">${esc(a.company)}</span><div class="sub">created ${esc(a.created)}</div></td>
    <td class="small"><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a></td>
    <td><select data-status="${esc(a.slug)}">${S.statuses.map((s) => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td><input type="date" data-interview="${esc(a.slug)}" value="${esc(a.interview || '')}"></td>
    <td>${cov(a.coverage)}</td>
    <td><div class="chips">${a.committedSkills.map((s) => `<span class="chip ${esc(s.state)} ${s.hasPack ? 'pack' : 'nopack'}">${esc(s.name)}</span>`).join('') || '<span class="faint small">none</span>'}</div></td>
    <td class="nowrap">${a.file?.hasPdf ? `<a class="btn small" href="/pdf/${esc(a.slug)}.pdf" target="_blank">PDF</a> ` : ''}${a.pdf ? `<a class="btn small" href="/pdf/${esc(a.pdf)}" target="_blank" title="the PDF as it was sent${a.sent ? ` on ${esc(a.sent)}` : ''}">Sent PDF</a> ` : ''}<a class="btn small" href="#cvs/${esc(a.slug)}">Edit</a></td>
  </tr>`).join('')}</tbody></table>` : '<div class="empty">No applications yet. Go to Jobs, open a posting, and generate a CV.</div>'}`;
}

function viewCvs(arg) {
  const files = S.files;
  cvSel = arg && files.some((f) => f.slug === arg) ? arg : (files[0]?.slug || null);
  const f = files.find((x) => x.slug === cvSel);
  return `
  <div class="head"><div><h1>CVs</h1><p class="muted">One LaTeX file per application. Edit the summary, cut blocks, build, read the PDF.</p></div></div>
  <div class="cv-layout">
    <nav class="cv-list">${files.map((x) => `<a href="#cvs/${esc(x.slug)}" class="${x.slug === cvSel ? 'active' : ''}">${esc(x.slug)}<div class="sub">${x.hasPdf ? 'PDF ' + ago(x.pdfUpdated) : 'no PDF yet'}</div></a>`).join('') || '<div class="empty">No application files yet.</div>'}</nav>
    <div>${f ? `
      <div class="toolbar"><h2>${esc(f.slug)}.tex</h2><span class="small faint">edited ${ago(f.updated)}</span><span class="spacer"></span>
        <button class="btn" id="cv-save">Save</button><button class="btn primary" id="cv-build">Save and build</button>${f.hasPdf ? `<a class="btn" href="/pdf/${esc(f.slug)}.pdf" target="_blank">Open PDF</a>` : ''}</div>
      <div class="grid-2" style="grid-template-columns: 1fr 1fr">
        <textarea id="cv-tex" spellcheck="false">Loading…</textarea>
        ${f.hasPdf ? `<iframe class="pdf" id="cv-pdf" src="/pdf/${esc(f.slug)}.pdf#toolbar=0&view=FitH" title="PDF"></iframe>` : '<div class="empty">No PDF yet. Save and build.</div>'}
      </div>` : ''}</div>
  </div>`;
}
async function loadCv(arg) {
  if (!cvSel) return;
  try { const r = await api(`/api/tex?slug=${encodeURIComponent(cvSel)}`); const ta = $('#cv-tex'); if (ta) ta.value = r.text; } catch (e) { toast(e.message); }
  const save = async () => { await api(`/api/tex?slug=${encodeURIComponent(cvSel)}`, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: $('#cv-tex').value }); toast('Saved'); };
  $('#cv-save')?.addEventListener('click', () => save().catch((e) => toast(e.message)));
  $('#cv-build')?.addEventListener('click', async () => { try { await save(); await act({ type: 'build', slug: cvSel }); } catch (e) { toast(e.message); } });
}

function viewLearning() {
  const open = S.applications.filter((a) => !['rejected', 'withdrawn', 'offer'].includes(a.status));
  return `
  <div class="head"><div><h1>Learning</h1><p class="muted">Commitments first, the market second. Each row is a brian-brennt tier, or one waiting to be written.</p></div></div>
  <section class="block"><div class="block-head"><h2>Committed on CVs</h2></div>
    ${open.some((a) => a.committedSkills.length) ? `<table><thead><tr><th>Application</th><th>Interview</th><th>Skills</th></tr></thead><tbody>${open.filter((a) => a.committedSkills.length).map((a) => `<tr><td>${esc(a.company)}<div class="sub">${esc(a.title)}</div></td><td class="nowrap">${a.interview ? esc(a.interview) : '<span class="faint">no date</span>'}</td><td><div class="chips">${a.committedSkills.map((s) => `<span class="chip ${esc(s.state)} ${s.hasPack ? 'pack' : 'nopack'}">${esc(s.name)}</span>${!s.hasPack && !s.pending ? `<button class="btn small" data-learn="${esc(s.id)}">Start a lesson</button>` : ''}${s.pending ? `<button class="btn small" data-register="${esc(s.id)}" title="Validates content/gap-${esc(s.id)}.json and adds it to the game">Register pack</button>` : ''}`).join('')}</div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No commitments yet.</div>'}
  </section>
  ${S.pendingPacks.length ? `<section class="block"><div class="block-head"><h2>Packs waiting to be written</h2><span class="small muted">in Int-Prep/brian-brennt/content</span></div><div class="chips">${S.pendingPacks.map((id) => `<span class="chip learning">gap-${esc(id)}.json</span> <span class="small muted">write it with <code>/learn ${esc(id)}</code>, then</span> <button class="btn small" data-register="${esc(id)}">Register</button>`).join('')}</div></section>` : ''}
  <section class="block"><div class="block-head"><h2>What the market wants</h2><span class="small muted">${S.gapsGeneratedAt ? 'gap analysis ' + ago(S.gapsGeneratedAt) : ''}</span></div>
    ${S.backlog.length ? `<table><thead><tr><th>Skill</th><th>State</th><th class="r">Postings</th><th>Example postings</th><th>Lesson</th></tr></thead><tbody>${S.backlog.map((b) => `<tr><td>${esc(b.name)}<div class="sub">${esc(b.id)}</div></td><td>${statusPill(b.state)}</td><td class="r num">${b.postings}</td><td class="small">${b.examples.map((e) => `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.company)}</a>`).join(', ')}</td><td>${b.tier ? '<span class="small">in brian-brennt</span>' : S.pendingPacks.includes(b.id) ? `<button class="btn small" data-register="${esc(b.id)}">Register pack</button>` : `<button class="btn small" data-learn="${esc(b.id)}">Start a lesson</button>`}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Run a scan first.</div>'}
  </section>`;
}

function viewSkills() {
  const by = (st) => S.skills.filter((s) => s.state === st);
  const col = (title, arr, note) => `<section class="block"><div class="block-head"><h2>${title}</h2><span class="small muted num">${arr.length}</span></div><p class="small muted" style="margin-bottom:8px">${note}</p>
    <table><tbody>${arr.map((s) => `<tr><td><span class="chip ${esc(s.state)}">${esc(s.name)}</span><div class="sub">${esc(s.category)}${s.tier ? ' · tier ' + esc(s.tier) : ''}</div></td><td class="small">${s.state === 'have' ? (s.proven ? esc(s.evidence.join(', ')) : `<span style="color:var(--gap)">no evidence — not on the shared CV block</span>${s.confirm ? `<div class="sub">${esc(s.confirm)}</div>` : ''}`) : s.hasPack ? 'in brian-brennt' : s.pending ? 'pack to write' : '<span class="faint">no lesson</span>'}</td></tr>`).join('')}</tbody></table></section>`;
  return `
  <div class="head"><div><h1>Skills</h1><p class="muted">The states behind every CV. Change them in profile/skills.yml or through promote.mjs; this page shows, it does not edit.</p></div></div>
  <div class="grid-3">
    ${col('Have', by('have'), 'On the shared CV block when evidenced.')}
    ${col('Learning', by('learning'), 'Committed on a CV or being drilled. Promote with evidence and a beaten hearing.')}
    ${col('Not yet', by('not-yet'), 'Known to the matcher, so postings asking for these show up as gaps.')}
  </div>`;
}

// ───────────────────────────── events ─────────────────────────────
function bind(root) {
  root.querySelectorAll('[data-go]').forEach((el) => el.addEventListener('click', () => { location.hash = el.dataset.go; }));
  root.querySelectorAll('tr.row').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('a')) return; openRow = openRow === tr.dataset.row ? null : tr.dataset.row; render(); if (openRow) loadJd(openRow); }));
  root.querySelectorAll('[data-want]').forEach((b) => b.addEventListener('click', () => act({ type: 'shortlist', key: b.dataset.want, wanted: b.dataset.val === '1' })));
  root.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', () => act({ type: 'shortlist', key: b.dataset.hide, hidden: b.dataset.val === '1' })));
  root.querySelectorAll('[data-note]').forEach((i) => i.addEventListener('change', () => act({ type: 'shortlist', key: i.dataset.note, note: i.value })));
  root.querySelectorAll('[data-fetch]').forEach((b) => b.addEventListener('click', () => act({ type: 'fetch', idx: Number(b.dataset.fetch) })));
  root.querySelectorAll('[data-tailor]').forEach((b) => b.addEventListener('click', () => { const j = S.jobs.find((x) => x.key === b.dataset.tailor); if (!j) return; if (b.dataset.force) return act({ type: 'tailor', idx: j.idx, slug: j.application.slug, force: true }); askSlug(j, (slug) => act({ type: 'tailor', idx: j.idx, slug })); }));
  root.querySelectorAll('[data-learn]').forEach((b) => b.addEventListener('click', () => act({ type: 'learn', id: b.dataset.learn })));
  root.querySelectorAll('[data-register]').forEach((b) => b.addEventListener('click', () => act({ type: 'register', id: b.dataset.register })));
  root.querySelectorAll('[data-status]').forEach((s) => s.addEventListener('change', () => act({ type: 'track', slug: s.dataset.status, status: s.value })));
  root.querySelectorAll('[data-interview]').forEach((i) => i.addEventListener('change', () => act({ type: 'track', slug: i.dataset.interview, interview: i.value || null })));
  const f = (id, ev, fn) => { const el = root.querySelector(id); if (el) el.addEventListener(ev, fn); };
  f('#add-posting', 'click', askPosting);
  f('#f-q', 'input', (e) => { filters.q = e.target.value; renderKeepFocus('#f-q'); });
  f('#f-source', 'change', (e) => { filters.source = e.target.value; render(); });
  f('#f-new', 'click', () => { filters.onlyNew = !filters.onlyNew; render(); });
  f('#f-cov', 'change', (e) => { filters.minCov = Number(e.target.value) || 0; render(); });
  f('#f-sort', 'change', (e) => { filters.sort = e.target.value; render(); });
  f('#f-wanted', 'click', () => { filters.onlyWanted = !filters.onlyWanted; render(); });
  f('#f-needjd', 'click', () => { filters.needJd = !filters.needJd; render(); });
  f('#f-hidden', 'click', () => { filters.showHidden = !filters.showHidden; render(); });
}
function renderKeepFocus(sel) { const el = $(sel); const pos = el.selectionStart; render(); const n = $(sel); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }
async function loadJd(key) {
  const box = $(`#jd-${key}`); if (!box) return;
  const j = S.jobs.find((x) => x.key === key); if (j?.jd?.status !== 'ok') return;
  try { const r = await api(`/api/jd?key=${key}`); box.textContent = r.text || '(empty)'; } catch (e) { box.textContent = e.message; }
}
$('#btn-scan').addEventListener('click', () => act({ type: 'scan', since: 3 }));
window.addEventListener('hashchange', render);
load().then(() => { if (S.running && !S.running.done) watchRun(); }).catch((e) => { $('#view').innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; });
})();
