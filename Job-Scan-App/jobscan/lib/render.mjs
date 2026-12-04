// @ts-check
/**
 * render.mjs — data/jobs.md from what data/jobs.json holds.
 *
 * scan.mjs writes both; add-job.mjs appends a row to jobs.json between scans and re-renders the
 * markdown from it, so the row numbers in the two files never drift apart.
 */

export const DROP_LABEL = { title: 'title', title_exclude: 'seniority/role', exclude: 'phrase', location: 'location', eligibility: 'not open from home' };

/** The Apply column: the verdict from lib/eligibility.mjs, with what the text adds. */
const APPLY_LABEL = { 'home-remote': 'Remote from Kosovo', 'home-onsite': 'On-site in Kosovo', home: 'home', open: 'open', unclear: 'unclear', relocate: 'relocate', restricted: 'restricted' };

/**
 * @param {{ scannedAt: string, summary: any, stats: any[], jobs: any[], excluded?: any[] }} scan - the jobs.json document
 * @returns {string}
 */
export function renderMarkdown({ scannedAt, summary, stats, jobs, excluded: leftOut }) {
  const now = Date.parse(scannedAt);
  const date = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '—');
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim() || '—';
  const money = (s) =>
    !s ? '—' : `${s.min ? Math.round(s.min / 1000) + 'k' : ''}${s.max ? '–' + Math.round(s.max / 1000) + 'k' : ''} ${s.currency ?? ''}`.trim();
  const seenCell = (j) => (!j.seenToday ? `gone since ${date(j.lastSeen)}` : j.firstSeen === now ? '**new**' : date(j.firstSeen));
  const applyCell = (j) => (j.apply ? `${APPLY_LABEL[j.apply] ?? j.apply}${j.applyFlags?.length ? ` (${j.applyFlags.join(', ')})` : ''}` : '—');
  const eligCell = (j) => (j.eligibility ? `${j.eligibility}${j.eligibilitySignals?.includes('b2b-ok') ? ' **B2B**' : ''}${j.eligibilityWhy ? ` — ${cell(j.eligibilityWhy).slice(0, 70)}` : ''}` : '—');
  const excluded = Array.isArray(leftOut) ? leftOut : [];
  const home = summary.home || 'home';
  const drops = (s) => Object.entries(s.dropped ?? {}).map(([k, n]) => `${DROP_LABEL[k] ?? k} ${n}`).join(' · ');

  return [
    `# Job scan — ${scannedAt.slice(0, 16).replace('T', ' ')}`,
    ``,
    `${jobs.length} unique postings from ${stats.filter((s) => s.status === 'ok').length}/${summary.sources ?? stats.length} sources: ${summary.newToday} new today, ${summary.carried} no longer listed but kept (an application is open${summary.retainDays ? `, or seen in the last ${summary.retainDays} days` : ''}). ${summary.raw} rows fetched, ${summary.dropped} dropped by the profile filters, ${summary.merged} duplicates merged, ${summary.seededDescriptions} descriptions taken from the feeds.`,
    ``,
    `Eligibility (from ${home}): **eligible** = ${home} named, or remote worldwide; **likely** = remote across Europe/EMEA, or remote contractor/B2B/EOR; **unclear** = remote, no place stated; **blocked** = confined elsewhere, on-site elsewhere, clearance, hours bound to the Americas (left out unless scanned with --show-blocked). Apply, the finer verdict: **home** = in ${home} or names it; **open** = remote, worldwide or a region that includes ${home}; **unclear** = remote, no place stated; **relocate** = on-site elsewhere. In brackets: what the text names (contractor, sponsorship). **B2B** after the tag = B2B/contractor/EOR is offered and nothing rules it out. Rows are in that order, newest first within each.`,
    ``,
    `| # | Role | Company | Location | Eligibility | Apply | Posted | Seen | Comp | Source |`,
    `|---|------|---------|----------|-------------|-------|--------|------|------|--------|`,
    ...jobs.map((j, i) =>
      `| ${i + 1} | [${cell(j.title)}](${j.url}) | ${cell(j.company)} | ${cell(j.location)} | ${eligCell(j)} | ${applyCell(j)} | ${date(j.postedAt)} | ${seenCell(j)} | ${money(j.salary)} | ${j.source}${j.alsoAt?.length ? ` +${j.alsoAt.length}` : ''} |`,
    ),
    ``,
    ...(excluded.length ? [
      `## Left out: blocked from ${home}`,
      ``,
      `${excluded.length} posting(s) matched the profile but are confined to somewhere else. Listed so a wrong call can be seen; \`node add-job.mjs <url>\` brings one back.`,
      ``,
      `| Role | Company | Location | Tag | Why | Source |`,
      `|------|---------|----------|-----|-----|--------|`,
      ...excluded.map((j) => `| [${cell(j.title)}](${j.url}) | ${cell(j.company)} | ${cell(j.location)} | ${j.eligibility ?? j.apply} | ${cell(j.eligibilityWhy ?? j.applyWhy)} | ${j.source} |`),
      ``,
    ] : []),
    `## Source health`,
    ``,
    `| Source | Status | Kept | Raw | Dropped | Merged | Note |`,
    `|--------|--------|------|-----|---------|--------|------|`,
    ...stats.map((s) => `| ${cell(s.name)} | ${s.status} | ${s.count} | ${s.raw ?? '—'} | ${drops(s) || '—'} | ${s.merged || '—'} | ${cell(s.error ?? '')} |`),
    ``,
  ].join('\n');
}
