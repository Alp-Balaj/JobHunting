// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Remotive provider — board-wide aggregator feed
// (https://remotive.com/api/remote-jobs). Returns { jobs: [...] }. The full
// feed (no ?search=) is fetched so scan.mjs's filters.title_include can gate on the
// configured AI/ML titles; the feed's own ?search= is too narrow (a substring
// match that misses e.g. "ML Engineer").
//
// Wire in via a `job_boards:` entry with `provider: remotive`.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToText } from './_html-to-text.mjs';

// Polling guidance (https://github.com/remotive-com/remote-jobs-api, README "Rate limit"): the feed
// changes slowly, so fetch it at most ~4 times a day; more than 2 requests a minute are blocked.
// The scanner is run on demand, so the raw feed is cached on disk and reused for CACHE_MIN_HOURS.
const CACHE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', '.cache', 'remotive.json');
const CACHE_MIN_HOURS = 6;

function readCache() {
  try {
    const c = JSON.parse(readFileSync(CACHE_FILE, 'utf8'));
    if (c && Array.isArray(c.json?.jobs) && Date.now() - c.at < CACHE_MIN_HOURS * 3_600_000) return c.json;
  } catch { /* no cache */ }
  return null;
}
function writeCache(json) {
  try {
    mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify({ at: Date.now(), json }));
  } catch { /* cache is best-effort */ }
}

/** Remotive's `salary` is free text ("$57K - $67K", "$14/hour"). Only a yearly range becomes a salary. */
export function parseRemotiveSalary(text) {
  if (typeof text !== 'string' || !text.trim()) return undefined;
  if (/hour|\/h|month|week|day|daily/i.test(text)) return undefined;
  const nums = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(k)?/gi)].map((m) => {
    const n = Number(m[1].replace(',', m[2] ? '.' : '')) * (m[2] ? 1000 : 1);
    return Number.isFinite(n) ? n : 0;
  }).filter((n) => n >= 1000);
  if (!nums.length) return undefined;
  const currency = /€|eur/i.test(text) ? 'EUR' : /£|gbp/i.test(text) ? 'GBP' : /\$|usd/i.test(text) ? 'USD' : undefined;
  return { min: Math.min(...nums), max: Math.max(...nums), currency };
}

const FEED_URL = 'https://remotive.com/api/remote-jobs';
const BODY_CAP = 12_000;

const toEpochMs = (value) => {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

/** @type {Provider} */
export default {
  id: 'remotive',

  /**
   * Fetches and normalizes postings from the Remotive public feed.
   * @param {{ name?: string }} entry - The job_boards entry being processed.
   * @param {{ fetchJson: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<any> }} ctx - HTTP context.
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string}>>}
   */
  async fetch(entry, ctx) {
    // redirect:'error' prevents SSRF via server-side redirects
    const cached = readCache();
    const json = cached ?? await ctx.fetchJson(FEED_URL, { redirect: 'error' });
    if (!json || !Array.isArray(json.jobs)) {
      throw new Error(`remotive: unexpected API response — expected { jobs: [...] }, got keys: [${json ? Object.keys(json).join(', ') : 'null'}]`);
    }

    if (!cached) writeCache(json);
    return json.jobs
      .filter(j => j && typeof j === 'object'
        && typeof j.title === 'string' && j.title.trim() !== ''
        && typeof j.url === 'string' && /^https?:\/\//i.test(j.url.trim()))
      .map(j => ({
        title: j.title.trim(),
        url: j.url.trim(),
        company: typeof j.company_name === 'string' && j.company_name.trim() ? j.company_name.trim() : (entry.name || 'Remotive'),
        location: typeof j.candidate_required_location === 'string' ? j.candidate_required_location.trim() : '',
        // The feed ships the full body as HTML; keep it so the phrase filter and
        // the gap analysis see more than the title (fetch-jd then skips this row).
        description: htmlToText(j.description, BODY_CAP),
        postedAt: toEpochMs(j.publication_date),
        salary: parseRemotiveSalary(j.salary),
      }));
  },
};
