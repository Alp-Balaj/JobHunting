/* Stats tab: response rate, time to reply, funnel, breakdowns. Fetches /api/stats (lib/stats.mjs) and draws it.
   Uses the desk's globals from app.js: api, render, esc, I. One hue (the desk's tint); counts always sit beside percentages. */
(function () {
  let D = null, err = null, loading = false, at = 0;
  const pct = (n, of) => (of ? Math.round((n / of) * 100) + '%' : '—');
  const frac = (r) => r.n + '/' + r.of + ' · ' + pct(r.n, r.of);
  const REMOTE = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Unknown' };
  const dayLabel = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

  async function load(force) {
    if (loading || (!force && D && Date.now() - at < 30000)) return;
    loading = true;
    try { D = await api('/api/stats'); err = null; } catch (e) { err = e.message || 'Could not load stats'; }
    loading = false; at = Date.now(); render();
  }

  const tile = (label, value, sub, hint) => `<div class="st-tile card" title="${esc(hint || '')}"><div class="st-k">${esc(label)}</div><div class="st-v num">${value}</div><div class="st-s num">${sub}</div></div>`;

  function funnel(f) {
    return `<ol class="st-funnel">${f.map((s, i) => `<li>
      <div class="st-fl"><span>${esc(s.stage)}</span><span class="num">${s.count}${s.ofSent !== null ? ' · ' + Math.round(s.ofSent * 100) + '% of sent' : ''}</span></div>
      <div class="st-track"><div class="st-fill" style="width:${Math.max(s.ofSent ? s.ofSent * 100 : 0, s.count ? 1.5 : 0)}%"></div></div>
      ${i ? `<div class="st-conv num">${s.prev ? s.count + '/' + s.prev + ' · ' + Math.round(s.fromPrev * 100) + '% of ' + esc(f[i - 1].stage.toLowerCase()) : 'no ' + esc(f[i - 1].stage.toLowerCase()) + ' yet'}</div>` : ''}
    </li>`).join('')}</ol>`;
  }

  function weekly(w) {
    const max = Math.max(1, ...w.map((x) => x.count));
    return `<div class="st-weeks" role="img" aria-label="Applications sent per week">${w.map((x) => `<div class="st-col" title="Week of ${dayLabel(x.week)}: ${x.count} sent" tabindex="0"><span class="st-n num">${x.count || ''}</span><span class="st-bar" style="height:${(x.count / max) * 100}%"></span><span class="st-d">${dayLabel(x.week)}</span></div>`).join('')}</div>
      <table class="sr-only"><caption>Applications sent per week</caption>${w.map((x) => `<tr><th>${x.week}</th><td>${x.count}</td></tr>`).join('')}</table>`;
  }

  function breakdown(rows, label) {
    if (!rows.length) return '<div class="empty">Nothing yet.</div>';
    const max = Math.max(...rows.map((r) => r.sent));
    return `<ul class="st-rows">${rows.map((r) => `<li><div class="st-rl"><span class="clip">${esc(label(r.key))}</span><span class="num">${r.responded}/${r.sent} replied · ${pct(r.responded, r.sent)}</span></div>
      <div class="st-track" style="width:${(r.sent / max) * 100}%" title="${r.sent} sent, ${r.responded} replied, ${r.interview} interview, ${r.offer} offer"><div class="st-fill" style="width:${r.sent ? (r.responded / r.sent) * 100 : 0}%"></div></div>
      <div class="st-conv num">${r.interview} interview · ${r.offer} offer</div></li>`).join('')}</ul>`;
  }

  function view() {
    load();
    const head = `<div class="head"><div><h1>Stats</h1><p class="lede">What your sent applications have done: who answers, how fast, and where they drop out.</p></div><button class="btn small" data-stats-refresh>${I('refresh')}Refresh</button></div>`;
    if (err) return `${head}<div class="card"><div class="empty">Could not load stats: ${esc(err)}. <button class="btn small" data-stats-refresh>Try again</button></div></div>`;
    if (!D) return `${head}<div class="card"><div class="empty">Loading stats…</div></div>`;
    if (!D.sent) return `${head}<div class="card"><div class="empty">No sent applications yet. Rates, reply times and the funnel appear once an application is marked sent.</div></div>`;
    const r = D.rates, m = D.medianDaysToReply;
    const med = m.days === null ? '—' : (m.days % 1 ? m.days.toFixed(1) : m.days) + '<small> days</small>';
    const approx = m.approx ? ', ' + m.approx + ' approximate' : '';
    const noHist = D.historyCoverage.of - D.historyCoverage.withHistory;
    return `${head}
    <div class="st-tiles">
      ${tile('Response rate', pct(r.response.n, r.response.of), frac(r.response), 'Share of sent applications that reached interview, offer or rejected')}
      ${tile('Interview rate', pct(r.interview.n, r.interview.of), frac(r.interview))}
      ${tile('Offer rate', pct(r.offer.n, r.offer.of), frac(r.offer))}
      ${tile('Median days to reply', med, m.n ? 'from ' + m.n + ' of ' + m.of + ' replies' + approx : (m.of ? m.of + ' replies, no dates' : 'no replies yet'), 'Sent date to first reply')}
      ${tile('Ghosted (' + D.ghostDays + '+ days)', pct(r.ghosted.n, r.ghosted.of), frac(r.ghosted), 'Sent, no response, older than ' + D.ghostDays + ' days')}
    </div>
    <div class="cols">
      <section class="card"><div class="card-head"><h2>Funnel</h2><span class="aside">of ${D.sent} sent</span></div>${funnel(D.funnel)}</section>
      <section class="card"><div class="card-head"><h2>Sent per week</h2><span class="aside">last ${D.weekly.length} weeks</span></div>${weekly(D.weekly)}</section>
      <section class="card"><div class="card-head"><h2>By source</h2><span class="aside">replied / sent</span></div>${breakdown(D.bySource, (k) => k)}</section>
      <section class="card"><div class="card-head"><h2>By remote type</h2><span class="aside">replied / sent</span></div>${breakdown(D.byRemote, (k) => REMOTE[k] || k)}</section>
    </div>
    <p class="st-foot">Rates are over sent applications; drafts are excluded. A response is any status past sent (interview, offer, rejected). Ghosted: still “sent”, no response, sent ${D.ghostDays}+ days ago. Median days to reply: sent date to first reply${noHist ? '; ' + noHist + ' of ' + D.historyCoverage.of + ' applications have no status history, so their reply date is approximate and the funnel can miss stages passed through before a rejection' : ''}. Remote type is read from the posting’s location text; no signal means Unknown. Small samples swing wildly: read the counts, not just the percentages.</p>`;
  }

  document.addEventListener('click', (e) => { if (e.target.closest('[data-stats-refresh]')) { err = null; load(true); } });
  window.DeskStats = { view, load };
})();
