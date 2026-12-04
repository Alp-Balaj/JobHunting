// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { parseRssItems, onHost } from './_rss-items.mjs';

// RemoteFirstJobs (jobscollider.com redirects here): public RSS feed
// (https://remotefirstjobs.com/feed, robots.txt allows it; only /api/ is disallowed and not used).
// The 100 newest postings across every function, with full description text and the employer in the
// title ("Role at Company"). No location field, so it stays empty and the eligibility rules read the
// description. Wire in via a `job_boards:` entry with `provider: remotefirstjobs`.

const FEED_URL = 'https://remotefirstjobs.com/feed';
const HOST = 'remotefirstjobs.com';

/** @type {Provider} */
export default {
  id: 'remotefirstjobs',
  detect: (entry) => (entry?.provider === 'remotefirstjobs' ? { url: FEED_URL } : null),
  async fetch(entry, ctx) {
    const xml = await ctx.fetchText(FEED_URL, { redirect: 'follow' });
    return parseRssItems(xml)
      .filter((i) => i.title && onHost(i.link, HOST))
      .map((i) => {
        const at = i.title.lastIndexOf(' at ');
        const title = at > 0 ? i.title.slice(0, at).trim() : i.title;
        const company = at > 0 ? i.title.slice(at + 4).trim() : '';
        return { title, url: i.link, company, location: '', description: i.description, postedAt: i.postedAt };
      });
  },
};
