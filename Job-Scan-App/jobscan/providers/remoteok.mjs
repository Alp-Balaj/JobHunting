// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// RemoteOK provider — board-wide aggregator feed (https://remoteok.com/api).
// Returns the latest ~100 remote postings as a JSON array; index 0 is a
// {last_updated, legal} metadata object and is skipped. scan.mjs applies the
// configured filters (title_include / location_include) to the returned rows.
//
// Wire in via a `job_boards:` entry with `provider: remoteok`.
// RemoteOK API ToS asks for a follow link-back when republishing — N/A for
// private scanning, but don't redistribute this feed publicly without it.

import { htmlToText } from './_html-to-text.mjs';

const FEED_URL = 'https://remoteok.com/api';

// The feed arrives double-encoded: the UTF-8 bytes of every non-ASCII character were read as
// Latin-1 and encoded again, so "we’ll" comes as "weâ\u0080\u0099ll" and an em dash as "â\u0080\u0094".
// Each run of Latin-1 code units that is a well-formed UTF-8 sequence is turned back into the
// character it spells; anything else (a real "é" on its own is not valid UTF-8) is left as it is,
// so the day the feed is fixed upstream this does nothing.
const MOJIBAKE_RE = /[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}|[\u00f0-\u00f4][\u0080-\u00bf]{3}/g;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** "weâ\u0080\u0099ll" → "we’ll". Exported for the tests. */
export function repairMojibake(value) {
  if (typeof value !== 'string' || !/[\u00c2-\u00f4]/.test(value)) return value;
  return value.replace(MOJIBAKE_RE, (run) => {
    try { return UTF8.decode(Uint8Array.from(run, (c) => c.charCodeAt(0))); } catch { return run; }
  });
}
const BODY_CAP = 12_000;

/** RemoteOK's `epoch` is seconds; `date` is ISO. Prefer the number. */
function postedAt(j) {
  if (typeof j.epoch === 'number' && Number.isFinite(j.epoch) && j.epoch > 0) return j.epoch < 1_000_000_000_000 ? j.epoch * 1000 : j.epoch;
  if (typeof j.date === 'string') { const t = Date.parse(j.date); if (!Number.isNaN(t)) return t; }
  return undefined;
}

/** salary_min / salary_max are annual USD; 0 means unknown. */
function salary(j) {
  const min = Number(j.salary_min) || 0;
  const max = Number(j.salary_max) || 0;
  return min || max ? { min: min || undefined, max: max || undefined, currency: 'USD' } : undefined;
}

/** @type {Provider} */
export default {
  id: 'remoteok',

  /**
   * Fetches and normalizes postings from the RemoteOK public feed.
   * @param {{ name?: string }} entry - The job_boards entry being processed.
   * @param {{ fetchJson: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<any> }} ctx - HTTP context.
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string}>>}
   */
  async fetch(entry, ctx) {
    // redirect:'error' prevents SSRF via server-side redirects
    const data = await ctx.fetchJson(FEED_URL, { redirect: 'error' });
    if (!Array.isArray(data)) {
      throw new Error(`remoteok: unexpected API response — expected a JSON array, got ${data === null ? 'null' : typeof data}`);
    }

    return data
      .filter(j => j && typeof j === 'object'
        && typeof j.position === 'string' && j.position.trim() !== ''
        && typeof j.url === 'string' && /^https?:\/\//i.test(j.url.trim()))
      .map(j => ({ ...j, position: repairMojibake(j.position), company: repairMojibake(j.company), location: repairMojibake(j.location), description: repairMojibake(j.description) }))
      .map(j => ({
        title: j.position.trim(),
        url: j.url.trim(),
        company: typeof j.company === 'string' && j.company.trim() ? j.company.trim() : (entry.name || 'RemoteOK'),
        location: typeof j.location === 'string' ? j.location.trim() : '',
        description: htmlToText(j.description, BODY_CAP),
        postedAt: postedAt(j),
        salary: salary(j),
      }));
  },
};
