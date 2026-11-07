// @ts-check
/**
 * render.mjs — data/jobs.md from what data/jobs.json holds.
 *
 * scan.mjs writes both; add-job.mjs appends a row to jobs.json between scans and re-renders the
 * markdown from it, so the row numbers in the two files never drift apart.
 */

export const DROP_LABEL = { title: 'title', title_exclude: 'seniority/role', exclude: 'phrase', location: 'location' };

/**
 * @param {{ scannedAt: string, summary: any, stats: any[], jobs: any[] }} scan - the jobs.json document
 * @returns {string}
 */
export function renderMarkdown({ scannedAt, summary, stats, jobs }) {
  const now = Date.parse(scannedAt);
  const date = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '—');
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim() || '—';
  const money = (s) =>
    !s ? '—' : `${s.min ? Math.round(s.min / 1000) + 'k' : ''}${s.max ? '–' + Math.round(s.max / 1000) + 'k' : ''} ${s.currency ?? ''}`.trim();
  const seenCell = (j) => (!j.seenToday ? `gone since ${date(j.lastSeen)}` : j.firstSeen === now ? '**new**' : date(j.firstSeen));
  const drops = (s) => Object.entries(s.dropped ?? {}).map(([k, n]) => `${DROP_LABEL[k] ?? k} ${n}`).join(' · ');

  return [
    `# Job scan — ${scannedAt.slice(0, 16).replace('T', ' ')}`,
    ``,
    `${jobs.length} unique postings from ${stats.filter((s) => s.status === 'ok').length}/${summary.sources ?? stats.length} sources: ${summary.newToday} new today, ${summary.carried} no longer listed but kept (an application is open${summary.retainDays ? `, or seen in the last ${summary.retainDays} days` : ''}). ${summary.raw} rows fetched, ${summary.dropped} dropped by the profile filters, ${summary.merged} duplicates merged, ${summary.seededDescriptions} descriptions taken from the feeds.`,
    ``,
    `| # | Role | Company | Location | Posted | Seen | Comp | Source |`,
    `|---|------|---------|----------|--------|------|------|--------|`,
    ...jobs.map((j, i) =>
      `| ${i + 1} | [${cell(j.title)}](${j.url}) | ${cell(j.company)} | ${cell(j.location)} | ${date(j.postedAt)} | ${seenCell(j)} | ${money(j.salary)} | ${j.source}${j.alsoAt?.length ? ` +${j.alsoAt.length}` : ''} |`,
    ),
    ``,
    `## Source health`,
    ``,
    `| Source | Status | Kept | Raw | Dropped | Merged | Note |`,
    `|--------|--------|------|-----|---------|--------|------|`,
    ...stats.map((s) => `| ${cell(s.name)} | ${s.status} | ${s.count} | ${s.raw ?? '—'} | ${drops(s) || '—'} | ${s.merged || '—'} | ${cell(s.error ?? '')} |`),
    ``,
  ].join('\n');
}
