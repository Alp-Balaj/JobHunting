// Tab: CVs. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

let cvSel = null; let cvPane = 'editor';
// ───────────────────────────── CVs ─────────────────────────────
const cvDirty = (slug) => { const d = docs.get(slug); return !!d && d.draft !== d.text; };
function viewCvs(arg) {
  const files = S.files; const has = (s) => files.some((f) => f.slug === s);
  cvSel = has(arg) ? arg : has(cvSel) ? cvSel : (files[0]?.slug || null);
  const f = files.find((x) => x.slug === cvSel);
  return `
  <header class="head"><div><h1>CVs</h1><p class="lede">The master CV every application goes out with, and the LaTeX files of tailored ones. Edit the summary, cut blocks, build, read the PDF.</p></div></header>
  <section class="card master-cv${S.master?.exists ? '' : ' missing'}">
    <div class="mc-main">
      <span class="mc-icon" aria-hidden="true">${I('external')}</span>
      <div class="mc-text">
        <div class="card-head"><h2>Master CV</h2>${S.master?.exists ? '<span class="chip cv-ok">Used by every application</span>' : '<span class="chip cv-warn">Missing</span>'}</div>
        <p class="sub">${S.master?.exists ? `master-cv.pdf, updated ${shortDate(S.master.updated)}, ${Math.max(1, Math.round(S.master.size / 1024))} KB` : 'No master CV uploaded yet. Upload a PDF: applications without a tailored CV go out with it.'}</p>
      </div>
    </div>
    <div class="insp-actions">
      ${S.master?.exists ? `<a class="btn" href="/pdf/master.pdf" target="_blank" rel="noopener">${I('external')}View / download</a>` : ''}
      <button class="btn primary" data-act="master-upload">Upload / replace PDF</button>
      <input type="file" id="master-file" accept="application/pdf" hidden>
    </div>
  </section>
  ${files.length ? `<nav class="doc-tabs" aria-label="Application files">${files.map((x) => `<a href="#cvs/${esc(x.slug)}" class="doc-tab${x.slug === cvSel ? ' active' : ''}" data-doc="${esc(x.slug)}" title="${x.hasPdf ? `PDF built ${ago(x.pdfUpdated)}` : 'No PDF yet'}"><span class="dot${cvDirty(x.slug) ? ' dirty' : x.hasPdf ? ' pdf' : ''}"></span>${esc(x.slug)}</a>`).join('')}</nav>` : '<div class="card cv-empty anim-fade"><div class="empty"><strong>No tailored CVs yet</strong><span>Tailor one for a posting in Jobs, or apply with the master CV. Each one shows up here as a LaTeX file you can edit, build and preview.</span></div></div>'}
  ${f ? `<section class="cv anim-slide-up">
    <div class="cv-bar">
      <div class="cv-id"><span class="cv-name">${esc(f.slug)}.tex</span><span class="cv-state" id="cv-state"></span><span class="cv-used">${f.usedBy.length ? `Goes out to ${esc(usedBy(f).join(', '))}` : 'No application uses it'}</span></div>
      <div class="seg cv-panes" role="group" aria-label="Pane">${[['editor', 'Editor'], ['pdf', 'PDF']].map(([p, l]) => `<button class="${cvPane === p ? 'active' : ''}" data-act="cv-pane" data-pane="${p}">${l}</button>`).join('')}</div>
      <button class="btn" id="cv-save" data-act="cv-save" title="Ctrl or ⌘ S">Save</button>
      <button class="btn primary" id="cv-build" data-act="cv-build" title="Ctrl or ⌘ Enter">Save and build</button>
      ${f.hasPdf ? `<a class="btn icon" href="/pdf/${esc(f.slug)}.pdf" target="_blank" aria-label="Open the PDF in a new tab" title="Open the PDF in a new tab">${I('external')}</a>` : ''}
      <button class="btn icon" data-act="cv-copy" aria-label="Duplicate this CV" title="Duplicate this CV">${I('copy')}</button>
      <button class="btn icon danger" data-act="cv-delete" aria-label="Delete this CV" title="Delete this CV">${I('trash')}</button>
    </div>
    <div class="cv-split" data-pane="${cvPane}">
      <textarea id="cv-tex" data-doc="${esc(f.slug)}" spellcheck="false" autocapitalize="off" aria-label="LaTeX source of ${esc(f.slug)}" disabled></textarea>
      <div class="cv-out">${f.hasPdf ? `<div class="cv-sk skeleton" aria-hidden="true"></div><iframe class="cv-frame" onload="this.classList.add('ready');this.previousElementSibling?.remove()" src="/pdf/${esc(f.slug)}.pdf?v=${encodeURIComponent(f.pdfUpdated || '')}#toolbar=0&view=FitH" title="PDF of ${esc(f.slug)}"></iframe>` : '<div class="empty anim-fade"><strong>No PDF yet</strong><span>Save and build to make one.</span></div>'}</div>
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
async function cvBuild() { const b = $('#cv-build'); try { if (!docs.get(cvSel)) return toast('This file has not loaded yet'); b?.classList.add('loading'); if (!cvDirty(cvSel) || await cvSave()) await act({ type: 'build', slug: cvSel }); } catch (e) { toast(e.message, { error: true }); } finally { b?.classList.remove('loading'); } }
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


Object.assign(ACTS, {
  'master-upload': () => $('#master-file').click(),
  'cv-copy': () => askCopy(),
  'cv-delete': () => cvDelete(),
  'cv-save': () => cvDirty(cvSel) && cvSave().then((ok) => ok && toast('Saved')).catch((e) => toast(e.message, { error: true })),
  'cv-build': () => cvBuild(),
  'cv-pane': (d) => { cvPane = d.pane; $('.cv-split').dataset.pane = cvPane; $$('.cv-panes button').forEach((b) => b.classList.toggle('active', b.dataset.pane === cvPane)); },
});
