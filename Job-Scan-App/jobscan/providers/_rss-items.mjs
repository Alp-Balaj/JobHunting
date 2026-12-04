// @ts-check
// Tiny RSS <item> reader shared by the feed-only boards (realworkfromanywhere.mjs,
// remotefirstjobs.mjs). Files prefixed with _ are never loaded as providers.
import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';

/** Text of the first <tag> in a block: CDATA unwrapped, else entity-decoded. '' when absent. */
function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decodeEntities(m[1])).trim();
}

/**
 * @param {string} xml
 * @returns {Array<{title: string, link: string, description: string, author: string, postedAt?: number}>}
 */
export function parseRssItems(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    const ms = Date.parse(tagText(b, 'pubDate'));
    out.push({
      title: tagText(b, 'title'),
      link: tagText(b, 'link'),
      description: htmlToText(tagText(b, 'description')),
      author: tagText(b, 'author'),
      postedAt: Number.isNaN(ms) ? undefined : ms,
    });
  }
  return out;
}

/** Only https links on the given host (or a subdomain) survive. */
export function onHost(url, host) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === host || u.hostname.endsWith(`.${host}`));
  } catch { return false; }
}
