// Tab: skills. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

let skillQ = '';
// ───────────────────────────── skills ─────────────────────────────
function viewSkills() {
  if (!S || !S.skills) return `<header class="head"><div><h1>Skills</h1></div></header><div class="skill-cols">${[0, 1, 2].map(() => '<section class="card"><div class="skeleton sk-line w40"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line w70"></div></section>').join('')}</div>`;
  const q = skillQ.trim().toLowerCase();
  const hit = (s) => !q || `${nm(s.name)} ${s.id} ${s.category}`.toLowerCase().includes(q);
  const proof = (e) => { const s = String(e); return /^https?:\/\//i.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer" title="${esc(s)}">${esc(s.replace(/\/+$/, '').split('/').pop())}</a>` : `<span title="${esc(s)}">${esc(s.split('/').pop().replace(/\.tex$/, ''))}</span>`; };
  const right = (s) => (s.state === 'have'
    ? (s.proven ? `<span class="proof">${s.evidence.map(proof).join(', ')}</span>` : `<span class="proof bad">No evidence, so not on the shared CV${s.confirm ? `<span class="sub">${esc(s.confirm)}</span>` : ''}</span>`)
    : `<span class="proof plain">${s.hasPack ? 'In brian-brennt' : s.pending ? 'Pack to write' : '<span class="faint">No lesson</span>'}</span>`);
  const total = S.skills.length;
  const count = (st) => S.skills.filter((s) => s.state === st).length;
  const META = { have: ['Have', 'have'], learning: ['Learning', 'learn'], 'not-yet': ['Not yet', 'gap'] };
  const col = (st, title, note) => {
    const all = S.skills.filter((s) => s.state === st); const arr = all.filter(hit); const cats = [...new Set(arr.map((s) => s.category))];
    const empty = all.length ? `<p class="skill-empty">${I('search')}<span>Nothing here matches “${esc(skillQ.trim())}”.</span> <button type="button" class="btn small quiet" data-act="skill-clear">Clear filter</button></p>` : '<p class="skill-empty"><span>Nothing in this state yet.</span></p>';
    return `<section class="card skill-card ${META[st][1]}" aria-labelledby="sk-${st}"><div class="card-head"><h2 id="sk-${st}"><i class="sk-dot" aria-hidden="true"></i>${title}</h2><span class="aside num">${q ? `${arr.length} of ${all.length}` : all.length}</span></div><p class="card-note">${note}</p>
      ${cats.map((c) => { const items = arr.filter((s) => s.category === c); return `<h3 class="cat"><span>${esc(label(c))}</span><span class="num">${items.length}</span></h3><ul class="rows">${items.map((s) => `<li class="skill"><span><span class="skill-name">${esc(nm(s.name))}</span>${s.tier ? `<span class="sub">tier ${esc(s.tier)}${s.hasPack ? '' : ' · no pack'}</span>` : ''}</span>${right(s)}</li>`).join('')}</ul>`; }).join('') || empty}</section>`;
  };
  const summary = total ? `<div class="skill-sum card" role="group" aria-label="Skills by state">
      <div class="sk-bar" aria-hidden="true">${['have', 'learning', 'not-yet'].map((st) => `<i class="${META[st][1]}" style="flex:${count(st)}"></i>`).join('')}</div>
      <ul class="sk-legend">${['have', 'learning', 'not-yet'].map((st) => `<li class="${META[st][1]}"><b class="num">${count(st)}</b><span>${META[st][0]}</span></li>`).join('')}<li class="all"><b class="num">${total}</b><span>Known to the matcher</span></li></ul></div>` : '';
  return `
  <header class="head"><div><h1>Skills</h1><p class="lede">The states behind every CV. They change in profile/skills.yml or through promote.mjs; this page shows, it does not edit.</p></div>
    <label class="search">${I('search')}<input type="search" id="skill-q" placeholder="Filter skills" value="${esc(skillQ)}" aria-label="Filter skills"></label></header>
  ${summary}
  <div class="skill-cols">
    ${col('have', 'Have', 'On the shared CV block when evidenced.')}
    ${col('learning', 'Learning', 'Committed on a CV or being drilled. Promote with evidence and a beaten hearing.')}
    ${col('not-yet', 'Not yet', 'Known to the matcher, so postings asking for these show up as gaps.')}
  </div>`;
}

Object.assign(ACTS, {
  'skill-clear': () => { skillQ = ''; render(); document.getElementById('skill-q')?.focus(); },
});
