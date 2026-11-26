// Tab: skills. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

let skillQ = '';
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

