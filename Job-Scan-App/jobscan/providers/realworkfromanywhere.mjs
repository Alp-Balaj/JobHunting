// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { parseRssItems, onHost } from './_rss-items.mjs';

// Real Work From Anywhere: public RSS feed (https://www.realworkfromanywhere.com/rss.xml, robots.txt
// allows it), ~140 newest postings, full description text. The board only lists employers that say
// they hire from anywhere, but the feed has no location field, so the location stays empty and the
// eligibility rules read the description. Title is "Role at Company"; <author> is the company.
// Wire in via a `job_boards:` entry with `provider: realworkfromanywhere`.

const FEED_URL = 'https://www.realworkfromanywhere.com/rss.xml';
const HOST = 'realworkfromanywhere.com';

/** @type {Provider} */
export default {
  id: 'realworkfromanywhere',
  detect: (entry) => (entry?.provider === 'realworkfromanywhere' ? { url: FEED_URL } : null),
  async fetch(entry, ctx) {
    const xml = await ctx.fetchText(FEED_URL, { redirect: 'error' });
    return parseRssItems(xml)
      .filter((i) => i.title && onHost(i.link, HOST))
      .map((i) => {
        const at = i.title.lastIndexOf(' at ');
        const company = i.author || (at > 0 ? i.title.slice(at + 4).trim() : '');
        const title = at > 0 && company && i.title.endsWith(company) ? i.title.slice(0, at).trim() : i.title;
        return { title, url: i.link, company, location: '', description: i.description, postedAt: i.postedAt };
      });
  },
};
