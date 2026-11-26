// Tab: profile. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

let pfSel = null; let pfPane = 'editor';   // the Profile tab: the open file (repo-relative path) and, on a narrow screen, the pane
const pfNotes = new Map();    // profile path → warnings from its last save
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
    const head = x.group !== group && x.group !== 'Profile' ? `<span class="doc-group" role="presentation">${esc(x.group)}</span>` : ''; group = x.group;
    return `${head}<a href="#profile/${encodeURIComponent(x.path)}" class="doc-tab${x.path === pfSel ? ' active' : ''}" data-pf="${esc(x.path)}" title="${esc(x.path)}"><span class="dot${pfDirty(x.path) ? ' dirty' : ''}"></span>${esc(x.label)}</a>`;
  }).join('');
  const notes = pfNotes.get(pfSel) || [];
  const ro = f?.kind === 'readonly';
  const own = f?.kind === 'block' && f.inputBy.length ? S.files.map((x) => x.slug).filter((s) => !f.inputBy.includes(s)) : [];
  return `
  <header class="head"><div><h1>Profile</h1><p class="lede">What every CV is assembled from: profile.yml and the shared blocks. Each save is checked first. Claude edits the same files through the desk.</p></div><button class="btn" data-act="pf-new">${I('plus')}New block</button></header>
  <nav class="doc-tabs" aria-label="Profile files">${tabs}</nav>
  ${f ? `<section class="cv pf-cv anim-fade">
    <div class="cv-bar">
      <div class="cv-id"><span class="cv-name">${esc(f.path)}</span><span class="cv-state pf-state" id="pf-state" role="status" aria-live="polite"></span></div>
      <div class="seg cv-panes" role="group" aria-label="Pane">${[['editor', 'Editor'], ['pdf', 'About']].map(([p, l]) => `<button class="${pfPane === p ? 'active' : ''}" data-act="pf-pane" data-pane="${p}">${l}</button>`).join('')}</div>
      ${ro ? '<span class="pf-ro">Read-only</span>' : '<button class="btn primary" id="pf-save" data-act="pf-save" title="Ctrl or ⌘ S">Save</button>'}
    </div>
    <div class="cv-split" data-pane="${pfPane}">
      <textarea id="pf-text" spellcheck="false" autocapitalize="off" aria-label="${esc(f.path)}" disabled${ro ? ' readonly' : ''}></textarea>
      <div class="cv-out pf-about anim-slide-up">
        <span class="pf-kind">${esc({ profile: 'Profile', block: 'CV block', readonly: 'Generated', portals: 'Scan config', filters: 'Scan config' }[f.kind] || 'File')}</span>
        <p class="pf-lead">${esc(PF_ABOUT[f.kind] || '')}</p>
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
  if (st.classList.contains('saving')) return;
  st.classList.remove('err');
  st.textContent = dirty ? 'Unsaved changes' : d?.saved ? `Saved ${ago(d.saved)}` : `Edited ${ago(f.updated)}`;
  st.classList.toggle('dirty', dirty); st.classList.toggle('ok', !dirty && !!d?.saved);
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
  const body = d.draft; const st = $('#pf-state'); const sb = $('#pf-save');
  if (st) { st.className = 'cv-state pf-state saving'; st.textContent = 'Saving'; } sb?.classList.add('loading');
  try {
    const r = await putChecked(`/api/file?path=${encodeURIComponent(p)}`, body, d, p.split('/').pop());
    if (!r) { st?.classList.remove('saving'); sb?.classList.remove('loading'); pfMark(); return; }
    d.text = body; d.hash = r.hash; d.saved = r.saved;
    pfNotes.set(p, r.warnings || []);
    toast(r.warnings?.length ? `Saved, with ${plural(r.warnings.length, 'note')} beside the editor` : 'Saved');
    st?.classList.remove('saving'); sb?.classList.remove('loading'); pfMark();
    await load();   // where each block prints, and the file times, follow from what was saved
    d.mtime = pfFile()?.updated ?? d.mtime;
  } catch (e) {
    const s2 = $('#pf-state'); if (s2 && pfSel === p) { s2.className = 'cv-state pf-state err'; s2.textContent = e.status === 422 ? 'Not saved: fix the file' : 'Not saved'; }
    $('#pf-save')?.classList.remove('loading');
    toast(e.status === 422 ? `Not saved. ${e.message}` : e.message, { error: true });
  }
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


Object.assign(ACTS, {
  'pf-save': () => pfSave(),
  'pf-new': () => askBlock(),
  'pf-pane': (d) => { pfPane = d.pane; $('.cv-split').dataset.pane = pfPane; $$('.cv-panes button').forEach((b) => b.classList.toggle('active', b.dataset.pane === pfPane)); },
});
