// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { sleep } from './_http.mjs';
import { list, employerPostingUrl, joinPlaces, postedSince, remoteMode, checkQueryKeys } from './_board-rows.mjs';

// a16z provider — the Andreessen Horowitz portfolio board (→ job_boards).
//
// jobs.a16z.com lists every opening at the firm's portfolio companies (18,321 on
// 2026-11-16). robots.txt allows everything. The site is its own Next.js app with
// no public JSON endpoint: the listing page carries its first 25 rows as
// structured data in the React payload,
//
//   self.__next_f.push([1,"…\"initialData\":{\"jobs\":[…],\"total\":18321,\"perPage\":25,…}…"])
//
// and "Show more jobs" is a server action whose id changes with every deploy. So
// this provider never pages. It asks narrow questions instead, each one a URL
// whose answer fits in a page, one request per question:
//
//   - name: a16z portfolio
//     provider: a16z
//     queries:
//       - locations: [country:xk]                  # everything that names Kosovo
//       - remote: true                             # true | hybrid-or-remote
//         roles: [engineering, software-engineer]  # the site's "jobTypes" facet
//         locations: [continent:eu]
//         posted_days: 7
//       - title: backend                           # title prefix search
//         remote: true
//
// Values within a key are alternatives (any of them), keys narrow each other. Role
// and location values are the site's own facet values, as its filter URLs show
// them (`country:xk`, `continent:eu`, `software-engineer`). A query that matches
// more than a page returns the 25 newest and says so: narrow it or add
// `posted_days`. Without `queries` the one default below is asked.
//
// A row links to the employer's own posting (`apply_url`, usually its ATS): that
// is where the description is, where the application goes, and what merges the
// row with the same opening found on another board. The listing has no
// description. A row whose link is not https falls back to the company's page on
// the board.

const BASE = 'https://jobs.a16z.com';
const PER_PAGE = 25;
const MAX_QUERIES = 12;
const QUERY_DELAY_MS = 750;
const FACET_RE = /^[a-z0-9][a-z0-9:_-]{0,80}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,100}$/;
const QUERY_KEYS = ['title', 'roles', 'locations', 'remote', 'posted_days'];
const DEFAULT_QUERIES = [{ remote: true, roles: ['engineering', 'software-engineer'], posted_days: 7 }];

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * One `queries:` item → the listing URL that asks it. Throws on a value the site's
 * filters could not have produced, so a typo is a readable error and not 25
 * unfiltered rows. Exported for unit tests.
 *
 * @param {any} q
 * @returns {string}
 */
export function a16zQueryUrl(q) {
  checkQueryKeys(q, QUERY_KEYS, 'a16z');
  const p = new URLSearchParams();
  const title = str(q.title);
  if (title) p.set('titlePrefix', title.slice(0, 80));
  for (const [key, param] of [['roles', 'jobTypes'], ['locations', 'locations']]) {
    for (const v of list(q[key])) {
      if (!FACET_RE.test(v)) throw new Error(`a16z: "${v}" is not a ${key} value the board uses`);
      p.append(param, v);
    }
  }
  const mode = remoteMode(q.remote, 'a16z');
  if (mode) p.set(mode === 'remote' ? 'remoteOnly' : 'hybridOrRemoteOnly', 'true');
  const since = postedSince(q.posted_days, 'a16z');
  if (since) p.set('postedSince', since);
  if (![...p.keys()].length) throw new Error('a16z: a query with no filter would return the 25 newest of the whole board; give it at least one');
  return `${BASE}/jobs?${p}`;
}

/** The object literal that follows `"<key>":` in `text`, parsed, or undefined. */
function objectAfter(text, key) {
  const at = text.indexOf(`"${key}":{`);
  if (at < 0) return undefined;
  const start = at + key.length + 3;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return undefined; }
    }
  }
  return undefined;
}

/**
 * A listing page → `{ total, jobs }`. Exported for unit tests.
 *
 * @param {string} html
 * @returns {{ total: number, jobs: Array<{title: string, url: string, company: string, location: string, postedAt?: number, salary?: {min?: number, max?: number, currency?: string}, id: string}> }}
 */
export function parseA16zPage(html) {
  let payload = '';
  for (const m of String(html ?? '').matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { payload += JSON.parse(m[1]); } catch { /* a chunk that is not a string literal carries no rows */ }
  }
  const data = objectAfter(payload, 'initialData');
  if (!data || !Array.isArray(data.jobs)) {
    throw new Error('a16z: the page carries no initialData.jobs — the board changed shape');
  }
  const jobs = [];
  for (const row of data.jobs) {
    if (!row || typeof row !== 'object' || row.active === false) continue;
    const title = str(row.title);
    // A row whose link is not https falls back to the company's page on the board.
    const slug = str(row.company_slug);
    const url = employerPostingUrl(row.apply_url) || (SLUG_RE.test(slug) ? `${BASE}/jobs/${slug}` : '');
    if (!title || !url) continue;
    /** @type {any} */
    const job = { title, url, company: str(row.company_name), location: joinPlaces(list(row.locations).length ? row.locations : row.location, row.remote === true), id: str(row.id) || url };
    const posted = Date.parse(str(row.posted_at));
    if (!Number.isNaN(posted)) job.postedAt = posted;
    const min = Number(row.salary_min);
    const max = Number(row.salary_max);
    const period = str(row.salary_period).toLowerCase();
    // Only a yearly figure is a salary the scan can compare; the board leaves the period empty for those.
    if ((min > 0 || max > 0) && (!period || period.startsWith('year') || period === 'annual')) {
      job.salary = { min: min > 0 ? min : max, max: max > 0 ? max : min, currency: str(row.salary_currency).toUpperCase() };
    }
    jobs.push(job);
  }
  return { total: Number.isFinite(Number(data.total)) ? Number(data.total) : jobs.length, jobs };
}

/** @type {Provider} */
export default {
  id: 'a16z',

  detect(entry) {
    return entry?.provider === 'a16z' ? { url: `${BASE}/jobs` } : null;
  },

  async fetch(entry, ctx) {
    const configured = /** @type {any} */ (entry)?.queries;
    if (configured != null && !Array.isArray(configured)) throw new Error('a16z: queries must be a list');
    let queries = configured?.length ? configured : DEFAULT_QUERIES;
    if (queries.length > MAX_QUERIES) {
      console.warn(`a16z: ${queries.length} queries configured, asking the first ${MAX_QUERIES}`);
      queries = queries.slice(0, MAX_QUERIES);
    }
    // Every URL is built before the first request: a bad query stops the entry, not half of it.
    const urls = queries.map(a16zQueryUrl);
    // A health probe only asks whether the board answers.
    const ask = Number(ctx?.maxPages) > 0 ? urls.slice(0, Number(ctx.maxPages)) : urls;

    const byId = new Map();
    for (let i = 0; i < ask.length; i++) {
      if (i > 0) await sleep(QUERY_DELAY_MS, ctx);
      // The page is ~400 KB when full. A failed query fails the entry: a board that
      // silently lost one of its questions would read as "nothing new there".
      const html = await ctx.fetchText(ask[i], { redirect: 'error', timeoutMs: 20_000, headers: { accept: 'text/html,application/xhtml+xml' } });
      const { total, jobs } = parseA16zPage(html);
      if (total > jobs.length && jobs.length >= PER_PAGE) {
        console.warn(`a16z: query ${i + 1} matches ${total}, the board serves the ${jobs.length} newest — narrow it or add posted_days (${new URL(ask[i]).search})`);
      }
      for (const { id, ...job } of jobs) if (!byId.has(id)) byId.set(id, job);
    }
    return [...byId.values()];
  },
};
