// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { sleep } from './_http.mjs';
import { list, employerPostingUrl, joinPlaces, postedSince, remoteMode, checkQueryKeys } from './_board-rows.mjs';

// Consider provider — an investor's portfolio board hosted by Consider (→ job_boards).
//
// Consider runs the "jobs at our companies" board for a number of venture firms, each on
// the firm's own host: jobs.sequoiacap.com is one (11,140 openings on 2026-11-16; its
// robots.txt allows every crawler but LinkedInBot). A branded host cannot be told from
// its URL, so an entry names the provider:
//
//   - name: Sequoia portfolio
//     provider: consider
//     careers_url: "https://jobs.sequoiacap.com/jobs"
//     queries:
//       - locations: [Kosovo]                 # everything that names Kosovo
//       - remote: true                        # true | hybrid-or-remote
//         functions: [Engineering]            # the board's "Job function" filter
//         locations: [Europe]
//         posted_days: 14
//       - title: backend                      # title prefix search
//         roles: [software-engineer]          # the board's "Job title" filter, as its URLs spell it
//         remote: true
//
// Values within a key are alternatives (any of them), keys narrow each other. Location
// and function values are the labels the board's filters show ("Europe", "Engineering");
// role values are the slugs in its filter URLs. Without `queries` the one default below
// is asked.
//
// The board is a single-page app over one JSON endpoint, the one its own page calls:
//
//   POST <origin>/api-boards/search-jobs
//   { meta: { size, sequence? }, board: { id, isParent }, query: { … } }
//   → { jobs: [...], total, meta: { sequence? }, errors: [] }
//
// The endpoint answers only a caller that loaded the page first: the page sets a session
// cookie and states a CSRF token and the board's id, and the search sends all three back.
// So a scan is one page load, then one request per page of each query (100 rows a page,
// `max_pages` pages a query, default 3). A query that matches more says so.
//
// A row links to the employer's own posting (usually its ATS), where the description is.
// The listing has none. Every request goes to the origin of `careers_url`, over https,
// and redirects are refused.

const PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 3;
const MAX_PAGES_CAP = 10;
const MAX_QUERIES = 12;
const REQUEST_DELAY_MS = 750;
const BOARD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,80}$/i;
const QUERY_KEYS = ['title', 'roles', 'functions', 'locations', 'remote', 'posted_days'];
const DEFAULT_QUERIES = [{ remote: true, functions: ['Engineering'], posted_days: 7 }];

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const label = (v) => str(v && typeof v === 'object' ? v.value ?? v.label : v);

/** The board's origin from `careers_url`, or null. Never throws. */
function boardOrigin(raw) {
  let u;
  try { u = new URL(str(raw)); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  return u.origin;
}

/**
 * One `queries:` item → the `query` object the search endpoint takes. Throws on a value
 * the board's filters could not have produced. Exported for unit tests.
 *
 * @param {any} q
 */
export function considerQuery(q) {
  checkQueryKeys(q, QUERY_KEYS, 'consider');
  /** @type {Record<string, unknown>} */
  const out = {};
  const title = str(q.title);
  if (title) out.titlePrefix = title.slice(0, 80);
  for (const [key, field] of [['roles', 'jobTypes'], ['functions', 'jobFunctions'], ['locations', 'locations']]) {
    const values = list(q[key]);
    const bad = values.find((v) => v.length > 80 || /[\u0000-\u001f]/.test(v));
    if (bad) throw new Error(`consider: "${bad.slice(0, 40)}" is not a ${key} value the board uses`);
    if (values.length) out[field] = values;
  }
  const mode = remoteMode(q.remote, 'consider');
  if (mode) out[mode === 'remote' ? 'remoteOnly' : 'hybridOrRemoteOnly'] = true;
  const since = postedSince(q.posted_days, 'consider');
  if (since) out.postedSince = since;
  if (!Object.keys(out).length) throw new Error('consider: a query with no filter would walk the whole board; give it at least one');
  return out;
}

/**
 * The board page → what the search endpoint wants back: the board and the CSRF token.
 * Exported for unit tests.
 *
 * @param {string} html
 * @returns {{ board: { id: string, isParent: boolean }, csrfToken: string }}
 */
export function parseConsiderPage(html) {
  const h = String(html ?? '');
  if (!/serverInitialData\s*=/.test(h)) throw new Error('consider: the page has no serverInitialData — not a Consider board, or it changed shape');
  const csrfToken = h.match(/"csrfToken"\s*:\s*"([A-Za-z0-9_-]{8,200})"/)?.[1] ?? '';
  const board = h.match(/"board"\s*:\s*\{\s*"id"\s*:\s*"([^"\\]{1,100})"(?:\s*,\s*"isParent"\s*:\s*(true|false))?/);
  if (!csrfToken || !board || !BOARD_ID_RE.test(board[1])) throw new Error('consider: the page states no board id or no CSRF token');
  return { board: { id: board[1], isParent: board[2] === 'true' }, csrfToken };
}

/**
 * Search rows → jobs. Exported for unit tests.
 *
 * @param {unknown} rows
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number, salary?: {min?: number, max?: number, currency?: string}, id: string}>}
 */
export function considerJobs(rows) {
  const jobs = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    const title = str(row.title);
    const url = employerPostingUrl(row.url) || employerPostingUrl(row.applyUrl);
    if (!title || !url) continue;
    /** @type {any} */
    const job = {
      title,
      url,
      company: str(row.companyName),
      location: joinPlaces(row.locations, row.remote === true),
      id: `${str(row.companySlug)}/${str(row.jobId) || url}`,
    };
    const posted = Date.parse(str(row.timeStamp));
    if (!Number.isNaN(posted)) job.postedAt = posted;
    const min = Number(row.salary?.minValue);
    const max = Number(row.salary?.maxValue);
    // Only a yearly figure is a salary the scan can compare.
    if ((min > 0 || max > 0) && label(row.salary?.period).toLowerCase() === 'year') {
      job.salary = { min: min > 0 ? min : max, max: max > 0 ? max : min, currency: label(row.salary?.currency).toUpperCase() };
    }
    jobs.push(job);
  }
  return jobs;
}

/** "name=value; name=value" from a response's Set-Cookie headers. */
function cookiesOf(res) {
  const lines = typeof res?.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return lines.map((l) => String(l).split(';')[0].trim()).filter((c) => /^[^=\s]+=/.test(c)).join('; ');
}

/** @type {Provider} */
export default {
  id: 'consider',

  detect(entry) {
    if (entry?.provider !== 'consider') return null;
    const origin = boardOrigin(entry.careers_url);
    return origin ? { url: `${origin}/jobs` } : null;
  },

  async fetch(entry, ctx) {
    const e = /** @type {any} */ (entry);
    const origin = boardOrigin(e?.careers_url);
    if (!origin) throw new Error(`consider: careers_url must be the board's https address, e.g. https://jobs.sequoiacap.com/jobs (${e?.name ?? 'entry'})`);
    if (e.queries != null && !Array.isArray(e.queries)) throw new Error('consider: queries must be a list');
    let configured = e.queries?.length ? e.queries : DEFAULT_QUERIES;
    if (configured.length > MAX_QUERIES) {
      console.warn(`consider: ${configured.length} queries configured, asking the first ${MAX_QUERIES}`);
      configured = configured.slice(0, MAX_QUERIES);
    }
    // Every query is built before the first request: a bad one stops the entry, not half of it.
    let queries = configured.map(considerQuery);
    // A health probe only asks whether the board answers: one query, one page.
    const probing = Number(ctx?.maxPages) > 0;
    if (probing) queries = queries.slice(0, 1);
    const wanted = Number.isInteger(e.max_pages) && e.max_pages > 0 ? Math.min(e.max_pages, MAX_PAGES_CAP) : DEFAULT_MAX_PAGES;
    const maxPages = probing ? Math.min(wanted, Number(ctx.maxPages)) : wanted;

    const page = await ctx.fetchResponse(`${origin}/jobs`, { redirect: 'error', timeoutMs: 20_000, headers: { accept: 'text/html,application/xhtml+xml' } });
    const { board, csrfToken } = parseConsiderPage(await page.text());
    const cookie = cookiesOf(page);
    const headers = { accept: 'application/json', 'content-type': 'application/json', 'x-csrf-token': csrfToken, ...(cookie ? { cookie } : {}) };

    const byId = new Map();
    for (let i = 0; i < queries.length; i++) {
      let sequence;
      for (let n = 1; n <= maxPages; n++) {
        await sleep(REQUEST_DELAY_MS, ctx);
        // A failed request fails the entry: a board that silently lost one of its
        // questions would read as "nothing new there".
        const data = /** @type {any} */ (await ctx.fetchJson(`${origin}/api-boards/search-jobs`, {
          method: 'POST',
          redirect: 'error',
          timeoutMs: 20_000,
          headers,
          body: JSON.stringify({ meta: sequence ? { size: PAGE_SIZE, sequence } : { size: PAGE_SIZE }, board, query: queries[i] }),
        }));
        if (!data || !Array.isArray(data.jobs)) {
          const said = str(data?.errors?.[0]?.code) || str(data?.error);
          throw new Error(`consider: the search returned no job list${said ? ` (${said.slice(0, 60)})` : ''}`);
        }
        for (const { id, ...job } of considerJobs(data.jobs)) if (!byId.has(id)) byId.set(id, job);
        sequence = str(data.meta?.sequence);
        if (!sequence || !data.jobs.length) break;
        if (n === maxPages && !probing) {
          console.warn(`consider: query ${i + 1} matches ${Number(data.total) || 'more'}, read the first ${n * PAGE_SIZE} — narrow it, add posted_days, or raise max_pages (${JSON.stringify(queries[i])})`);
        }
      }
    }
    return [...byId.values()];
  },
};
