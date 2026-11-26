// Application statistics, computed from the applications array. Pure: no storage, no I/O.
// Optional per-application `history: [{status, date}]` (application-status-history mission) is used when present;
// without it, replies are dated from `interview` and `updated` and the metric is flagged approximate.
export const GHOST_DAYS = 21;
const REPLIES = ['interview', 'offer', 'rejected'];
const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : null));
const ms = (d) => Date.parse(d);
const diff = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mondayOf = (d) => { const t = new Date(ms(d)); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };

export function remoteOf(a, job) {
  const raw = a.remote ?? job?.remote;
  if (raw === true) return 'remote';
  if (typeof raw === 'string' && /^(remote|hybrid|on-?site)$/i.test(raw)) return raw.toLowerCase().replace('-', '');
  const t = `${job?.location ?? a.location ?? ''} ${a.title ?? ''} ${a.url ?? ''}`;
  if (/hybrid/i.test(t)) return 'hybrid';
  if (/on-?site|in-?office/i.test(t)) return 'onsite';
  if (/\bremote/i.test(t)) return 'remote';
  return 'unknown';
}

export function computeStats(apps, { jobs = [], today = new Date().toISOString().slice(0, 10), ghostDays = GHOST_DAYS, weeks = 12, postingKey = (u) => u } = {}) {
  const jobBy = new Map(jobs.filter((j) => j.url).map((j) => [postingKey(j.url), j]));
  const rows = (apps || []).filter((a) => a.status !== 'drafted' && (a.status !== 'withdrawn' || day(a.sent))).map((a) => {
    const h = Array.isArray(a.history) ? a.history.filter((e) => e && e.status) : [];
    const seen = new Set([a.status, ...h.map((e) => e.status)]);
    const sent = day(a.sent) ?? day(h.find((e) => e.status === 'sent')?.date) ?? day(a.created);
    const interview = seen.has('interview') || seen.has('offer') || Boolean(day(a.interview));
    const offer = seen.has('offer');
    const responded = interview || offer || seen.has('rejected');
    let replyAt = h.filter((e) => REPLIES.includes(e.status) && day(e.date)).map((e) => day(e.date)).sort()[0] ?? null;
    let approx = false;
    if (!replyAt && responded) { replyAt = day(a.interview) ?? day(a.updated) ?? null; approx = true; }
    const days = responded && replyAt && sent ? diff(sent, replyAt) : null;
    const ghosted = a.status === 'sent' && !responded && sent && diff(sent, today) >= ghostDays;
    return { a, sent, interview, offer, responded, days: days !== null && days >= 0 ? days : null, approx, ghosted, hasHistory: h.length > 0,
      source: a.source || 'unknown', remote: remoteOf(a, jobBy.get(postingKey(a.url || ''))) };
  });
  const n = rows.length;
  const count = (f) => rows.filter(f).length;
  const responded = count((r) => r.responded), interview = count((r) => r.interview), offer = count((r) => r.offer), ghosted = count((r) => r.ghosted);
  const dated = rows.filter((r) => r.days !== null);
  const funnel = [['Sent', n], ['Replied', responded], ['Interview', interview], ['Offer', offer]].map(([stage, c], i, all) => ({ stage, count: c, ofSent: n ? c / n : null, fromPrev: i && all[i - 1][1] ? c / all[i - 1][1] : null, prev: i ? all[i - 1][1] : null }));
  const start = mondayOf(new Date(ms(today) - (weeks - 1) * 7 * 86400000).toISOString().slice(0, 10));
  const wk = new Map(); for (let i = 0; i < weeks; i++) wk.set(new Date(ms(start) + i * 7 * 86400000).toISOString().slice(0, 10), 0);
  for (const r of rows) { if (!r.sent) continue; const w = mondayOf(r.sent); if (wk.has(w)) wk.set(w, wk.get(w) + 1); }
  const group = (key) => { const m = new Map(); for (const r of rows) { const g = m.get(r[key]) ?? { key: r[key], sent: 0, responded: 0, interview: 0, offer: 0 }; g.sent++; g.responded += r.responded; g.interview += r.interview; g.offer += r.offer; m.set(r[key], g); } return [...m.values()].sort((a, b) => b.sent - a.sent || a.key.localeCompare(b.key)); };
  return {
    today, ghostDays, sent: n,
    rates: { response: { n: responded, of: n }, interview: { n: interview, of: n }, offer: { n: offer, of: n }, ghosted: { n: ghosted, of: n } },
    medianDaysToReply: { days: median(dated.map((r) => r.days)), n: dated.length, of: responded, approx: dated.filter((r) => r.approx).length },
    funnel, weekly: [...wk].map(([week, c]) => ({ week, count: c })),
    bySource: group('source'), byRemote: group('remote'),
    historyCoverage: { withHistory: count((r) => r.hasHistory), of: n },
  };
}
