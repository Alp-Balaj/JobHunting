// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { decodeEntities } from './_html-entities.mjs';
import { fetchTextWithRetry, sleep } from './_http.mjs';

// Avature provider — one employer's Avature career site (→ tracked_companies).
//
// Avature sites usually sit on the employer's own domain
// (`https://apply.deloittece.com/en_US/careers`), so nothing in the URL says
// "Avature" and this provider has no detect(): an entry reaches it only with an
// explicit `provider: avature`.
//
// The site's RSS feed (`/SearchJobs/feed/`) carries only the 20 newest postings,
// with no location, and ignores paging, so it cannot see a whole board. The
// search page is server-rendered and pages by query string:
//
//   <origin>/<locale>/<portal>/SearchJobs/?jobRecordsPerPage=10&jobOffset=N
//   → <article class="article article--result">
//        <h3 …><a href="…/JobDetail/<Slug>/<id>"> Title </a></h3>
//        <div class="article__header__text__subtitle"><span> City - Country </span> …
//
// Ten rows a page whatever size is asked, so a 459-posting board is 46 requests
// (checked on 2026-11-12). The walk stops at the first page with no new rows,
// at the page count the site states, or at this provider's own ceiling. No
// description in the list (fetch-jd.mjs reads the posting page).
//
// The request host is the careers_url's own host, https only, and every request
// refuses redirects; posting links are kept only on that host.

const PER_PAGE = 10;
const DEFAULT_MAX_PAGES = 80;
const MAX_PAGES_CAP = 300;
const INTER_PAGE_DELAY_MS = 250;
const SEGMENT_RE = /^[A-Za-z0-9_-]{1,60}$/;

/**
 * `{ origin, base }` from an Avature careers URL ("https://host/en_US/careers"),
 * where base is the search path without its trailing slash. Null when it is not one. Never throws.
 * @param {unknown} raw
 */
export function avatureSite(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  const at = parts.findIndex((p) => p === 'SearchJobs' || p === 'JobDetail');
  const keep = (at >= 0 ? parts.slice(0, at) : parts).slice(0, 2);
  if (!keep.length || !keep.every((p) => SEGMENT_RE.test(p))) return null;
  const origin = `https://${parsed.hostname.toLowerCase()}`;
  return { origin, base: `${origin}/${keep.join('/')}` };
}

function resolveMaxPages(entry) {
  const v = entry?.max_pages;
  if (Number.isInteger(v) && v > 0) return Math.min(v, MAX_PAGES_CAP);
  return DEFAULT_MAX_PAGES;
}

const clean = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/**
 * One search page → its rows, and the total the page states (or null). Exported for unit tests.
 *
 * @param {string} html
 * @param {string} origin - posting links off this origin are dropped
 * @param {string} company
 */
export function parseAvaturePage(html, origin, company) {
  const h = String(html ?? '');
  const total = Number(h.match(/\bof\s+([\d,]+)\s*</)?.[1]?.replace(/,/g, '')) || null;
  const jobs = [];
  for (const block of h.split(/<article\b[^>]*\barticle--result\b[^>]*>/).slice(1)) {
    const a = block.match(/<h3\b[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    let url = '';
    try {
      const u = new URL(decodeEntities(a[1]), origin);
      if (u.protocol === 'https:' && `https://${u.hostname}` === origin && /\/JobDetail\//.test(u.pathname)) url = u.href;
    } catch { /* malformed → drop */ }
    const title = clean(a[2]);
    if (!url || !title) continue;
    const sub = block.match(/article__header__text__subtitle[^>]*>\s*<span\b[^>]*>([\s\S]*?)<\/span>/i);
    // "Tirana - Albania" → "Tirana, Albania", the shape the location filter and the Apply verdict read.
    const location = sub ? clean(sub[1]).replace(/\s+-\s+/g, ', ') : '';
    jobs.push({ title, url, company, location });
  }
  return { jobs, total };
}

function companyName(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Avature';
}

/** @type {Provider} */
export default {
  id: 'avature',

  async fetch(entry, ctx) {
    const site = avatureSite(entry?.careers_url);
    if (!site) throw new Error(`avature: cannot derive the search page for ${companyName(entry)} — careers_url must be https://<host>/<locale>/<portal>`);
    const company = companyName(entry);
    const probeCap = Number(ctx?.maxPages) > 0 ? Number(ctx.maxPages) : Infinity;
    const limit = Math.min(resolveMaxPages(entry), probeCap);

    const byUrl = new Map();
    let total = null;
    let page = 0;
    for (; page < limit; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      const url = `${site.base}/SearchJobs/?jobRecordsPerPage=${PER_PAGE}&jobOffset=${page * PER_PAGE}`;
      const opts = { redirect: 'error', timeoutMs: 20_000, headers: { accept: 'text/html,application/xhtml+xml' } };
      let html;
      try {
        html = ctx.maxPages ? await ctx.fetchText(url, opts) : await fetchTextWithRetry(ctx, url, opts);
      } catch (err) {
        // The first page failing is a broken board; a later one keeps what was read.
        if (page === 0 || ctx.maxPages) throw err;
        console.warn(`avature: ${company} page ${page + 1} failed (${err.message}); keeping ${byUrl.size} rows`);
        return [...byUrl.values()];
      }
      const parsed = parseAvaturePage(html, site.origin, company);
      if (page === 0 && !parsed.jobs.length && !/article--result|SearchJobs/.test(html)) {
        throw new Error('avature: the search page has no result list — the site changed shape');
      }
      total ??= parsed.total;
      const before = byUrl.size;
      for (const j of parsed.jobs) if (!byUrl.has(j.url)) byUrl.set(j.url, j);
      if (byUrl.size === before) return [...byUrl.values()];
      if (total && (page + 1) * PER_PAGE >= total) return [...byUrl.values()];
    }
    if (limit === resolveMaxPages(entry) && total && byUrl.size < total) {
      console.warn(`avature: ${company} stopped at ${limit} pages with ${byUrl.size} of ${total}; raise max_pages on this entry`);
    }
    return [...byUrl.values()];
  },
};
