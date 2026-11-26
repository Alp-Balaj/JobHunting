// Tab: sources. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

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
  const dot = (c) => `<i class="src-dot ${c}" aria-hidden="true"></i>`;
  if (h === 'off') return `<span class="src-state faint">${dot('off')}Off</span>`;
  if (h === 'bad') return `<span class="src-state warn" title="${esc(st?.error || s.route?.error || '')}">${dot('bad')}${s.route?.error ? 'Cannot route' : 'Failed'}</span>`;
  if (h === 'new') return `<span class="src-state faint">${dot('new')}Not scanned yet</span>`;
  return `<span class="src-state">${dot(h === 'ok' ? 'ok' : 'quiet')}<b class="num">${st.count}</b> <span class="faint">of ${st.raw}${h === 'empty' ? ' · board empty' : h === 'filtered' ? ' · all filtered' : ''}</span></span>`;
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
      ${rows.map(rowSource).join('') || '<div class="empty src-empty">None yet.</div>'}</div>`;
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
  <div class="stack">${section('job_boards')}${section('tracked_companies')}${srcNone(X, section)}</div>`;
}

// Nothing matches the search or filter, or there are no sources at all.
function srcNone(X, section) {
  if (section('job_boards') || section('tracked_companies')) return '';
  const filtered = srcFilters.q || srcFilters.scope !== 'all';
  return `<div class="empty src-none"><b>${filtered ? 'No source matches' : 'No sources yet'}</b><p>${filtered ? 'Try another search, or show all sources.' : 'Add a job board or a careers link and the next scan reads it.'}</p>${filtered ? '<button class="btn small" data-act="src-scope" data-scope="all">Show all</button>' : `<button class="btn primary small" data-act="src-add">${I('plus')}Add source</button>`}</div>`;
}

function rowSource(s) {
  const p = s.postings; const host = hostOf(s.entry?.careers_url);
  const ratio = s.stat?.raw ? Math.round((s.stat.count / s.stat.raw) * 100) : 0;
  return `<div class="src-row ${srcHealth(s)}${s.enabled ? '' : ' dim'}" data-src="${esc(s.name)}" tabindex="0">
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
        ${jobs.map((j) => rowJob(j)).join('') || '<div class="empty src-empty">No postings from it on the desk.</div>'}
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


Object.assign(ACTS, {
  'src-add': () => askSource(),
  'src-scope': (d) => { srcFilters.scope = d.scope; render(); },
  'src-toggle': (d) => { const x = S.sources.entries.find((y) => y.name === d.name); if (x) act({ type: 'source-toggle', name: d.name, enabled: !x.enabled, base: S.sources.hash }); },
  'src-probe': (d) => act({ type: 'source-probe', name: d.name }),
  'src-probe-draft': (d) => act({ type: 'source-probe', ...srcBody(d.key) }),
  'src-save': (d) => srcSave(d.key, d.name),
  'src-discard': (d) => { srcDrafts.delete(d.key); render(); },
  'src-delete': (d) => srcDelete(d.name),
});
