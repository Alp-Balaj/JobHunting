// Tab: learning. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

// ───────────────────────────── learning ─────────────────────────────
function viewLearning() {
  const open = S.applications.filter((a) => isOpen(a) && a.committedSkills.length);
  const cloud = S.mode === 'cloud';
  const most = Math.max(1, ...S.backlog.map((b) => b.postings));
  const committed = open.flatMap((a) => a.committedSkills);
  const haveN = committed.filter((s) => s.state === 'have').length;
  const beatenN = committed.filter((s) => s.state !== 'have' && beatenHearing(s)).length;
  const noLesson = S.backlog.filter((b) => !b.hasPack && !S.pendingPacks.includes(b.id)).length;
  const tile = (n, label, tone) => `<div class="lr-stat ${tone || ''}"><span class="lr-n num">${n}</span><span class="lr-l">${label}</span></div>`;
  const meter = (done, total, tone) => `<span class="lr-meter" role="img" aria-label="${done} of ${total} done"><span class="track ${tone}"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></span><span class="num lr-frac">${done}/${total}</span></span>`;
  return `
  <header class="head"><div><h1>Learning</h1><p class="lede">Commitments first, the market second. Each row is a brian-brennt tier, or one waiting to be written.</p></div></header>
  ${cloud ? `<div class="note-bar">${I('book')}<span>Packs are written on the PC with <code>/learn &lt;id&gt;</code>, committed and pushed; the game redeploys with them.</span></div>` : ''}
  <div class="lr-stats stagger">${tile(committed.length, 'committed on CVs', 'learn')}${tile(beatenN, 'hearings beaten', 'have')}${tile(S.pendingPacks.length, 'packs to write')}${tile(noLesson, 'market gaps, no lesson', 'gap')}</div>
  <div class="stack">
  <section class="card"><div class="card-head"><h2>Committed on CVs</h2>${open.length ? `<span class="aside">${plural(open.reduce((n, a) => n + a.committedSkills.length, 0), 'skill')}</span>` : ''}</div>
    ${open.map((a) => `<div class="group"><div class="group-head"><span class="title">${esc(a.company)}</span><span class="sub">${esc(a.title)}</span><span class="sub when">${a.interview ? `Interview ${until(a.interview)}` : 'No interview date'}</span></div>
      ${meter(a.committedSkills.filter((s) => s.state === 'have').length, a.committedSkills.length, 'have')}
      <ul class="rows">${a.committedSkills.map((s) => `<li><span class="chip ${esc(s.state)}">${esc(nm(s.name))}</span><span class="spacer"></span>${s.state === 'have' ? `<span class="lesson ok">${I('check')}Have</span>` : beatenHearing(s) ? `<span class="lesson ok">${I('check')}Hearing beaten</span>${promoteBtn(s)}` : s.hasPack && H?.ok ? '<span class="lesson">Hearing not beaten yet</span>' : lesson(s.id, s.hasPack)}</li>`).join('')}</ul></div>`).join('') || `<div class="lr-empty anim-fade"><span class="todo-ic learn">${I('cap')}</span><div><div class="title">Nothing to learn yet</div><p class="sub">Commitments appear when a CV lists a skill you do not have. Until then the market list below shows what is worth learning next.</p></div></div>`}
    ${hearingNote()}
  </section>
  ${S.pendingPacks.length ? `<section class="card"><div class="card-head"><h2>Packs waiting to be written</h2><span class="aside">in Int-Prep/brian-brennt/content</span></div>
    <ul class="rows">${S.pendingPacks.map((id) => `<li><span class="grow clip"><span class="title">${esc(skillName(id))}</span> <code class="faint">packs/${esc(id)}.json</code></span><button class="cmd" data-act="copy" data-copy="/learn ${esc(id)}" title="Copy the command"><code>/learn ${esc(id)}</code>${I('copy')}</button>${cloud ? '' : `<button class="btn small" data-act="register" data-id="${esc(id)}" title="Validates content/packs/${esc(id)}.json and adds it to the game">Register</button>`}</li>`).join('')}</ul></section>` : ''}
  <section class="card"><div class="card-head"><h2>What the market wants</h2><span class="aside">${S.gapsGeneratedAt ? `gap analysis ${ago(S.gapsGeneratedAt)}` : ''}</span></div>
    <p class="card-note">Counts only jobs you can do from Kosovo.</p>
    ${S.backlog.length ? `<ul class="rows market">${S.backlog.map((b) => `<li><span class="clip"><span class="title">${esc(nm(b.name))}</span></span><span class="st">${statusPill(b.state)}</span><span class="track ${esc(b.state)}"><i style="width:${Math.round((b.postings / most) * 100)}%"></i></span><span class="count num" title="${plural(b.postings, 'posting')}">${b.postings}</span><span class="ex clip">${b.examples.map((e, i, all) => `<a href="${href(e.url)}" target="_blank" rel="noopener noreferrer" title="${esc(e.title)}, ${esc(e.company)}">${esc(all.some((o, n) => n !== i && o.company === e.company) ? e.title : e.company)}</a>`).join(', ')}</span><span class="act">${lesson(b.id, !!b.hasPack)}</span></li>`).join('')}</ul>` : `<div class="lr-empty anim-fade"><span class="todo-ic">${I('rss')}</span><div><div class="title">No gap analysis yet</div><p class="sub">Scan the boards first, then run the gap analysis to see which skills the market asks for.</p></div></div>`}
  </section>
  </div>`;
}

