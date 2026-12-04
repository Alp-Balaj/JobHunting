// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Arc (arc.dev/remote-jobs): the public listing page is server-rendered Next.js and carries its first
// 30 Arc jobs and 30 partner-posted jobs as JSON in __NEXT_DATA__ (robots.txt allows /remote-jobs; the
// page does not paginate). Arc's own jobs are mostly `contract` roles (freelance/contractor, paid per
// hour), which suits Kosovo. The list has no description, so one is built from the structured fields,
// using wording the eligibility rules read ("independent contractor", "remote worldwide").
// `requiredCountries` is the candidate restriction: empty = worldwide; a list naming Albania, Serbia,
// Montenegro, Bosnia or North Macedonia is treated as "Europe" (Kosovo is not an ISO-listed code there,
// but the employer is hiring the neighbours); otherwise the country names are the location.
// Wire in via a `job_boards:` entry with `provider: arc`.

const PAGE_URL = 'https://arc.dev/remote-jobs';
const BALKAN = ['AL', 'RS', 'ME', 'BA', 'MK'];
const names = new Intl.DisplayNames(['en'], { type: 'region' });

/** @param {string[]} codes */
function placeOf(codes) {
  if (!codes.length) return 'Remote, worldwide';
  if (BALKAN.some((c) => codes.includes(c))) return 'Remote, Europe';
  const shown = codes.slice(0, 6).map((c) => { try { return names.of(c) || c; } catch { return c; } });
  return `Remote, ${shown.join(', ')}${codes.length > 6 ? ', and more' : ''} only`;
}

/** @param {any} j */
function describe(j, restricted) {
  const parts = [];
  if (j.jobType === 'contract') parts.push('Contract role: independent contractor, freelance, not an employee position.');
  else if (j.jobType) parts.push(`Employment type: ${j.jobType}.`);
  if (j.minHourlyRate || j.maxHourlyRate) parts.push(`Pay: $${j.minHourlyRate ?? ''}-${j.maxHourlyRate ?? ''} per hour.`);
  if (j.minAnnualSalary || j.maxAnnualSalary) parts.push(`Pay: $${j.minAnnualSalary ?? ''}-${j.maxAnnualSalary ?? ''} per year.`);
  if (j.timeZone || j.clientTimeZoneRestriction) parts.push(`Time zone: ${j.timeZone || j.clientTimeZoneRestriction}.`);
  parts.push(restricted ? 'Remote, restricted to the listed countries.' : 'Remote worldwide, no country restriction.');
  const skills = (j.categories || []).map((c) => c?.name).filter(Boolean);
  if (skills.length) parts.push(`Skills: ${skills.join(', ')}.`);
  return parts.join(' ');
}

/** @type {Provider} */
export default {
  id: 'arc',
  detect: (entry) => (entry?.provider === 'arc' ? { url: PAGE_URL } : null),
  async fetch(entry, ctx) {
    const html = await ctx.fetchText(PAGE_URL, { redirect: 'error' });
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) throw new Error('arc: __NEXT_DATA__ not found (page layout changed?)');
    const pp = JSON.parse(m[1])?.props?.pageProps;
    if (!pp) throw new Error('arc: pageProps missing in __NEXT_DATA__');
    const rows = [];
    const seen = new Set();
    const push = (j, path, company) => {
      if (!j?.title || !j.urlString) return;
      const url = `https://arc.dev/remote-jobs/${path}/${j.urlString}`;
      if (seen.has(url)) return;
      seen.add(url);
      const codes = Array.isArray(j.requiredCountries) ? j.requiredCountries : [];
      rows.push({
        title: String(j.title).trim(),
        url,
        company,
        location: placeOf(codes),
        description: describe(j, codes.length > 0),
        postedAt: j.postedAt ? j.postedAt * 1000 : undefined,
      });
    };
    // Arc's own jobs hide the employer; the apply page is /details/<slug>-<randomKey>.
    for (const j of pp.arcJobs || []) push({ ...j, urlString: `${j.urlString}-${j.randomKey}` }, 'details', 'Arc (client)');
    for (const j of pp.externalJobs || []) push({ ...j, urlString: `${j.urlString}-${j.randomKey}` }, 'j', j.company?.name || '');
    return rows;
  },
};
