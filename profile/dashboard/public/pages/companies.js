// Tab: companies. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

let coFilters = { q: '', scope: 'all', sort: 'jobs' };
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
// A monogram stands in for a logo: the first letter, on a tint picked from the name so a company keeps its colour.
const CO_HUES = ['tint', 'have', 'learn', 'gap'];
function monogram(name) { const h = [...name].reduce((n, ch) => n + ch.charCodeAt(0), 0); return `<span class="co-mono ${CO_HUES[h % CO_HUES.length]}" aria-hidden="true">${esc((name.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase())}</span>`; }
function domain(u) { if (!u) return ''; try { return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ''); } catch { return ''; } }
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
    ${rows.map(rowCompany).join('') || `<div class="empty co-empty">${I(coFilters.scope === 'tracked' && !coFilters.q ? 'star' : 'search')}<p><b>${!all.length ? 'No companies yet' : coFilters.scope === 'tracked' && !coFilters.q ? 'No tracked companies yet' : coFilters.scope === 'applied' && !coFilters.q ? 'No applications yet' : 'Nothing matches'}</b></p><p class="sub">${!all.length ? 'Companies show up once the scan finds postings, or add one yourself.' : coFilters.scope === 'tracked' && !coFilters.q ? 'Star a company to keep it at the top of this list and hear about its new postings.' : coFilters.scope === 'applied' && !coFilters.q ? 'Companies you apply to are listed here.' : 'Try fewer words, or search the notes you wrote.'}</p>${!all.length ? '<button class="btn small primary" data-act="add-company">Add company</button>' : coFilters.scope !== 'all' || coFilters.q ? '<button class="btn small" data-act="co-clear">Show all</button>' : ''}</div>`}
  </div>
  <p class="small faint num co-foot" aria-live="polite">${rows.length} of ${all.length} shown</p>`;
}

function rowCompany(c) {
  const where = [...new Set(c.live.map((j) => j.location).filter(Boolean))];
  const sub = c.rec.note ? c.rec.note.trim().split('\n')[0] : `${where.slice(0, 2).join(' · ')}${where.length > 2 ? ` +${where.length - 2}` : ''}`;
  return `<div class="co-row${c.muted ? ' dim' : ''}" data-co="${esc(c.key)}" tabindex="0">
    <button class="star${c.tracked ? ' on' : ''}" data-act="co-track" data-key="${esc(c.key)}" aria-pressed="${c.tracked}" aria-label="Track ${esc(c.name)}" title="${c.tracked ? 'Tracked' : 'Track this company'}">${I('star')}</button>
    <div class="co-who">${monogram(c.name)}<div class="co-txt"><a class="co-name" href="#companies/${esc(c.key)}">${esc(c.name)}</a>${sub ? `<div class="sub clip">${esc(sub)}</div>` : ''}</div></div>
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
  <header class="head co-hero"><div class="co-id">${monogram(c.name)}<div><h1>${esc(c.name)}</h1>${domain(r.website) ? `<a class="co-domain" href="${href(r.website)}" target="_blank" rel="noopener noreferrer">${domain(r.website)}</a>` : ''}<p class="lede">${c.jobs.length ? `${plural(c.live.length, 'open posting')} on the desk${gone ? `, ${gone} no longer listed` : ''}` : 'No postings on the desk'}${c.apps.length ? `. ${plural(c.apps.length, 'application')}.` : '.'}</p></div></div>
    <div class="head-actions">
      <button class="btn${c.tracked ? ' on' : ''}" data-act="co-track" data-key="${k}" aria-pressed="${c.tracked}" title="Tracked companies lead the list, and their new postings show up in Next up">${I('star', c.tracked ? 'solid' : '')}${c.tracked ? 'Tracked' : 'Track'}</button>
      <button class="btn${c.muted ? ' on' : ''}" data-act="co-mute" data-key="${k}" aria-pressed="${c.muted}" title="A muted company's postings stay out of Jobs and out of the counts">${I('eyeoff')}${c.muted ? 'Muted' : 'Mute'}</button>
      <button class="btn" data-act="add-posting" data-company="${esc(c.name)}">${I('plus')}Add posting</button>
    </div></header>
  ${c.muted ? `<div class="note-bar">${I('eyeoff')}<span>Muted: its postings stay out of Jobs and out of the counts. They are still listed here.</span></div>` : ''}
  <div class="co-cols">
    <div class="co-main anim-slide-up">
      <div class="list">
        <div class="list-head"><span></span><span>Posting</span><span class="h-posted">Posted</span><span>Match</span><span class="h-gaps">To learn</span><span></span></div>
        ${jobs.map((j) => rowJob(j, true)).join('') || `<div class="empty co-empty">${I('search')}<p class="sub">No postings from ${esc(c.name)} on the desk. ${r.careers ? `Look through its <a href="${href(r.careers)}" target="_blank" rel="noopener noreferrer">careers page</a> and bring in what you find with Add posting.` : 'Save its careers page under About to keep it one click away, and bring in what you find there with Add posting.'}</p></div>`}
      </div>
      ${c.apps.length ? `<section class="card"><div class="card-head"><h2>Applications</h2><a class="small" href="#applications">All applications</a></div>
        <ul class="rows">${c.apps.map((a) => `<li><span class="grow"><span class="title">${esc(a.title)}</span><span class="sub"> Created ${shortDate(a.created)}${a.sent ? `, sent ${shortDate(a.sent)}` : ''}${isDay(a.interview) ? `, interview ${until(a.interview)}` : ''}</span></span>${statusPill(a.status)}${a.cvSlug ? `<a class="btn small" href="#cvs/${esc(a.cvSlug)}">${I('pencil')}CV</a>` : ''}</li>`).join('')}</ul></section>` : ''}
    </div>
    <aside class="card co-about anim-slide-up"><div class="card-head"><h2>About</h2>${r.updated ? `<span class="aside">edited ${ago(r.updated)}</span>` : ''}</div>
      ${link('website', 'Website')}
      ${link('careers', 'Careers page')}
      <div class="field"><label for="co-note">Notes</label><textarea id="co-note" data-co-field="note" data-key="${k}" placeholder="What they build, who you spoke to, the salary range, why you want to work there, or why not">${esc(r.note || '')}</textarea></div>
      <p class="sub co-saved">Saved when you leave a field.</p>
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


Object.assign(ACTS, {
  'add-company': () => askCompany(),
  'co-track': (d) => { const c = companies().find((x) => x.key === d.key); if (c) saveCompany(d.key, { tracked: !c.tracked }); },
  'co-mute': (d) => muteCompany(d.key),
  'co-scope': (d) => { coFilters.scope = d.scope; render(); },
  'co-clear': () => { coFilters = { ...coFilters, q: '', scope: 'all' }; render(); },
});
