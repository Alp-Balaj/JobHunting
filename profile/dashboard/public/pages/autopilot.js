// Tab: autopilot. Watch and control autopilot/ from the desk (server side: dashboard/autopilot.mjs).
// Everything from postings and forms is untrusted text: esc() everywhere, links only through apLink (http/https).
'use strict';

(function () {
  const LIVE_PHRASE = 'SUBMIT FOR REAL';   // the server compares against its own copy
  const AP = { st: null, dec: null, needs: null, shots: null, ans: null, out: null, err: null, filter: '', view: 'activity', busy: '', loadedAt: 0, draft: {}, ansDraft: null, timer: null };
  const EV = { submitted: 'Submitted', 'dry-run': 'Dry run', 'needs-you': 'Needs you', unconfirmed: 'Unconfirmed', skipped: 'Skipped', gone: 'Gone', error: 'Error' };
  const FILTERS = ['', 'submitted', 'dry-run', 'needs-you', 'unconfirmed', 'skipped', 'gone', 'error'];
  const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const apLink = (u, text) => (/^https?:\/\//i.test(String(u ?? '')) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text || u)}</a>` : '');
  const pct = (n) => Math.round(Number(n) * 100);

  async function get(p) { return api(p); }
  async function post(body) { return api('/api/autopilot', { method: 'POST', body: JSON.stringify(body) }); }

  async function refresh(all) {
    try {
      const q = AP.filter ? `&status=${encodeURIComponent(AP.filter)}` : '';
      const [st, dec, needs, shots, out] = await Promise.all([get('/api/autopilot'), get(`/api/autopilot/decisions?limit=40${q}`), get('/api/autopilot/needs-you'), get('/api/autopilot/screens'), get('/api/autopilot/output')]);
      const liveChanged = (AP.st?.live) !== st.live || (AP.st?.needsYou) !== st.needsYou;
      Object.assign(AP, { st, dec, needs: needs.items, shots: shots.items, out, err: null, loadedAt: Date.now() });
      if (all) AP.ans = null;
      if (liveChanged) paintNav.last = null;
    } catch (e) { AP.err = e.message || 'Could not load autopilot'; }
    if (tabOf() === 'autopilot') render();
  }
  async function loadAnswers() { try { AP.ans = await get('/api/autopilot/answers'); } catch (e) { AP.err = e.message; } if (tabOf() === 'autopilot') render(); }
  // The sidebar only needs the status (LIVE badge, jobs waiting): a light check while the desk is open on any tab.
  async function navStatus() { if (tabOf() === 'autopilot') return; try { const st = await get('/api/autopilot'); const ch = AP.st?.live !== st.live || AP.st?.needsYou !== st.needsYou; AP.st = st; if (ch) { paintNav.last = null; paintNav(tabOf()); } } catch { /* the tab shows errors */ } }
  const boot = setInterval(() => { if (typeof S !== 'undefined' && S) { clearInterval(boot); navStatus(); setInterval(navStatus, 45000); } }, 500);

  function enter() {
    if (!AP.timer) AP.timer = setInterval(() => { if (tabOf() !== 'autopilot') { clearInterval(AP.timer); AP.timer = null; return; } if (AP.view === 'activity' && document.visibilityState === 'visible' && !AP.busy) refresh(); }, 5000);
    if (!AP.loadedAt || Date.now() - AP.loadedAt > 4000) refresh();
    if (AP.view === 'settings' && !AP.ans) loadAnswers();
  }

  async function control(label, body, ok) {
    if (AP.busy) return; AP.busy = label; render();
    try { const r = await post(body); AP.st = r.status ? r.status : (r.state ? r : AP.st); toast(typeof ok === 'function' ? ok(r) : ok); paintNav.last = null; }
    catch (e) { toast(e.message, { error: true }); }
    AP.busy = ''; await refresh();
  }

  const stateLine = (st) => {
    if (!st.available) return ['off', 'Not installed', 'autopilot/ is not on this desk.'];
    if (st.state === 'stopped') return ['stopped', 'Stopped', st.process.alive ? 'Ending the running process…' : 'The STOP file is present. Start removes it.'];
    if (st.state === 'running') return ['running', st.process.mode === 'once' ? 'Running one cycle' : 'Running', `Started ${when(st.process.startedAt)}${st.process.stopping ? ', stopping' : ''}.`];
    return ['idle', 'Idle', st.process.last ? `Last process ended ${when(st.process.last.at)} (${st.process.last.code === 0 ? 'clean' : `exit ${st.process.last.code ?? st.process.last.signal ?? '?'}`}).` : 'Nothing is running from this desk.'];
  };
  const resultText = (c) => { const bits = Object.entries(c.result || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${(EV[k] || k).toLowerCase()}`); return bits.length ? bits.join(', ') : 'nothing to do'; };

  function head(st) {
    const live = st && st.live;
    return `<header class="head"><div><h1>Autopilot</h1><p class="lede">Applies on its own to Greenhouse, Lever and Ashby postings that fit, and stops for you at anything it has no answer for. It never guesses.</p></div>
      ${st ? `<span class="au-mode ${live ? 'live' : 'dry'}" role="status">${live ? 'LIVE: real applications are sent' : 'Dry run: nothing is sent'}</span>` : ''}</header>`;
  }

  function control_bar(st) {
    const [cls, title, sub] = stateLine(st); const running = st.process.alive; const b = AP.busy;
    const dis = (x) => (b || !st.available || x ? ' disabled' : '');
    return `<section class="card au-bar" aria-label="Status and controls">
      <div class="au-state ${cls}"><i class="au-dot" aria-hidden="true"></i><div><b>${esc(title)}</b><span class="sub">${esc(sub)}</span></div></div>
      <div class="au-ctl">
        ${st.state === 'running' || running ? `<button class="btn danger" data-act="au-stop"${dis()}>${I('x')}Stop</button>` : `<button class="btn primary" data-act="au-start"${dis()}>Start</button>`}
        <button class="btn" data-act="au-once"${dis(running || st.stopFile)} title="${st.stopFile ? 'Stopped: press Start first' : 'Scan, score and apply once, then stop'}">Run one cycle</button>
        <div class="seg" role="group" aria-label="Mode"><button type="button" class="${st.live ? '' : 'active'}" data-act="au-dry"${b ? ' disabled' : ''}>Dry run</button><button type="button" class="${st.live ? 'active live' : ''}" data-act="au-live"${b ? ' disabled' : ''}>Live</button></div>
      </div></section>`;
  }

  function figures(st) {
    const d = st.caps.perDay; const p = d.max ? Math.min(100, Math.round((d.used / d.max) * 100)) : 0;
    const t = st.today; const c = st.lastCycle;
    return `<section class="au-figs" aria-label="Today">
      <div class="au-fig"><span class="au-k">Today vs daily cap</span><b class="num">${d.used}<small> / ${d.max}</small></b><span class="au-meter" aria-hidden="true"><i style="width:${p}%"></i></span><span class="sub">${st.live ? 'submitted + unconfirmed' : 'dry runs count too'}; ${st.caps.perCompany} per company</span></div>
      <div class="au-fig"><span class="au-k">Today</span><b class="num">${t.submitted}<small> sent</small></b><span class="sub num">${t['dry-run']} dry-run · ${t['needs-you']} need you · ${t.skipped} skipped · ${t.error} errors</span></div>
      <div class="au-fig"><span class="au-k">Last cycle</span><b>${c ? esc(when(c.ts)) : 'never'}</b><span class="sub">${c ? `${esc(resultText(c))}${c.eligible != null ? `, ${c.eligible} eligible` : ''}${c.dry_run ? ' (dry run)' : ''}` : 'No cycle in the log yet.'}</span></div>
      <div class="au-fig"><span class="au-k">Threshold · interval</span><b class="num">${pct(st.config.threshold)}%<small> · ${st.config.interval_minutes} min</small></b><span class="sub">fit score needed · wait between cycles</span></div>
    </section>${st.lastProblem ? `<p class="au-problem" role="alert"><b>${esc(st.lastProblem.event)}</b> ${esc(when(st.lastProblem.ts))}: ${esc(st.lastProblem.text)}</p>` : ''}`;
  }

  function item(e) {
    const link = apLink(e.url, 'open posting');
    return `<li class="au-item"><span class="au-ev" data-ev="${esc(e.event)}">${esc(EV[e.event] || e.event)}</span>
      <div class="grow"><div class="au-t"><b>${esc(e.company || 'Unknown company')}</b> <span>${esc(e.title)}</span></div>
      ${e.reason ? `<div class="sub">${esc(e.reason)}</div>` : ''}
      ${e.missing.length ? `<div class="au-miss">Missing: ${e.missing.map((m) => `<code>${esc(m)}</code>`).join(' ')}</div>` : ''}
      <div class="sub au-meta">${esc(when(e.ts))}${e.score != null ? ` · fit ${pct(e.score)}%` : ''}${e.ats ? ` · ${esc(e.ats)}` : ''}${link ? ` · ${link}` : ''}${e.screenshot ? ` · <button type="button" class="linkish" data-act="au-shot" data-name="${esc(e.screenshot)}">screenshot</button>` : ''}</div></div></li>`;
  }

  function feed(st) {
    const d = AP.dec;
    const filters = `<div class="seg au-filters" role="group" aria-label="Filter decisions">${FILTERS.map((f) => `<button type="button" class="${AP.filter === f ? 'active' : ''}" data-act="au-filter" data-status="${esc(f)}">${esc(f ? EV[f] : 'All')}${f && st.allTime[f] ? ` <span class="n">${st.allTime[f]}</span>` : ''}</button>`).join('')}</div>`;
    const empty = AP.filter ? `<p class="empty">No ${esc((EV[AP.filter] || AP.filter).toLowerCase())} decisions in the log.</p>` : '<p class="empty">Nothing decided yet. A cycle writes one line per job it considers; run one cycle, or press Start.</p>';
    return `<section class="card" aria-labelledby="au-feed-h"><div class="card-head"><h2 id="au-feed-h">Decisions</h2><span class="aside num">${d ? `${d.items.length} of ${d.total}` : ''}</span></div>${filters}
      ${d && d.items.length ? `<ul class="au-list">${d.items.map(item).join('')}</ul>${d.total > d.items.length ? `<p class="sub au-more">Newest ${d.items.length} shown. <button class="btn small" data-act="au-older">Show older</button></p>` : ''}` : empty}</section>`;
  }

  function needs() {
    const n = AP.needs || [];
    return `<section class="card au-needs" aria-labelledby="au-needs-h"><div class="card-head"><h2 id="au-needs-h">Needs you</h2><span class="aside num">${n.length}</span></div>
      <p class="card-note">Nothing was submitted for these. Fix the answer or apply by hand; changing answers retries them.</p>
      ${n.length ? `<ul class="au-list">${n.map((e) => `<li class="au-item"><div class="grow"><div class="au-t"><b>${esc(e.company || 'Unknown company')}</b> <span>${esc(e.title)}</span></div><div class="sub">${esc(e.reason || 'no reason logged')}</div>${e.missing.length ? `<div class="au-miss">Missing: ${e.missing.map((m) => `<code>${esc(m)}</code>`).join(' ')}</div>` : ''}<div class="sub au-meta">${esc(when(e.ts))}${apLink(e.url, 'open posting') ? ` · ${apLink(e.url, 'open posting')}` : e.url ? '' : ' · no link'}</div></div></li>`).join('')}</ul>` : '<p class="empty">Nothing is waiting for you.</p>'}</section>`;
  }

  function shots() {
    const s = AP.shots || [];
    return `<section class="card" aria-labelledby="au-shots-h"><div class="card-head"><h2 id="au-shots-h">Form screenshots</h2><span class="aside num">${s.length}</span></div>
      <p class="card-note">What the form looked like when autopilot stopped, newest first. In a dry run this is the filled form, before the submit button.</p>
      ${s.length ? `<ul class="au-shots">${s.map((x) => `<li><button type="button" class="au-shot" data-act="au-shot" data-name="${esc(x.name)}" aria-label="Open screenshot: ${esc(x.company || x.name)}"><img loading="lazy" alt="" src="/api/autopilot/screen/${encodeURIComponent(x.name)}"></button><span class="au-cap"><b>${esc(x.company || 'Unknown company')}</b><span class="sub">${esc(x.event ? EV[x.event] || x.event : '')} · ${esc(when(x.at))}</span></span></li>`).join('')}</ul>` : '<p class="empty">No screenshots yet. A dry run saves one per form it fills.</p>'}</section>`;
  }

  function outputBox() {
    const o = AP.out; if (!o || !o.lines.length) return '';
    return `<details class="card au-out"><summary>Process output${o.alive ? ' (live)' : ''}</summary><pre class="runlog">${esc(o.lines.join('\n'))}</pre></details>`;
  }

  function settings(st) {
    const r = st.rules; const v = (k) => (AP.draft[k] ?? st.config[k]);
    const row = (k, label, hint, step) => `<label class="au-field"><span><b>${label}</b><span class="sub">${hint}</span></span><input type="text" inputmode="decimal" id="au-cfg-${k}" data-cfg="${k}" value="${esc(v(k))}" ${step ? `data-step="${step}"` : ''} autocomplete="off"></label>`;
    const a = AP.ans;
    return `<div class="au-settings">
      <section class="card" aria-labelledby="au-cfg-h"><div class="card-head"><h2 id="au-cfg-h">Limits</h2></div>
        <p class="card-note">Saved to autopilot/config.yml (comments are kept). A running loop reads them when it next starts.</p>
        ${row('threshold', 'Fit threshold', `0 to 1; a posting needs this score to be applied for (${esc(r.threshold.min)}–${esc(r.threshold.max)})`)}
        ${row('max_per_day', 'Per day', `Applications per local day, at most ${r.max_per_day.max}`)}
        ${row('max_per_company', 'Per company', `Applications ever to one company, ${r.max_per_company.min}–${r.max_per_company.max}`)}
        ${row('interval_minutes', 'Interval (minutes)', `Wait between cycles, at least ${r.interval_minutes.min}`)}
        <div class="au-save"><button class="btn primary" data-act="au-cfg-save"${AP.busy ? ' disabled' : ''}>Save limits</button></div></section>
      <section class="card" aria-labelledby="au-ans-h"><div class="card-head"><h2 id="au-ans-h">Answers</h2><span class="aside">autopilot/answers.yml</span></div>
        <p class="card-note">What it may type into forms. An empty value means not answered: a required field without one stops that job as needs-you. Sections: identity, standard, custom (match regex → answer). No restart needed.</p>
        ${a ? `<textarea id="au-ans" class="au-yaml" rows="22" spellcheck="false" aria-label="answers.yml">${esc(AP.ansDraft ?? a.text)}</textarea><div class="au-save"><span class="sub" id="au-ans-n"></span><button class="btn" data-act="au-ans-reset">Revert</button><button class="btn primary" data-act="au-ans-save"${AP.busy ? ' disabled' : ''}>Save answers</button></div>` : '<div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line w70"></div>'}</section></div>`;
  }

  function view() {
    const st = AP.st;
    if (!st && AP.err) return `${head(null)}<div class="card"><div class="empty">Autopilot could not load: ${esc(AP.err)} <button class="btn small" data-act="au-retry">Try again</button></div></div>`;
    if (!st) return `${head(null)}<div class="au-skel" aria-hidden="true"><div class="skeleton sk-line w40"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line w70"></div></div>`;
    const tabs = `<div class="seg au-views" role="group" aria-label="Autopilot sections"><button type="button" class="${AP.view === 'activity' ? 'active' : ''}" data-act="au-view" data-v="activity">Activity</button><button type="button" class="${AP.view === 'settings' ? 'active' : ''}" data-act="au-view" data-v="settings">Limits &amp; answers</button></div>`;
    return `${head(st)}${AP.err ? `<p class="au-problem" role="alert">Refresh failed: ${esc(AP.err)}</p>` : ''}${control_bar(st)}${tabs}
      ${AP.view === 'settings' ? settings(st) : `${figures(st)}<div class="au-cols">${feed(st)}${needs()}</div>${shots()}${outputBox()}`}`;
  }

  function showShot(name) {
    const x = (AP.shots || []).find((s) => s.name === name); const url = `/api/autopilot/screen/${encodeURIComponent(name)}`;
    modal(`<h2>${esc(x?.company || 'Form screenshot')}</h2><p class="sheet-note">${esc(x?.reason || '')}${x?.url && apLink(x.url) ? ` ${apLink(x.url, 'open posting')}` : ''}</p><div class="au-big"><img alt="Screenshot of the application form" src="${url}"></div><div class="sheet-foot"><button class="btn" id="m-cancel">Close</button></div>`, (box) => { $('#m-cancel', box).onclick = closeModal; });
  }

  function askLive() {
    const st = AP.st; const phrase = LIVE_PHRASE;
    modal(`<h2>Go live?</h2>
      <p class="sheet-note warn" style="display:block">With live mode on, autopilot <b>submits real job applications</b> in your name, with your master CV and the answers in answers.yml. Submitted applications cannot be taken back.</p>
      <p class="sheet-note">Caps: at most <b>${st.caps.perDay.max}</b> a day, <b>${st.caps.perCompany}</b> per company. Fit threshold ${pct(st.config.threshold)}%. The STOP button ends it at the next step.</p>
      <label class="au-confirm"><span>Type <code>${esc(phrase)}</code> to confirm</span><input type="text" id="au-phrase" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
      ${SHEET_ERR}<div class="sheet-foot"><button class="btn" id="m-cancel">Keep dry run</button><button class="btn primary danger" id="m-ok" disabled>Go live</button></div>`, (box) => {
      const inp = $('#au-phrase', box), ok = $('#m-ok', box);
      inp.oninput = () => { ok.disabled = inp.value !== phrase; };
      inp.onkeydown = (e) => { if (e.key === 'Enter' && !ok.disabled) ok.click(); };
      $('#m-cancel', box).onclick = closeModal;
      ok.onclick = async () => {
        const typed = inp.value; ok.disabled = true;
        try { await post({ op: 'dry_run', dry_run: false, confirm: typed }); closeModal(); toast('Autopilot is LIVE', { error: true }); paintNav.last = null; await refresh(); }
        catch (e) { sheetError(box, e.message); ok.disabled = inp.value !== phrase; }
      };
      inp.focus();
    });
  }

  Object.assign(ACTS, {
    'au-retry': () => { AP.err = null; refresh(); },
    'au-view': (d) => { AP.view = d.v; if (d.v === 'settings') { AP.draft = {}; AP.ansDraft = null; AP.ans = null; loadAnswers(); } render(); },
    'au-filter': (d) => { AP.filter = d.status; refresh(); },
    'au-older': async () => { const d = AP.dec; try { const q = AP.filter ? `&status=${encodeURIComponent(AP.filter)}` : ''; const more = await get(`/api/autopilot/decisions?limit=100&offset=${d.items.length}${q}`); d.items.push(...more.items); d.total = more.total; render(); } catch (e) { toast(e.message, { error: true }); } },
    'au-shot': (d) => showShot(d.name),
    'au-start': async () => { if (AP.st.live && !(await confirmSheet({ title: 'Start in live mode?', note: `Autopilot will submit real applications, up to ${AP.st.caps.perDay.max} a day.`, ok: 'Start live', danger: true }))) return; control('start', { op: 'start' }, 'Autopilot started'); },
    'au-stop': () => control('stop', { op: 'stop' }, 'Stopped: STOP file written'),
    'au-once': async () => { if (AP.st.live && !(await confirmSheet({ title: 'Run one live cycle?', note: 'This can submit real applications.', ok: 'Run live', danger: true }))) return; control('once', { op: 'once' }, 'One cycle started'); },
    'au-dry': () => { if (!AP.st.live) return; control('dry', { op: 'dry_run', dry_run: true }, (r) => (r.killed ? 'Dry run on; the live process was ended, press Start again' : 'Dry run on')); },
    'au-live': () => { if (AP.st.live) return; askLive(); },
    'au-cfg-save': async () => {
      const values = {}; for (const el of $$('[data-cfg]')) values[el.dataset.cfg] = el.value.trim();
      if (AP.busy) return; AP.busy = 'cfg'; render();
      try { const r = await post({ op: 'config', values }); AP.draft = {}; toast(r.restartNeeded ? 'Saved; applies when autopilot next starts' : 'Saved'); }
      catch (e) { toast(e.message, { error: true }); }
      AP.busy = ''; await refresh();
    },
    'au-ans-save': async () => {
      const text = $('#au-ans').value; if (AP.busy) return; AP.busy = 'ans'; render();
      try { await post({ op: 'answers', text }); AP.ans = { ...AP.ans, text }; AP.ansDraft = null; toast('Answers saved'); }
      catch (e) { AP.ansDraft = text; toast(e.message, { error: true }); }
      AP.busy = ''; render();
    },
    'au-ans-reset': () => { AP.ansDraft = null; render(); },
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'au-ans') { AP.ansDraft = e.target.value; const n = $('#au-ans-n'); if (n) n.textContent = `${new Blob([e.target.value]).size} bytes`; }
    else if (e.target.dataset?.cfg) AP.draft[e.target.dataset.cfg] = e.target.value;
  });

  window.DeskAutopilot = {
    view, enter,
    nav: () => (AP.st ? [AP.st.needsYou, 'jobs waiting for you'] : null),
    live: () => !!AP.st?.live,
  };
  window.DeskStates.autopilot = { loading: () => `${head(null)}<div class="au-skel" aria-hidden="true"><div class="skeleton sk-line w40"></div><div class="skeleton sk-line"></div></div>`, error: (m) => `${head(null)}<div class="card"><div class="empty">The desk could not load: ${esc(m)} <button class="btn small" data-act="retry">Try again</button></div></div>` };
})();
