import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Telegrafi Jobs provider — board-wide RSS feed (https://jobs.telegrafi.com/feed).
// Kosovo's job board run by the Telegrafi news site: many employers, one feed,
// public and no-auth. The feed carries the 25 most recent postings, which on
// this board is two to three weeks of listings, so a nightly scan sees them all.
//
// Wire in via a `job_boards:` entry with `provider: telegrafi`.
//
// Each <item> has a "Role at Company" <title>, the posting <link>, a <pubDate>
// and an HTML <description> that opens with a fixed header (Company, Location,
// Type, Salary) followed by the posting body, so the description comes for free.
//
// Location: the board lists jobs in Kosovo and gives the town alone
// ("Prizren", "Pejë"), or the literal "null" when the employer set none. The
// country is added here so a location filter can tell where the job is;
// "Remote" is passed through as written.

const FEED_URL = 'https://jobs.telegrafi.com/feed';
const TRUSTED_HOST = 'jobs.telegrafi.com';
const COUNTRY = 'Kosovo';

/** @param {string} url */
function assertTelegrafiUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`telegrafi: invalid URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`telegrafi: URL must use HTTPS: ${url}`);
  if (parsed.hostname !== TRUSTED_HOST) {
    throw new Error(`telegrafi: untrusted hostname "${parsed.hostname}" - must be ${TRUSTED_HOST}`);
  }
  return url;
}

// NaN-safe Date.parse - `|| undefined` would also coerce a valid epoch 0.
function toEpochMs(value) {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** @type {Provider} */
export default {
  id: 'telegrafi',

  detect(entry) {
    return entry?.provider === 'telegrafi' ? { url: FEED_URL } : null;
  },

  async fetch(entry, ctx) {
    const feedUrl = assertTelegrafiUrl(FEED_URL);
    // redirect:'error' prevents SSRF via server-side redirects; combined with
    // assertTelegrafiUrl above it keeps the request pinned to jobs.telegrafi.com.
    const text = await ctx.fetchText(feedUrl, { redirect: 'error' });
    return parseTelegrafiFeed(text);
  },
};

// The first <tag>...</tag> in a block: its inner markup with a CDATA wrapper
// removed, and whether there was one. ['', false] when the tag is absent.
function tagInner(block, tag) {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return ['', false];
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return cdata ? [cdata[1].trim(), true] : [m[1].trim(), false];
}

// A tag's text: CDATA is already text, anything else has its entities decoded.
function tagText(block, tag) {
  const [inner, cdata] = tagInner(block, tag);
  return cdata ? inner : decodeEntities(inner).trim();
}

function cleanUrl(value) {
  if (!value) return '';
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === TRUSTED_HOST ? parsed.href : '';
  } catch {
    return '';
  }
}

// One line of the description's header: `<p><strong>Company:</strong> Acme</p>`.
function headerField(html, name) {
  const m = html.match(new RegExp(`<strong>\\s*${name}:\\s*</strong>([^<]*)`, 'i'));
  const value = m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
  return value.toLowerCase() === 'null' ? '' : value;
}

// "Role at Company" → "Role". The company named in the header is the one to
// strip; without it the last " at " is the split, since a role can contain one.
function splitTitle(rawTitle, company) {
  const text = rawTitle.replace(/\s+/g, ' ').trim();
  if (company && text.toLowerCase().endsWith(` at ${company.toLowerCase()}`)) {
    return { title: text.slice(0, -(company.length + 4)).trim(), company };
  }
  if (company) return { title: text, company };
  const at = text.lastIndexOf(' at ');
  return at > 0 ? { title: text.slice(0, at).trim(), company: text.slice(at + 4).trim() } : { title: text, company: '' };
}

function resolveLocation(place) {
  if (!place) return COUNTRY;
  if (/remote/i.test(place) || /kosov/i.test(place)) return place;
  return `${place}, ${COUNTRY}`;
}

// The posting body: what follows the header's closing <br/>, without the
// "Apply for this position" link the feed appends to every item.
function bodyText(html) {
  const cut = html.search(/<br\s*\/?>/i);
  const body = (cut === -1 ? html : html.slice(cut)).replace(/<p>\s*<a\b[^>]*>\s*Apply for this position\s*<\/a>\s*<\/p>\s*$/i, '');
  return htmlToText(body);
}

/**
 * Parse the Telegrafi Jobs RSS feed. Exported for unit tests.
 *
 * Items without a usable https link on jobs.telegrafi.com, or without a title,
 * are dropped. `description` is set only when the item carries body text (a
 * posting that is one image has none).
 *
 * @param {string} xml - raw RSS feed body
 * @returns {Array<{title: string, url: string, company: string, location: string, description?: string, postedAt?: number}>}
 */
export function parseTelegrafiFeed(xml) {
  if (typeof xml !== 'string') return [];
  const jobs = [];
  const blocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];

  for (const item of blocks) {
    const url = cleanUrl(tagText(item, 'link'));
    if (!url) continue;

    const [html] = tagInner(item, 'description');
    const { title, company } = splitTitle(tagText(item, 'title'), headerField(html, 'Company'));
    if (!title) continue;

    const job = { title, company, location: resolveLocation(headerField(html, 'Location')), url };
    const description = bodyText(html);
    if (description) job.description = description;
    const postedAt = toEpochMs(tagText(item, 'pubDate'));
    if (postedAt !== undefined) job.postedAt = postedAt;
    jobs.push(job);
  }

  return jobs;
}
