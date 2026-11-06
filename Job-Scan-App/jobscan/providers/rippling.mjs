// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Rippling ATS provider — one employer's public job board (→ tracked_companies).
//
// A board lives at `https://ats.rippling.com/<slug>/jobs` and the same host
// serves it under a locale prefix (`/en-GB/<slug>/jobs`). Behind the page is a
// public, no-auth JSON endpoint that returns the whole board as one flat array:
//
//   https://api.rippling.com/platform/api/ats/v1/board/<slug>/jobs
//   → [{ uuid, name, url, department: { label }, workLocation: { label } }, …]
//
// No pagination and no description in the list payload (fetch-jd.mjs reads the
// posting page for the rows that survive the filters). A posting open in two
// places comes back as two rows with one uuid and url, differing only in
// workLocation; they are folded into one job whose location names both.
//
// The request host is a fixed literal and the slug is checked against a slug
// charset before it reaches the URL, so nothing from portals.yml can steer the
// fetch elsewhere. Posting URLs are kept only when they are HTTPS on rippling.com.

const BOARD_HOST = 'ats.rippling.com';
const API_BASE = 'https://api.rippling.com/platform/api/ats/v1/board';
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const LOCALE_RE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

/**
 * Board slug from a careers URL on ats.rippling.com, or null. Never throws.
 * @param {unknown} raw
 */
function slugFromUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== BOARD_HOST) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  // "/en-GB/acme/jobs": the locale comes first. A board named like a locale
  // ("/de/jobs") has nothing after it but "jobs", so it is still read as a slug.
  if (parts.length > 1 && LOCALE_RE.test(parts[0]) && parts[1] !== 'jobs') parts.shift();
  const slug = parts[0];
  return slug && SLUG_RE.test(slug) ? slug : null;
}

/** @param {import('./_types.js').PortalEntry} entry */
function resolveApiUrl(entry) {
  const slug = slugFromUrl(entry?.careers_url) ?? slugFromUrl(entry?.api);
  return slug ? `${API_BASE}/${slug}/jobs` : null;
}

function fallbackCompany(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Rippling';
}

/** Keep only an absolute HTTPS posting link on rippling.com. */
function cleanUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const parsed = new URL(value.trim());
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && (host === 'rippling.com' || host.endsWith('.rippling.com')) ? parsed.href : '';
  } catch {
    return '';
  }
}

const label = (v) => (typeof v === 'string' ? v : typeof v?.label === 'string' ? v.label : '').trim();

/**
 * Normalize the board endpoint's response. Exported for unit tests.
 *
 * @param {unknown} data - parsed JSON body
 * @param {string} [company] - company label for every posting
 * @returns {Array<{title: string, url: string, company: string, location: string}>}
 */
export function parseRipplingJobs(data, company = 'Rippling') {
  if (data == null) return [];
  if (!Array.isArray(data)) {
    throw new Error(`rippling: unexpected response shape (keys: ${Object.keys(/** @type {object} */ (data)).join(',') || 'none'})`);
  }
  /** @type {Map<string, {title: string, url: string, company: string, location: string}>} */
  const byUrl = new Map();
  for (const row of data) {
    const title = typeof row?.name === 'string' ? row.name.trim() : '';
    const url = cleanUrl(row?.url);
    if (!title || !url) continue;
    const place = label(row.workLocation);
    const seen = byUrl.get(url);
    if (!seen) {
      byUrl.set(url, { title, url, company, location: place });
    } else if (place && !seen.location.split('; ').includes(place)) {
      seen.location = seen.location ? `${seen.location}; ${place}` : place;
    }
  }
  return [...byUrl.values()];
}

/** @type {Provider} */
export default {
  id: 'rippling',

  detect(entry) {
    const url = resolveApiUrl(entry);
    return url ? { url } : null;
  },

  async fetch(entry, ctx) {
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) {
      throw new Error(`rippling: cannot derive the board for ${fallbackCompany(entry)} — careers_url must be https://${BOARD_HOST}/<slug>/jobs`);
    }
    // redirect:'error' keeps the request on api.rippling.com.
    const data = await ctx.fetchJson(apiUrl, { redirect: 'error' });
    return parseRipplingJobs(data, fallbackCompany(entry));
  },
};
