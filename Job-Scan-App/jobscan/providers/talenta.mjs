// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Talenta provider — the board's sitemap (https://www.talenta.jobs/sitemap.xml).
// A job board for Kosovo and Albania, many employers.
//
// Wire in via a `job_boards:` entry with `provider: talenta`.
//
// Every page of the site answers a program with a Vercel security checkpoint
// and robots.txt disallows /api/, so neither is read. What the site does publish
// for crawlers is its sitemap, and that lists every posting as
//
//   https://www.talenta.jobs/companies/<company-slug>/<title-slug>-<8-char id>
//
// So a row here is thin by construction: the title and the employer are the
// slugs put back into words ("senior-backend-engineer" → "Senior Backend
// Engineer"; case and symbols are gone, and a handful of names that cannot be
// spelled without them, ".NET" first, are put back), there is no
// description, and no date (the sitemap's <lastmod> is a bulk refresh, not when
// the job was posted). fetch-jd.mjs leaves these rows alone for the same reason
// this file does not open the pages; the link works in a browser, and the text
// copied from there goes in with `fetch-jd.mjs --ids <row> --stdin` or the
// desk's "Paste description". An employer that also runs a public ATS board
// (portals.yml, tracked_companies) gives the same opening with its body, and
// the scan merges the two rows.
//
// Location: the sitemap does not say where a job is. When the title or the
// employer's name carries a Kosovo town or the country ("…-prishtine",
// "raiffeisen-tech-kosovo"), that is the location; likewise "Albania" for an
// Albanian one. Otherwise, or when both are named, it is "Kosovo or Albania",
// which is all the board itself tells us. That string is a default, not a statement:
// lib/eligibility.mjs (BOARD_DEFAULT_LOCATION) reads it as "no place stated", so such a
// row is 'unclear' until its body says remote or on-site.

const SITEMAP_URL = 'https://www.talenta.jobs/sitemap.xml';
const TRUSTED_HOST = 'www.talenta.jobs';
const UNKNOWN_PLACE = 'Kosovo or Albania';

// <company-slug>/<title-slug>-<id>: slugs are lower-case words joined by
// hyphens; the id is eight URL-safe characters and may itself hold a hyphen,
// so it is cut by length, not by the last hyphen.
const JOB_PATH_RE = /^\/companies\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)-[A-Za-z0-9_-]{8}$/;

const ACRONYMS = new Set(['ai', 'api', 'b2b', 'bi', 'crm', 'erp', 'etl', 'hr', 'it', 'ml', 'qa', 'seo', 'sql', 'ui', 'ux']);

const KOSOVO_TOWNS = new Map([
  ['prishtine', 'Prishtina'], ['prishtina', 'Prishtina'], ['pristina', 'Prishtina'],
  ['prizren', 'Prizren'], ['peje', 'Peja'], ['peja', 'Peja'], ['gjilan', 'Gjilan'], ['ferizaj', 'Ferizaj'],
  ['gjakove', 'Gjakova'], ['gjakova', 'Gjakova'], ['mitrovice', 'Mitrovica'], ['mitrovica', 'Mitrovica'],
]);
const KOSOVO_WORDS = new Set(['kosovo', 'kosova', 'kosove']);
const ALBANIA_WORDS = new Set(['albania', 'shqiperi', 'tirane', 'tirana', 'durres', 'vlore', 'shkoder', 'elbasan']);

/** @param {string} url */
function assertTalentaUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`talenta: invalid URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`talenta: URL must use HTTPS: ${url}`);
  if (parsed.hostname !== TRUSTED_HOST) {
    throw new Error(`talenta: untrusted hostname "${parsed.hostname}" - must be ${TRUSTED_HOST}`);
  }
  return url;
}

// Names a slug cannot spell: the symbols are gone ("net-developer" was ".NET Developer"). Put back
// where the word can mean nothing else in a job title, so the title filter's ".net" and "node"
// find them. "net" is left alone after a word it belongs to ("Net Promoter", "Safety Net").
const TECH_WORDS = new Map([['dotnet', '.NET'], ['aspnet', 'ASP.NET'], ['nodejs', 'Node.js'], ['reactjs', 'React.js'], ['vuejs', 'Vue.js'], ['nextjs', 'Next.js'],
  ['csharp', 'C#'], ['devops', 'DevOps'], ['php', 'PHP'], ['aws', 'AWS'], ['sap', 'SAP'], ['ios', 'iOS']]);
const NET_NEIGHBOURS = new Set(['developer', 'engineer', 'programmer', 'backend', 'fullstack', 'full', 'software', 'senior', 'junior', 'mid', 'medior', 'lead', 'core', 'c', 'asp', 'zhvillues', 'programer']);

/** "senior-qa-engineer" → "Senior QA Engineer"; "junior-net-developer" → "Junior .NET Developer". */
function words(slug) {
  const parts = slug.split('-');
  return parts.map((w, i) => {
    if (TECH_WORDS.has(w)) return TECH_WORDS.get(w);
    if (w === 'net' && (NET_NEIGHBOURS.has(parts[i + 1]) || NET_NEIGHBOURS.has(parts[i - 1]) || parts.length === 1)) return '.NET';
    return ACRONYMS.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1);
  }).join(' ');
}

/**
 * One Kosovo town named → "Prizren, Kosovo"; several, or the country alone → "Kosovo"; an Albanian
 * place → "Albania"; neither, or both → the board's two countries.
 */
function resolveLocation(titleSlug, companySlug) {
  const parts = [...titleSlug.split('-'), ...companySlug.split('-')];
  const towns = [...new Set(parts.map((w) => KOSOVO_TOWNS.get(w)).filter(Boolean))];
  const kosovo = towns.length > 0 || parts.some((w) => KOSOVO_WORDS.has(w));
  const albania = parts.some((w) => ALBANIA_WORDS.has(w));
  if (kosovo === albania) return UNKNOWN_PLACE;
  if (albania) return 'Albania';
  return towns.length === 1 ? `${towns[0]}, Kosovo` : 'Kosovo';
}

/**
 * Parse Talenta's sitemap into postings. Exported for unit tests.
 *
 * Only <loc>s that are a posting on www.talenta.jobs are kept; company pages,
 * listing pages and anything on another host are skipped. A body that is not a
 * sitemap throws, so a checkpoint page served with 200 is not read as an empty board.
 *
 * @param {string} xml - raw sitemap body
 * @returns {Array<{title: string, url: string, company: string, location: string}>}
 */
export function parseTalentaSitemap(xml) {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  if (!/<urlset\b/i.test(xml)) throw new Error(`talenta: the response is not a sitemap (starts: ${xml.trim().slice(0, 60).replace(/\s+/g, ' ')})`);
  const jobs = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    let parsed;
    try {
      parsed = new URL(m[1]);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== TRUSTED_HOST || parsed.search || parsed.hash) continue;
    const hit = parsed.pathname.match(JOB_PATH_RE);
    if (!hit) continue;
    jobs.push({ title: words(hit[2]), company: words(hit[1]), location: resolveLocation(hit[2], hit[1]), url: parsed.href });
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'talenta',

  detect(entry) {
    return entry?.provider === 'talenta' ? { url: SITEMAP_URL } : null;
  },

  async fetch(entry, ctx) {
    const sitemapUrl = assertTalentaUrl(SITEMAP_URL);
    // redirect:'error' keeps the request on www.talenta.jobs. The file is about
    // half a megabyte, so it gets more than the default ten seconds.
    const xml = await ctx.fetchText(sitemapUrl, { redirect: 'error', timeoutMs: 20_000 });
    return parseTalentaSitemap(xml);
  },
};
