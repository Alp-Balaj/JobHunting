/* Stats tab: response rate, time to reply, funnel, breakdowns. Fetches /api/stats (lib/stats.mjs) and draws it.
   Uses the desk's globals from app.js: api, render, esc, I. One hue (the desk's tint); counts always sit beside percentages. */
(function () {
  let D = null, err = null, loading = false, at = 0, settle = false;
  const pct = (n, of) => (of ? Math.round((n / of) * 100) + '%' : '—');
  const frac = (r) => r.n + '/' + r.of + ' · ' + pct(r.n, r.of);
  const rate = (x) => (x.of ? Math.round((x.n / x.of) * 100) : 0);
  const REMOTE = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Unknown' };
  const dayLabel = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

  async function load(force) {
    if (loading || (!force && D && Date.now() - at < 30000)) return;
    loading = true;
    try { D = await api('/api/stats'); err = null; settle = true; } catch (e) { err = e.message || 'Could not load stats'; }
    loading = false; at = Date.now(); render();
  }

  // numbers settle: rates count up once after fresh data arrives (skipped under reduced motion)
  const num = (n) => `<span data-count="${n}">${n}%</span>`;
  function settleNumbers() {
    if (!settle) return;
    settle = false;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    requestAnimationFrame(() => document.querySelectorAll('#view [data-count]').forEach((el) => {
      const to = +el.dataset.count, t0 = performance.now(), ms = 600;
      const step = (t) => {
        const k = Math.min(1, (t - t0) / ms);
        el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))) + '%';
        if (k < 1 && el.isConnected) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }));
  }

  const tile = (label, value, sub, hint, meter) => `<div class="st-tile card" title="${esc(hint || '')}"><div class="st-k">${esc(label)}</div><div class="st-v num">${value}</div><div class="st-s num">${sub}</div>${meter === undefined ? '' : `<div class="st-meter" aria-hidden="true"><i style="--w:${meter}%"></i></div>`}</div>`;
  const sk = (w, h, mt) => `<div class="skeleton st-sk" style="width:${w};height:${h};margin-top:${mt}"></div>`;

  function funnel(f) {
    return `<ol class="st-funnel">${f.map((s, i) => `<li style="--i:${i}">
      <div class="st-fl"><span>${esc(s.stage)}</span><span class="num">${s.count}${s.ofSent !== null ? ' · ' + Math.round(s.ofSent * 100) + '% of sent' : ''}</span></div>
      <div class="st-track"><div class="st-fill" style="--w:${Math.max(s.ofSent ? s.ofSent * 100 : 0, s.count ? 1.5 : 0)}%"></div></div>
      ${i ? `<div class="st-conv num">${s.prev ? s.count + '/' + s.prev + ' · ' + Math.round(s.fromPrev * 100) + '% of ' + esc(f[i - 1].stage.toLowerCase()) : 'no ' + esc(f[i - 1].stage.toLowerCase()) + ' yet'}</div>` : ''}
    </li>`).join('')}</ol>`;
  }

  function weekly(w) {
    const max = Math.max(1, ...w.map((x) => x.count));
    if (!w.some((x) => x.count)) return `<div class="empty">Nothing sent in the last ${w.length} weeks.</div>`;
    const cols = w.map((x, i) => `<div class="st-col${i === w.length - 1 ? ' now' : ''}${x.count ? '' : ' zero'}" tabindex="0" aria-label="Week of ${dayLabel(x.week)}: ${x.count} sent" style="--i:${i}"><span class="st-tip" aria-hidden="true"><b class="num">${x.count}</b> sent · week of ${dayLabel(x.week)}</span><span class="st-n num">${x.count || ''}</span><span class="st-bar" style="--h:${(x.count / max) * 100}%"></span><span class="st-d">${dayLabel(x.week)}</span></div>`).join('');
    return `<div class="st-chart"><div class="st-y num" aria-hidden="true"><span>${max}</span><span>0</span></div><div class="st-weeks" role="img" aria-label="Applications sent per week">${cols}</div></div>
      <table class="sr-only"><caption>Applications sent per week</caption>${w.map((x) => `<tr><th>${x.week}</th><td>${x.count}</td></tr>`).join('')}</table>`;
  }

  function breakdown(rows, label) {
    if (!rows.length) return '<div class="empty">Nothing yet.</div>';
    const max = Math.max(...rows.map((r) => r.sent));
    return `<p class="card-note">Bar length is applications sent; the filled part is the share that replied.</p><ul class="st-rows">${rows.map((r, i) => `<li style="--i:${i}"><div class="st-rl"><span class="clip">${esc(label(r.key))}</span><span class="num">${r.responded}/${r.sent} replied · ${pct(r.responded, r.sent)}</span></div>
      <div class="st-track" style="width:${(r.sent / max) * 100}%" title="${r.sent} sent, ${r.responded} replied, ${r.interview} interview, ${r.offer} offer"><div class="st-fill" style="--w:${r.sent ? (r.responded / r.sent) * 100 : 0}%"></div></div>
      <div class="st-conv num">${r.interview} interview · ${r.offer} offer</div></li>`).join('')}</ul>`;
  }

  function view() {
    load();
    const head = `<div class="head"><div><h1>Stats</h1><p class="lede">What your sent applications have done: who answers, how fast, and where they drop out.</p></div><button class="btn small" data-stats-refresh>${I('refresh')}Refresh</button></div>`;
    if (err) return `${head}<div class="card st-state"><span class="st-ico st-ico-bad">${I('alert')}</span><h2>Couldn’t load stats</h2><p>${esc(err)}</p><button class="btn small" data-stats-refresh>${I('refresh')}Try again</button></div>`;
    if (!D) {
      const tileSk = `<div class="st-tile card">${sk('60%', '12px', '0')}${sk('45%', '28px', '10px')}${sk('75%', '12px', '10px')}</div>`;
      const cardSk = `<div class="card">${sk('30%', '16px', '0')}${sk('100%', '10px', '20px')}${sk('70%', '10px', '20px')}${sk('40%', '10px', '20px')}</div>`;
      return `${head}<div class="st-tiles" aria-busy="true" aria-label="Loading stats">${tileSk.repeat(5)}</div><div class="cols">${cardSk.repeat(4)}</div>`;
    }
    if (!D.sent) return `${head}<div class="card st-state anim-slide-up"><span class="st-ico">${I('chart')}</span><h2>Nothing sent yet</h2><p>Rates, reply times and the funnel appear once an application is marked sent. Drafts and saved postings aren’t counted.</p><a class="btn small primary" href="#applications">${I('send')}Open Applications</a></div>`;
    const r = D.rates, m = D.medianDaysToReply;
    const med = m.days === null ? '—' : (m.days % 1 ? m.days.toFixed(1) : m.days) + '<small> days</small>';
    const approx = m.approx ? ', ' + m.approx + ' approximate' : '';
    const noHist = D.historyCoverage.of - D.historyCoverage.withHistory;
    const few = D.sent < 10 ? `<div class="note-bar">${I('alert')}<span>Only ${D.sent} sent so far: one reply moves these percentages a lot. Read the counts.</span></div>` : '';
    const rt = (x) => (x.of ? num(rate(x)) : '—');
    return `${head}
    ${few}
    <div class="st-tiles">
      ${tile('Response rate', rt(r.response), frac(r.response), 'Share of sent applications that reached interview, offer or rejected', rate(r.response))}
      ${tile('Interview rate', rt(r.interview), frac(r.interview), '', rate(r.interview))}
      ${tile('Offer rate', rt(r.offer), frac(r.offer), '', rate(r.offer))}
      ${tile('Median days to reply', med, m.n ? 'from ' + m.n + ' of ' + m.of + ' replies' + approx : (m.of ? m.of + ' replies, no dates' : 'no replies yet'), 'Sent date to first reply')}
      ${tile('Ghosted (' + D.ghostDays + '+ days)', rt(r.ghosted), frac(r.ghosted), 'Sent, no response, older than ' + D.ghostDays + ' days', rate(r.ghosted))}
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
  window.DeskStats = { view: () => { const h = view(); setTimeout(settleNumbers, 0); return h; }, load };
})();
