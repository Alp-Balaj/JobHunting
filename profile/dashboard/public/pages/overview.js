// Tab: overview. Owns this page's render + handlers. Shared helpers live in app.js.
'use strict';

// ───────────────────────────── overview ─────────────────────────────
// "Acme, Beta +3": a short summary that reads on touch, where a tooltip does not.
const names = (list, max = 2) => { const u = [...new Set(list)]; return u.length <= max ? u.join(', ') : `${u.slice(0, max).join(', ')} +${u.length - max}`; };

// What is waiting on Alp, most pressing first. One row per kind of thing, each with the place to deal with it.
// Follow-ups and interviews that the agenda card already lists are left out here, so the page has one "do this first".
function nextUp() {
  const out = []; const jobs = S.jobs.filter((j) => !j.hidden); const apps = S.applications; const open = apps.filter(isOpen);
  const ag = S.agenda || [];
  const inAgenda = (kind, a) => ag.some((i) => i.kind === kind && i.slug === a.slug);
  const due = open.filter((x) => x.health?.followUpDue && !inAgenda('follow-up', x));
  if (due.length) out.push({ icon: 'send', tone: 'learn', title: plural(due.length, 'follow-up due', 'follow-ups due'), sub: names(due.map((a) => a.company)), go: '#applications', cta: 'Open' });
  const week = open.filter((x) => isDay(x.interview) && daysTo(x.interview) >= 0 && daysTo(x.interview) <= 7 && !inAgenda('interview', x)).sort((x, y) => (x.interview < y.interview ? -1 : 1));
  if (week.length) out.push({ icon: 'calendar', tone: 'have', title: week.length === 1 ? `Interview with ${week[0].company} ${until(week[0].interview)}` : `${week.length} interviews this week`, sub: week.length === 1 ? shortDate(week[0].interview) : names(week.map((a) => a.company)), go: '#applications', cta: 'Open' });
  // New since the last visit; on a first run there is no last visit, so the last scan's new postings stand in.
  const workNew = jobs.filter((j) => isFresh(j) && !j.application && workable(j));
  if (workNew.length) out.push({ icon: 'inbox', tone: 'have', title: `${plural(workNew.length, 'new eligible job', 'new eligible jobs')} ${LAST_VISIT ? 'since your last visit' : 'in the last scan'}`, sub: names(workNew.map((j) => j.company), 3), go: '#jobs', scope: 'new', elig: 'workable', cta: 'Review' });
  const waiting = open.filter((x) => ['sent', 'applied'].includes(x.status) && !x.health?.followUpDue);
  if (waiting.length) out.push({ icon: 'send', tone: 'tint', title: plural(waiting.length, 'application awaiting a reply', 'applications awaiting a reply'), sub: names(waiting.map((a) => a.company)), go: '#applications', cta: 'Open' });
  const stale = open.filter((x) => x.health?.stale);
  if (stale.length) out.push({ icon: 'alert', tone: 'learn', title: plural(stale.length, 'stale application', 'stale applications'), sub: names(stale.map((a) => a.company)), go: '#applications', cta: 'Open' });
  if (!S.scan.scannedAt) out.push({ icon: 'refresh', tone: 'tint', title: 'No scan yet', sub: 'Scan the boards to fill the desk', act: 'scan', cta: 'Scan now' });
  else if (Date.now() - new Date(S.scan.scannedAt).getTime() > 20 * 3.6e6) out.push({ icon: 'refresh', title: `The last scan was ${ago(S.scan.scannedAt)}`, sub: 'Boards change daily', act: 'scan', cta: 'Scan now' });
  const watched = jobs.filter((j) => j.isNew && !j.application && SCOPES.tracked(j)); const at = [...new Set(watched.map((j) => j.companyKey))];
  if (watched.length) out.push({ icon: 'building', tone: 'tint', title: `${plural(watched.length, 'new posting')} at ${at.length === 1 ? watched[0].company : 'companies you track'}`, sub: at.length === 1 ? names(watched.map((j) => j.title), 1) : names(watched.map((j) => j.company)), go: at.length === 1 ? `#companies/${at[0]}` : '#jobs', scope: at.length === 1 ? '' : 'tracked', cta: 'Open' });
  const wanted = jobs.filter((j) => j.wanted && !j.application);
  if (wanted.length) out.push({ icon: 'star', tone: 'learn', title: wanted.length === 1 ? `Apply to ${wanted[0].company}` : `${wanted.length} wanted postings without an application`, sub: names(wanted.map((j) => j.company)), go: '#jobs', scope: 'wanted', cta: 'Open' });
  const drafts = apps.filter((a) => a.status === 'saved');
  if (drafts.length) out.push({ icon: 'pencil', title: drafts.length === 1 ? `Finish and send the ${drafts[0].company} CV` : `${drafts.length} saved CVs not sent yet`, sub: names(drafts.map((a) => a.company)), go: drafts.length === 1 ? `#cvs/${drafts[0].slug}` : '#applications', cta: 'Open' });
  const failed = S.scan.stats.filter((s) => s.status !== 'ok');
  if (failed.length) out.push({ icon: 'alert', tone: 'gap', title: `${plural(failed.length, 'source')} failed in the last scan`, sub: names(failed.map((s) => s.name)), go: '#sources', cta: 'Open' });
  return out;
}

// What the last render showed: a count that changed ticks, and a bar grows from where it was (not from zero on every redraw).
const ovPrev = { n: {}, w: {} };
const OV_TONE = { scanned: 'tint', described: 'ink', wanted: 'learn', saved: 'saved', applied: 'applied', interviews: 'interview' };
const OV_AG_ICON = { 'follow-up': 'send', interview: 'calendar', outcome: 'alert', ghost: 'alert' };

function ovAgendaItem(it, first) {
  const a = S.applications.find((x) => x.slug === it.slug);
  const n = daysTo(it.date); const late = Math.abs(n); const days = a?.health?.daysSinceSent;
  const what = it.kind === 'follow-up' ? (n < 0 ? `Follow-up was due ${late} ${late === 1 ? 'day' : 'days'} ago` : n === 0 ? 'Follow-up due today' : `Follow-up due ${until(it.date)}`)
    : it.kind === 'interview' ? `Interview ${until(it.date)}, ${shortDate(it.date)}`
      : it.kind === 'outcome' ? `Interview ${shortDate(it.date)} passed: what happened?`
        : `${days != null ? `No reply after ${days} days` : 'No reply yet'}, ghosted?`;
  const id = `ag-${it.kind}-${it.slug}`;
  const actions = it.kind === 'follow-up'
    ? `<label class="ov-date" for="${esc(id)}"><span>Next follow-up</span><input type="date" id="${esc(id)}" title="Left empty, the next follow-up is a week from now"></label><button class="btn small" data-act="followed-up" data-slug="${esc(it.slug)}" data-for="${esc(id)}">Followed up</button>`
    : it.kind === 'interview' ? '<button class="btn small" data-act="go" data-go="#learning">Prepare</button>'
      : it.kind === 'outcome' ? outcomeBtns(it.slug, 'ag-round')
        : `<button class="btn small" data-act="ghost" data-slug="${esc(it.slug)}" data-days="${esc(days ?? '')}">Mark ghosted</button>`;
  const tone = it.bucket === 'overdue' ? 'gap' : it.kind === 'interview' ? 'have' : 'learn';
  return `<li class="todo ov-ag-item${it.bucket === 'overdue' ? ' late' : ''}" data-company="${esc(it.company)}"><span class="todo-ic ${tone}">${I(OV_AG_ICON[it.kind] || 'alert')}</span><div class="grow"><div class="todo-title">${esc(it.company)} <span class="faint">${esc(it.title)}</span>${first ? ' <span class="chip new ov-first">Do this first</span>' : ''}</div><div class="sub">${esc(what)}</div></div><div class="ov-ag-acts">${actions}</div></li>`;
}

function ovAgenda(items) {
  if (!items.length) return '';
  let k = 0;
  const groups = AG_GROUPS.map(([b, label]) => [b, label, items.filter((x) => x.bucket === b)]).filter(([, , xs]) => xs.length)
    .map(([b, label, xs]) => `<div class="ov-group ${b}"><h3 class="ov-gh">${b === 'overdue' ? I('alert') : ''}${b === 'today' ? '<span class="chip new">Today</span>' : `<span>${label}</span>`}<span class="num ov-gc">${xs.length}</span></h3><ul class="rows stagger">${xs.map((x) => ovAgendaItem(x, k++ === 0)).join('')}</ul></div>`).join('');
  const feed = S.icsPath ? `<details class="ov-feed"><summary>Add these dates to your calendar</summary>${calendarFeed()}</details>` : '';
  return `<section class="card agenda ov-agenda"><div class="card-head"><h2>Due and upcoming</h2><span class="aside num">${items.length}</span></div>${groups}${feed}</section>`;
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
  const agenda = S.agenda || [];
  const clear = !todo.length && !agenda.length;
  const top = S.backlog.slice(0, 8); const most = Math.max(1, ...top.map((b) => b.postings));
  const appTotal = Math.max(1, n('saved') + n('applied') + interviews.length);
  const fresh = jobs.filter(isFresh); const freshWork = fresh.filter((j) => !j.application && workable(j));
  const seen = { n: {}, w: {} };
  const tile = (key, num, k, d, zeroD, go, scope, share) => {
    const pct = Math.round(Math.min(1, share) * 100);
    const changed = key in ovPrev.n && ovPrev.n[key] !== num;
    seen.n[key] = num; seen.w[key] = pct;
    const from = ovPrev.w[key] ?? 0;
    return `<button class="ov-tile is-pressable tone-${OV_TONE[key]}${num ? '' : ' zero'}" data-act="go" data-go="${go}"${scope ? ` data-scope="${scope}"` : ''}><span class="k"><i class="dot"></i>${k}</span><span class="n num${changed ? ' anim-scale-in' : ''}">${num}</span><span class="d">${num ? d : zeroD}</span><span class="ov-meter" aria-hidden="true"><i data-w="${pct}" style="width:${from}%"></i></span></button>`;
  };
  const sinceLine = LAST_VISIT
    ? `<p class="ov-since">${I('inbox')}<span>Since your last visit, ${esc(ago(LAST_VISIT.toISOString()))}: ${fresh.length ? `<b>${plural(fresh.length, 'new posting')}</b>${freshWork.length ? `, <b>${freshWork.length}</b> you can apply to` : ''}.` : 'nothing new on the desk.'}</span>${freshWork.length ? '<button class="btn small quiet" data-act="go" data-go="#jobs" data-scope="new" data-elig="workable">Review</button>' : ''}</p>` : '';
  const html = `
  <div class="ov">
  <header class="head"><div><h1>Overview</h1><p class="lede">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}. ${S.scan.scannedAt ? `Last scan ${ago(S.scan.scannedAt)} across ${plural(okSources, 'source')}.` : 'No scan yet.'}</p>${sinceLine}</div></header>
  <div class="pipe ov-pipe" role="group" aria-label="Pipeline, from scanned postings to interviews">
    <section class="ov-grp" aria-labelledby="ov-g1"><h2 class="ov-gl" id="ov-g1">On the desk</h2><div class="ov-tiles">
      ${tile('scanned', jobs.length, 'Scanned', S.scan.scannedAt ? 'postings on the desk' : 'run a scan', 'Run a scan to fill the desk', '#jobs', 'all', jobs.length ? 1 : 0)}
      ${tile('described', withJd, 'Described', 'full text fetched', 'No full texts fetched yet', '#jobs', 'all', withJd / Math.max(1, jobs.length))}
      ${tile('wanted', wanted, 'Wanted', 'starred for a CV', 'Star a posting to want it', '#jobs', wanted ? 'wanted' : 'all', wanted / Math.max(1, jobs.length))}
    </div></section>
    <section class="ov-grp apps" aria-labelledby="ov-g2"><h2 class="ov-gl" id="ov-g2">Applications</h2><div class="ov-tiles">
      ${tile('saved', n('saved'), 'Saved', 'CV written, not sent', 'No CV waiting to be sent', '#applications', '', n('saved') / appTotal)}
      ${tile('applied', n('applied'), 'Applied', 'waiting to hear back', 'Nothing waiting for a reply', '#applications', '', n('applied') / appTotal)}
      ${tile('interviews', interviews.length, 'Interviews', next ? `next: ${esc(next.company)} ${until(next.interview)}` : n('offer') ? plural(n('offer'), 'offer') : 'none scheduled', 'None scheduled', '#applications', '', interviews.length / appTotal)}
    </div></section>
  </div>
  ${clear ? `<section class="card ov-clear anim-fade"><span class="ov-clear-ic">${I('check')}</span><div class="grow"><h2>You are clear</h2><p class="sub">No follow-ups, interviews or new postings need you. A fresh scan is the next step.</p></div><div class="ov-clear-acts"><button class="btn primary" data-act="scan">${I('refresh')}Scan now</button><button class="btn" data-act="go" data-go="#jobs" data-scope="all">Browse jobs</button></div></section>` : ovAgenda(agenda)}
  <div class="cols">
    ${todo.length ? `<section class="card ov-next">
      <div class="card-head"><h2>Next up</h2><span class="aside num">${todo.length}</span></div>
      <ul class="rows stagger">${todo.map((t) => `<li class="todo"><span class="todo-ic ${t.tone || ''}">${I(t.icon)}</span><div class="grow"><div class="todo-title">${esc(t.title)}</div>${t.sub ? `<div class="sub" title="${esc(t.sub)}">${esc(t.sub)}</div>` : ''}</div>${t.cta ? `<button class="btn small" data-act="${t.act || 'go'}"${t.go ? ` data-go="${esc(t.go)}"` : ''}${t.scope ? ` data-scope="${t.scope}"` : ''}${t.elig ? ` data-elig="${t.elig}"` : ''}>${t.cta}</button>` : ''}</li>`).join('')}</ul>
    </section>` : ''}
    <section class="card">
      <div class="card-head"><h2>Before the interview</h2><span class="aside">${plural(committed.length, 'skill')} committed on CVs</span></div>
      ${committed.length ? `<ul class="rows stagger">${committed.map((s) => `<li><span class="chip ${esc(s.state)}">${esc(nm(s.name))}</span><span class="grow clip small muted">${esc(s.app.company)}${s.app.interview ? `, interview ${until(s.app.interview)}` : ''}</span>${lesson(s.id, s.hasPack, true)}</li>`).join('')}</ul>`
      : '<div class="empty">Nothing committed yet. Skills you lack that a tailored CV lists land here.</div>'}
    </section>
    <section class="card">
      <div class="card-head"><h2>What the market wants</h2>${S.backlog.length ? `<a class="small" href="#learning">All ${S.backlog.length}</a>` : ''}</div>
      ${top.length ? `<p class="sub ov-lede">Skills you lack, by how many postings name them.</p><details class="ov-how"><summary>How this is counted</summary><p class="card-note">Counts only jobs you can do from Kosovo.</p></details><ul class="rows bars ov-bars">${top.map((b) => { const pct = Math.round((b.postings / most) * 100); const key = `bar-${b.name}`; seen.w[key] = pct; return `<li><span class="clip"><span class="chip ${esc(b.state)}">${esc(nm(b.name))}</span></span><span class="track ${esc(b.state)}"><i data-w="${pct}" style="width:${ovPrev.w[key] ?? 0}%"></i></span><span class="count num">${b.postings}</span><span class="lesson ok${b.hasPack ? '' : ' nopack'}" title="${b.hasPack ? 'A lesson is in brian-brennt' : 'No lesson yet'}">${b.hasPack ? `${I('check')}<span class="visually-hidden">Lesson ready</span>` : '<span class="visually-hidden">No lesson yet</span>'}</span></li>`; }).join('')}</ul>` : '<div class="empty">Scan the boards; the gap analysis fills this in.</div>'}
    </section>
  </div>
  <section class="card ov-sources">
    <div class="card-head"><h2>Sources</h2><a class="small" href="#sources">${S.scan.stats.length ? `${okSources} of ${S.scan.stats.length} ok · ` : ''}Postings kept, last scan · manage</a></div>
    ${S.scan.stats.length ? `<div class="sources">${S.scan.stats.map((s) => { const known = S.sources.entries.some((x) => x.name === s.name); return `<${known ? `a href="${srcUrl(s.name)}"` : 'div'} class="src${s.status === 'ok' ? (s.count ? '' : ' none') : ' bad'}" title="${esc(s.error || '')}"><span class="clip">${esc(s.name)}</span><b class="num">${s.status === 'ok' ? s.count : 'failed'}</b></${known ? 'a' : 'div'}>`; }).join('')}</div>` : `<div class="empty-act"><p class="sub">No scan yet.</p><button class="btn small" data-act="scan">${I('refresh')}Scan now</button></div>`}
  </section>
  </div>`;
  ovPrev.n = { ...ovPrev.n, ...seen.n }; ovPrev.w = { ...ovPrev.w, ...seen.w };
  requestAnimationFrame(() => requestAnimationFrame(() => document.querySelectorAll('.ov [data-w]').forEach((el) => { el.style.width = `${el.dataset.w}%`; })));
  return html;
}

// A finished agenda item leaves with a short slide-fade and a toast, instead of vanishing on the redraw.
const OV_DONE = { 'followed-up': (c) => `Followed up with ${c}`, ghost: (c) => `${c} marked ghosted`, outcome: (c) => `${c} updated` };
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.ov-ag-item [data-act]'); const kind = b?.dataset.act;
  if (!b || !OV_DONE[kind] || b.dataset.exiting) return;
  const li = b.closest('.ov-ag-item');
  e.stopImmediatePropagation(); e.preventDefault();
  b.dataset.exiting = '1'; li.classList.add('leaving'); toast(OV_DONE[kind](li.dataset.company || 'Application'));
  setTimeout(() => { if (b.isConnected) b.click(); }, 160);
}, true);
