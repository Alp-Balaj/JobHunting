// Tab: overview. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

// ───────────────────────────── overview ─────────────────────────────
// What is waiting on Alp, most pressing first. One row per kind of thing, each with the place to deal with it.
function nextUp() {
  const out = []; const jobs = S.jobs.filter((j) => !j.hidden); const apps = S.applications; const open = apps.filter(isOpen);
  // Tracker actions only: what is due, what is coming, what is new, what is waiting on someone else.
  const due = open.filter((x) => x.health?.followUpDue);
  if (due.length) out.push({ icon: 'send', tone: 'learn', title: plural(due.length, 'follow-up due', 'follow-ups due'), sub: due.map((a) => `${a.company}${isDay(a.followUp) ? `, ${shortDate(a.followUp)}` : ''}`).join(', '), go: '#applications', cta: 'Open' });
  const week = open.filter((x) => isDay(x.interview) && daysTo(x.interview) >= 0 && daysTo(x.interview) <= 7).sort((x, y) => (x.interview < y.interview ? -1 : 1));
  if (week.length) out.push({ icon: 'calendar', tone: 'have', title: week.length === 1 ? `Interview with ${week[0].company} ${until(week[0].interview)}` : `${week.length} interviews this week`, sub: week.length === 1 ? shortDate(week[0].interview) : week.map((a) => `${a.company}, ${shortDate(a.interview)}`).join(' · '), go: '#applications', cta: 'Open' });
  // New since the last visit; on a first run there is no last visit, so the last scan's new postings stand in.
  const lastDay = LAST_VISIT ? new Date(LAST_VISIT.getTime() - LAST_VISIT.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : '';
  const sinceVisit = (j) => { if (!LAST_VISIT) return !!j.isNew; const f = String(j.firstSeen || ''); if (!f) return !!j.isNew; if (f.length > 10) return new Date(f) > LAST_VISIT; return f.slice(0, 10) > lastDay || (f.slice(0, 10) === lastDay && !!j.isNew); };
  const workNew = jobs.filter((j) => sinceVisit(j) && !j.application && workable(j));
  if (workNew.length) out.push({ icon: 'inbox', tone: 'have', title: `${plural(workNew.length, 'new eligible job', 'new eligible jobs')} ${LAST_VISIT ? 'since your last visit' : 'in the last scan'}`, sub: workNew.slice(0, 4).map((j) => j.company).join(', ') + (workNew.length > 4 ? ` and ${workNew.length - 4} more` : ''), go: '#jobs', scope: 'new', elig: 'workable', cta: 'Review' });
  const waiting = open.filter((x) => ['sent', 'applied'].includes(x.status) && !x.health?.followUpDue);
  if (waiting.length) out.push({ icon: 'send', tone: 'tint', title: plural(waiting.length, 'application awaiting a reply', 'applications awaiting a reply'), sub: waiting.map((a) => a.company).join(', '), go: '#applications', cta: 'Open' });
  const stale = open.filter((x) => x.health?.stale);
  if (stale.length) out.push({ icon: 'alert', tone: 'learn', title: plural(stale.length, 'stale application', 'stale applications'), sub: stale.map((a) => a.company).join(', '), go: '#applications', cta: 'Open' });
  if (!S.scan.scannedAt) out.push({ icon: 'refresh', tone: 'tint', title: 'No scan yet', sub: 'Scan the boards to fill the desk', act: 'scan', cta: 'Scan now' });
  else if (Date.now() - new Date(S.scan.scannedAt).getTime() > 20 * 3.6e6) out.push({ icon: 'refresh', title: `The last scan was ${ago(S.scan.scannedAt)}`, sub: 'Boards change daily', act: 'scan', cta: 'Scan now' });
  const watched = jobs.filter((j) => j.isNew && !j.application && SCOPES.tracked(j)); const at = [...new Set(watched.map((j) => j.companyKey))];
  if (watched.length) out.push({ icon: 'building', tone: 'tint', title: `${plural(watched.length, 'new posting')} at ${at.length === 1 ? watched[0].company : 'companies you track'}`, sub: at.length === 1 ? watched.map((j) => j.title).join(', ') : [...new Set(watched.map((j) => j.company))].join(', '), go: at.length === 1 ? `#companies/${at[0]}` : '#jobs', scope: at.length === 1 ? '' : 'tracked', cta: 'Open' });
  const wanted = jobs.filter((j) => j.wanted && !j.application);
  if (wanted.length) out.push({ icon: 'star', tone: 'learn', title: wanted.length === 1 ? `Apply to ${wanted[0].company}` : `${wanted.length} wanted postings without an application`, sub: wanted.map((j) => j.company).join(', '), go: '#jobs', scope: 'wanted', cta: 'Open' });
  const drafts = apps.filter((a) => a.status === 'saved');
  if (drafts.length) out.push({ icon: 'pencil', title: drafts.length === 1 ? `Finish and send the ${drafts[0].company} CV` : `${drafts.length} saved CVs not sent yet`, sub: drafts.map((a) => a.company).join(', '), go: drafts.length === 1 ? `#cvs/${drafts[0].slug}` : '#applications', cta: 'Open' });
  const failed = S.scan.stats.filter((s) => s.status !== 'ok');
  if (failed.length) out.push({ icon: 'alert', tone: 'gap', title: `${plural(failed.length, 'source')} failed in the last scan`, sub: failed.map((s) => s.name).join(', ') });
  return out;
}

function viewOverview() {
  const jobs = S.jobs.filter((j) => !j.hidden);
  const withJd = jobs.filter((j) => j.jd?.status === 'ok').length;
  const wanted = jobs.filter((j) => j.wanted).length;
  const apps = S.applications;
  const n = (st) => apps.filter((a) => a.status === st).length;
  const interviews = apps.filter((a) => IN_INTERVIEW.includes(a.status));
  const next = interviews.filter((a) => isDay(a.interview) && daysTo(a.interview) >= 0).sort((a, b) => (a.interview < b.interview ? -1 : 1))[0];
  const committed = apps.filter(isOpen).flatMap((a) => a.committedSkills.map((s) => ({ ...s, app: a })));
  const okSources = S.scan.stats.filter((s) => s.status === 'ok').length;
  const todo = nextUp();
  const top = S.backlog.slice(0, 8); const most = Math.max(1, ...top.map((b) => b.postings));
  const stage = (num, k, d, go, scope) => `<button class="stage${num ? '' : ' zero'}" data-act="go" data-go="${go}"${scope ? ` data-scope="${scope}"` : ''}>${CHEV}<span class="n num">${num}</span><span class="k">${k}</span><span class="d">${d}</span></button>`;
  return `
  <header class="head"><div><h1>Overview</h1><p class="lede">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}. ${S.scan.scannedAt ? `Last scan ${ago(S.scan.scannedAt)} across ${plural(okSources, 'source')}.` : 'No scan yet.'}</p></div></header>
  <div class="pipe" role="group" aria-label="Pipeline, from scanned to interviews">
    ${stage(jobs.length, 'Scanned', S.scan.scannedAt ? 'postings on the desk' : 'run a scan', '#jobs', 'all')}
    ${stage(withJd, 'Described', 'full text fetched', '#jobs', 'all')}
    ${stage(wanted, 'Wanted', 'starred for a CV', '#jobs', wanted ? 'wanted' : 'all')}
    ${stage(n('saved'), 'Saved', 'CV written, not sent', '#applications')}
    ${stage(n('applied'), 'Applied', 'waiting to hear back', '#applications')}
    ${stage(interviews.length, 'Interviews', next ? `next: ${esc(next.company)} ${until(next.interview)}` : n('offer') ? plural(n('offer'), 'offer') : 'none scheduled', '#applications')}
  </div>
  ${agendaCard()}
  <div class="cols">
    <section class="card">
      <div class="card-head"><h2>Next up</h2>${todo.length ? `<span class="aside num">${todo.length}</span>` : ''}</div>
      ${todo.length ? `<ul class="rows">${todo.map((t) => `<li class="todo"><span class="todo-ic ${t.tone || ''}">${I(t.icon)}</span><div class="grow"><div class="todo-title">${esc(t.title)}</div>${t.sub ? `<div class="sub" title="${esc(t.sub)}">${esc(t.sub)}</div>` : ''}</div>${t.cta ? `<button class="btn small" data-act="${t.act || 'go'}"${t.go ? ` data-go="${esc(t.go)}"` : ''}${t.scope ? ` data-scope="${t.scope}"` : ''}${t.elig ? ` data-elig="${t.elig}"` : ''}>${t.cta}</button>` : ''}</li>`).join('')}</ul>`
      : `<div class="clear">${I('check')}All caught up. No follow-ups, interviews or new postings are waiting.</div>`}
    </section>
    <section class="card">
      <div class="card-head"><h2>Before the interview</h2><span class="aside">${plural(committed.length, 'skill')} committed on CVs</span></div>
      ${committed.length ? `<ul class="rows">${committed.map((s) => `<li><span class="chip ${esc(s.state)}">${esc(nm(s.name))}</span><span class="grow clip small muted">${esc(s.app.company)}${s.app.interview ? `, interview ${until(s.app.interview)}` : ''}</span>${lesson(s.id, s.hasPack, true)}</li>`).join('')}</ul>`
      : '<div class="empty">Nothing committed yet. Skills you lack that a tailored CV lists land here.</div>'}
    </section>
  </div>
  <div class="cols">
    <section class="card">
      <div class="card-head"><h2>What the market wants</h2>${S.backlog.length ? `<a class="small" href="#learning">All ${S.backlog.length}</a>` : ''}</div>
      ${top.length ? `<p class="card-note">Counts only jobs you can do from Kosovo: skills you lack, by how many postings name them.</p><ul class="rows bars">${top.map((b) => `<li><span class="clip"><span class="chip ${esc(b.state)}">${esc(nm(b.name))}</span></span><span class="track ${esc(b.state)}"><i style="width:${Math.round((b.postings / most) * 100)}%"></i></span><span class="count num">${b.postings}</span><span class="lesson ok"${b.hasPack ? ' title="A lesson is in brian-brennt"' : ' title="No pack yet"'}>${b.hasPack ? I('check') : ''}</span></li>`).join('')}</ul>` : '<div class="empty">Scan the boards; the gap analysis fills this in.</div>'}
    </section>
    <section class="card">
      <div class="card-head"><h2>Sources</h2><a class="small" href="#sources">Postings kept, last scan · manage</a></div>
      ${S.scan.stats.length ? `<div class="sources">${S.scan.stats.map((s) => { const known = S.sources.entries.some((x) => x.name === s.name); return `<${known ? `a href="${srcUrl(s.name)}"` : 'div'} class="src${s.status === 'ok' ? (s.count ? '' : ' none') : ' bad'}" title="${esc(s.error || '')}"><span class="clip">${esc(s.name)}</span><b class="num">${s.status === 'ok' ? s.count : 'failed'}</b></${known ? 'a' : 'div'}>`; }).join('')}</div>` : '<div class="empty">No scan yet.</div>'}
    </section>
  </div>`;
}

