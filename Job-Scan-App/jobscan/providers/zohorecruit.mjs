// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { sleep } from './_http.mjs';

// Zoho Recruit provider — one employer's public career site (→ tracked_companies).
//
// A career site lives at `https://<tenant>.zohorecruit.<tld>/jobs/<Portal>`
// (`<tld>`: com, eu, in, com.au, jp, com.cn). robots.txt allows `/jobs/*` and
// disallows the rest. The site's RSS feed (`/jobs/<Portal>/rss`) is advertised
// but answered "the joblist has been removed" when checked on 2026-11-12, and
// no JSON endpoint is public. The listing page itself carries every published
// opening, server-rendered, as entity-encoded JSON in a hidden input:
//
//   <input type="hidden" value="[{&#34;Posting_Title&#34;:…}]" id="jobs">
//   → [{ id, Posting_Title, Job_Opening_Name, City, State, Country, Job_Type,
//        Team, Publish, Is_Locked, Keep_on_Career_Site }]
//
// One request per scan, no pagination, no description and no date in it. A
// posting's page is `/jobs/<Portal>/<id>/<Title-Slug>`; that page puts the full
// record (Job_Description included) in `var jobs = JSON.parse('…')`, which
// `parseZohoPostingPage` below reads for fetch-jd.mjs.
//
// Many openings leave City and Country empty and name the place only in the
// description ("join our team in Prishtina"). With `fetchDetails: true` the
// provider reads the posting page of those rows (and only those, at most
// `detailLimit`, default 40; never during a health probe), stores the
// description, and fills the location from the entry's `offices:` map — an
// office whose words appear in the description:
//
//   offices:
//     "Prishtina, Kosovo": [prishtin, kosov]
//
// A row whose description names no listed office keeps an empty location, so
// the location filter drops it as before. Nothing is guessed.
//
// The host is checked against `<tenant>.zohorecruit.<tld>` before any request,
// and redirects are refused.

const HOST_RE = /^([a-z0-9][a-z0-9-]{0,62})\.zohorecruit\.(com|eu|in|com\.au|jp|com\.cn)$/;
const PORTAL_RE = /^[A-Za-z0-9_-]{1,100}$/;
const ID_RE = /^\d{6,30}$/;

/**
 * `{ origin, portal }` from a Zoho Recruit career-site URL, or null. Never throws.
 * @param {unknown} raw
 */
export function zohoSite(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || !HOST_RE.test(host)) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts[0] !== 'jobs' || !parts[1] || !PORTAL_RE.test(parts[1])) return null;
  return { origin: `https://${host}`, portal: parts[1] };
}

/** "Senior Frontend (Angular) Developer" → "Senior-Frontend-Angular-Developer", as the site links it. */
export function zohoSlug(title) {
  return String(title).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'job';
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * The listing page → jobs. Exported for unit tests.
 *
 * @param {string} html - the career-site page
 * @param {{origin: string, portal: string}} site
 * @param {string} company
 * @returns {Array<{title: string, url: string, company: string, location: string}>}
 */
export function parseZohoListing(html, site, company) {
  const h = String(html ?? '');
  const input = h.match(/<input\b(?=[^>]*\bid="jobs")[^>]*>/i)?.[0];
  if (!input) {
    if (!h.trim()) return [];
    throw new Error('zohorecruit: page has no <input id="jobs"> — the career site changed shape');
  }
  const value = input.match(/\bvalue="([^"]*)"/)?.[1] ?? '';
  if (!value.trim()) return [];
  let data;
  try {
    data = JSON.parse(decodeEntities(value));
  } catch {
    throw new Error('zohorecruit: the jobs list is not JSON');
  }
  if (!Array.isArray(data)) {
    throw new Error(`zohorecruit: unexpected jobs list (keys: ${Object.keys(data ?? {}).join(',') || 'none'})`);
  }
  const out = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    if (row.Publish === false) continue;
    const title = str(row.Posting_Title) || str(row.Job_Opening_Name);
    const id = String(row.id ?? '');
    if (!title || !ID_RE.test(id)) continue;
    // portal and id are both charset-checked, so they go into the path as they are.
    const url = `${site.origin}/jobs/${site.portal}/${id}/${zohoSlug(title)}`;
    const location = [str(row.City), str(row.State), str(row.Country)].filter(Boolean).join(', ');
    out.push({ title, url, company, location });
  }
  return out;
}

/**
 * A posting page → its record, or null when the page has none. fetch-jd.mjs uses
 * this: the description is in a JavaScript string, not in the HTML, so the
 * generic extractor finds nothing. Never throws.
 *
 * @param {string} html
 * @returns {{title: string, location: string, jobType: string, experience: string, descriptionHtml: string} | null}
 */
export function parseZohoPostingPage(html) {
  const m = String(html ?? '').match(/var jobs = JSON\.parse\('((?:[^'\\]|\\.)*)'\)/);
  if (!m) return null;
  const literal = m[1].replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[\s\S])/g, (_, e) => {
    if ((e[0] === 'x' && e.length === 3) || (e[0] === 'u' && e.length === 5)) return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[e] ?? e;
  });
  let data;
  try {
    data = JSON.parse(literal);
  } catch {
    return null;
  }
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || typeof row.Job_Description !== 'string') return null;
  return {
    title: str(row.Posting_Title) || str(row.Job_Opening_Name),
    location: [str(row.City), str(row.State), str(row.Country)].filter(Boolean).join(', '),
    jobType: str(row.Job_Type),
    experience: str(row.Work_Experience),
    descriptionHtml: row.Job_Description,
  };
}

const DEFAULT_DETAIL_LIMIT = 40;
const DETAIL_LIMIT_CAP = 200;
const DETAIL_DELAY_MS = 250;

/** The offices whose words the text names, as "Place; Place", or ''. Exported for unit tests. */
export function officesNamed(text, offices) {
  if (!offices || typeof offices !== 'object') return '';
  const t = String(text ?? '').toLowerCase();
  const found = [];
  for (const [place, words] of Object.entries(offices)) {
    const list = (Array.isArray(words) ? words : [words]).map((w) => String(w ?? '').trim().toLowerCase()).filter(Boolean);
    if (list.some((w) => t.includes(w))) found.push(place);
  }
  return found.join('; ');
}

/**
 * Read the posting page of every row with no location: description in, location from `offices:`.
 * A failed page leaves its row as it was; the rest go on.
 */
async function addDetails(jobs, entry, ctx) {
  const cap = Number.isInteger(entry?.detailLimit) && entry.detailLimit > 0 ? Math.min(entry.detailLimit, DETAIL_LIMIT_CAP) : DEFAULT_DETAIL_LIMIT;
  const todo = jobs.filter((j) => !j.location);
  if (todo.length > cap) console.warn(`zohorecruit: ${todo.length} rows without a location, reading the first ${cap}; raise detailLimit on ${companyName(entry)}`);
  let n = 0;
  for (const job of todo.slice(0, cap)) {
    if (n++ > 0) await sleep(DETAIL_DELAY_MS, ctx);
    let page;
    try {
      page = parseZohoPostingPage(await ctx.fetchText(job.url, { redirect: 'error', timeoutMs: 20_000, headers: { accept: 'text/html,application/xhtml+xml' } }));
    } catch {
      continue;
    }
    if (!page) continue;
    const description = htmlToText(page.descriptionHtml, 12_000);
    if (description) job.description = description;
    job.location = page.location || officesNamed(description, entry.offices);
  }
  return jobs;
}

function companyName(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Zoho Recruit';
}

/** @type {Provider} */
export default {
  id: 'zohorecruit',

  detect(entry) {
    const site = zohoSite(entry?.careers_url);
    return site ? { url: `${site.origin}/jobs/${site.portal}` } : null;
  },

  async fetch(entry, ctx) {
    const site = zohoSite(entry?.careers_url);
    if (!site) {
      throw new Error(`zohorecruit: cannot derive the career site for ${companyName(entry)} — careers_url must be https://<tenant>.zohorecruit.com/jobs/<Portal>`);
    }
    // The page is ~1.7 MB of inline script around the list; give it time.
    const html = await ctx.fetchText(`${site.origin}/jobs/${site.portal}`, {
      redirect: 'error',
      timeoutMs: 20_000,
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    const jobs = parseZohoListing(html, site, companyName(entry));
    // A health probe only asks whether the board answers.
    if (entry?.fetchDetails === true && !(Number(ctx?.maxPages) > 0)) await addDetails(jobs, entry, ctx);
    return jobs;
  },
};
