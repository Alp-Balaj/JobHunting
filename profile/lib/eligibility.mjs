/**
 * Kosovo eligibility of a posting, as the desk reads it. The scan (jobscan) decides; this only reads.
 * Preferred fields on a job row: `eligibility` (eligible|likely|unclear|blocked) + `eligibilityWhy`.
 * Rows from a scan that predates those fall back on the older `apply` field (home-remote|home-onsite|open|unclear|relocate; `home` on older rows) + `applyWhy`.
 */
export const LEVELS = ['eligible', 'likely', 'unclear', 'blocked'];
const FROM_APPLY = { 'home-remote': 'eligible', 'home-onsite': 'unclear', home: 'eligible', open: 'likely', unclear: 'unclear', relocate: 'blocked', restricted: 'blocked' };

export function eligibilityOf(job) {
  const raw = String(job?.eligibility ?? '').toLowerCase();
  const level = LEVELS.includes(raw) ? raw : (FROM_APPLY[job?.apply] ?? 'unclear');
  const reason = String(job?.eligibilityWhy ?? job?.eligibilityReason ?? job?.applyWhy ?? '');
  return { level, reason, signals: Array.isArray(job?.eligibilitySignals) ? job.eligibilitySignals : [] };
}

/** Counts toward gap analysis and the shortlist: workable from Kosovo as far as the scan can tell. */
export const isWorkable = (level) => level === 'eligible' || level === 'likely';

const WEIGHT = { eligible: 100, likely: 80, unclear: 40, blocked: 0 };

/** 0..100. Eligibility 50%, skill fit 35%, recency 15% (full when posted within a week, none after 45 days). */
export function jobScore({ level, coverage, postedAt, firstSeen }, now = Date.now()) {
  const when = Date.parse(postedAt || firstSeen || '') || now;
  const age = Math.max(0, (now - when) / 86400000);
  const recency = age <= 7 ? 100 : Math.max(0, 100 * (1 - (age - 7) / 38));
  return Math.round(0.5 * (WEIGHT[level] ?? 40) + 0.35 * (coverage ?? 0) + 0.15 * recency);
}
