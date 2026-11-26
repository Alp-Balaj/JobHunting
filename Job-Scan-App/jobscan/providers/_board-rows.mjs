// @ts-check
// Row helpers shared by the investor portfolio boards (a16z.mjs, consider.mjs): boards that list
// other employers' openings and link out to them.
// Files prefixed with _ are never loaded as providers by scan.mjs.

/** Trimmed non-empty strings from a value that may be a list, one string, or nothing. */
export const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);

/**
 * The employer's posting behind a board row, or '' when the link is not a plain https URL.
 * Ashby and Workday apply links are the posting plus one path segment; the posting is what
 * gets read and what the same opening on another board is merged by.
 *
 * @param {unknown} raw
 */
export function employerPostingUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password) return '';
  const host = u.hostname.toLowerCase();
  if (host === 'jobs.ashbyhq.com') u.pathname = u.pathname.replace(/\/application\/?$/, '');
  else if (host.endsWith('.myworkdayjobs.com')) u.pathname = u.pathname.replace(/\/apply\/?$/, '');
  return u.href;
}

/**
 * A row's places as one location string. These boards list a place several ways ("Paris",
 * "Paris, Ile-de-France, France"); a shorter spelling that a longer one starts with is dropped.
 * A row the board marks remote that does not say so in its places gets "Remote" in front, which
 * is what the scan's filters read.
 *
 * @param {unknown} places
 * @param {boolean} remote
 */
export function joinPlaces(places, remote) {
  const all = [...new Set(list(places))];
  const kept = all.filter((p) => !all.some((o) => o !== p && o.toLowerCase().startsWith(`${p.toLowerCase()},`)));
  const text = kept.join('; ');
  if (remote && !/remote/i.test(text)) return text ? `Remote: ${text}` : 'Remote';
  return text;
}

/** `posted_days` from a query → an ISO-8601 day count ("P7D"), or undefined when not set. Throws on a bad value. */
export function postedSince(days, who) {
  if (days == null) return undefined;
  const d = Number(days);
  if (!Number.isInteger(d) || d < 1 || d > 365) throw new Error(`${who}: posted_days must be a whole number of days from 1 to 365, not "${days}"`);
  return `P${d}D`;
}

/** `remote` from a query → 'remote' | 'hybrid-or-remote' | undefined. Throws on a bad value. */
export function remoteMode(value, who) {
  if (value === true || value === 'remote') return 'remote';
  if (value === 'hybrid-or-remote') return 'hybrid-or-remote';
  if (value == null || value === false) return undefined;
  throw new Error(`${who}: remote must be true or "hybrid-or-remote", not "${value}"`);
}

/** Throws when a query is not a mapping or carries a key the provider does not know. */
export function checkQueryKeys(q, known, who) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error(`${who}: each query must be a mapping (${known.join(', ')})`);
  const unknown = Object.keys(q).find((k) => !known.includes(k));
  if (unknown) throw new Error(`${who}: unknown query key "${unknown}" (known: ${known.join(', ')})`);
}
