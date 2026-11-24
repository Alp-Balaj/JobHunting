// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Hacker News "Ask HN: Who is hiring?" provider. The monthly thread is posted by the
// `whoishiring` account; every top-level comment is one employer's posting, written
// "Company | Role | Location | REMOTE | ..." by convention. Read through HN's official
// Algolia search API (no key): the newest thread, then its top-level comments.
//
// Posters are the hiring companies themselves (the thread forbids recruiters and boards).
// Only comments that say REMOTE are kept; the location column is whatever the header
// line says about place (e.g. "REMOTE (EU)", "Remote, Worldwide"), so the Apply verdict
// can read it. A header that names no place leaves the location at "Remote".
//
// Wire in via a `job_boards:` entry with `provider: hnhiring`.

import { htmlToText } from './_html-to-text.mjs';

const API = 'https://hn.algolia.com/api/v1';
const BODY_CAP = 6_000;
const MAX_PAGES = 5; // 1000 comments a page: a thread has ~500 top-level postings

const ROLE = /engineer|developer|dev\b|programmer|architect|devops|sre\b|qa\b|tester|scientist|designer|manager|lead|cto\b|founder|analyst|researcher|specialist|administrator|full.?stack|back.?end|front.?end|ml\b|ai\b/i;
const PLACE = /remote|onsite|on-site|hybrid|worldwide|global|anywhere|europe|\bEU\b|emea|\bUK\b|\bUSA?\b|germany|kosovo|balkan|cet\b|utc|timezone|time zone/i;

/** @param {string} line */
function parseHeader(line, fallbackCompany) {
  const parts = line.split('|').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const company = parts[0].slice(0, 80);
  const rest = parts.slice(1);
  const title = rest.find((p) => ROLE.test(p) && p.length < 120) ?? '';
  const place = rest.filter((p) => p !== title && PLACE.test(p) && p.length < 80).join(' · ');
  return { company: company || fallbackCompany, title, place };
}

/** @type {Provider} */
export default {
  id: 'hnhiring',

  async fetch(entry, ctx) {
    const found = await ctx.fetchJson(
      `${API}/search_by_date?query=${encodeURIComponent('Ask HN: Who is hiring?')}&tags=story,author_whoishiring&hitsPerPage=5`,
      { redirect: 'error' });
    if (!found || !Array.isArray(found.hits)) throw new Error('hnhiring: unexpected search response');
    const story = found.hits.find((h) => /who is hiring/i.test(h.title ?? '') && !/freelancer|seeking/i.test(h.title ?? ''));
    if (!story) throw new Error('hnhiring: no "Who is hiring" thread found');

    const jobs = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await ctx.fetchJson(
        `${API}/search_by_date?tags=comment,story_${story.objectID}&hitsPerPage=1000&page=${page}`,
        { redirect: 'error' });
      const hits = res?.hits;
      if (!Array.isArray(hits) || !hits.length) break;
      for (const c of hits) {
        if (String(c.parent_id) !== String(story.objectID)) continue; // replies are not postings
        const text = htmlToText(c.comment_text ?? '', BODY_CAP);
        const header = parseHeader(text.split('\n').find((l) => l.trim()) ?? '', entry.name || 'HN Who is hiring');
        if (!header?.title) continue;
        if (!/remote/i.test(text.slice(0, 600))) continue;
        jobs.push({
          title: header.title,
          url: `https://news.ycombinator.com/item?id=${c.objectID}`,
          company: header.company,
          location: header.place || 'Remote',
          description: text,
          postedAt: c.created_at_i ? c.created_at_i * 1000 : undefined,
        });
      }
      if (page + 1 >= (res.nbPages ?? 1)) break;
    }
    return jobs;
  },
};
