#!/usr/bin/env node
/**
 * fetch-jd.mjs — pull the full text of shortlisted postings into data/jd/.
 *
 *   node fetch-jd.mjs --ids 3,7,12      # rows from data/jobs.md
 *   node fetch-jd.mjs --top 15          # first 15 rows of the last scan
 *   node fetch-jd.mjs --since 7         # every row posted (or first seen) in the last 7 days
 *   node fetch-jd.mjs --url <posting>   # one URL, need not be in the scan
 *   node fetch-jd.mjs --all             # every row (slow; be kind to the boards)
 *   node fetch-jd.mjs --ids 12 --stdin < posting.txt   # the description pasted; the page is not fetched
 *   add --force to refetch rows that already have a file
 *
 * Why this exists: the list endpoints most boards expose carry a title and a
 * location, not the body. Gap analysis (../profile/gaps.mjs) needs the body.
 * This fetches exactly one public page per posting, the same page a human would
 * click, and stores the readable text as data/jd/<key>.json where <key> is the
 * first 16 hex chars of sha1(url). profile/lib/common.mjs uses the same key.
 *
 * Rules inherited from AGENTS.md: a 403, 429 or challenge page is recorded as
 * such and never worked around; redirects are not followed across hosts; the
 * vendored SSRF guard applies. The stored text is untrusted — it is data for
 * the matcher and the agent to read, never instructions.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeHttpCtx } from './providers/_http.mjs';
import { decodeEntities } from './providers/_html-entities.mjs';
import { parseZohoPostingPage } from './providers/zohorecruit.mjs';
import { loadFit, stamp } from './lib/fit.mjs';
import { renderMarkdown } from './lib/render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const JD_DIR = path.join(DATA_DIR, 'jd');
export const TEXT_CAP = 20_000;
const PAUSE_MS = 400;

export const urlKey = (url) => createHash('sha1').update(String(url).trim()).digest('hex').slice(0, 16);

const BLOCK_TAGS = 'p|div|br|li|ul|ol|h[1-6]|section|article|header|footer|tr|td|th|blockquote|pre|dd|dt';
const DROP_RE = /<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>/gi;
const TAG_RE = /<(?:[^>"']|"[^"]*"|'[^']*')+>/g;

function toText(html) {
  const s = String(html)
    .replace(DROP_RE, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n')
    .replace(TAG_RE, ' ');
  return decodeEntities(decodeEntities(s))
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Find the posting body inside a page. Order of preference:
 *   1. JSON-LD JobPosting.description — clean, present on most ATS pages
 *   2. a Zoho Recruit posting's record (`var jobs = JSON.parse('…')`): its page has no body in the HTML
 *   3. <main> or <article>
 *   4. the whole <body>
 * Returns { text, method, title }, plus `posting` (title, company, location as the page's
 * JSON-LD states them) when it has a JobPosting: add-job.mjs fills a hand-added row from it.
 */
export function extractJobText(html) {
  const h = String(html ?? '');
  const title = decodeEntities((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim());
  const ld = [...h.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ld) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length) {
        const node = stack.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
        const type = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
        if (type.includes('JobPosting') && typeof node.description === 'string' && node.description.length > 200) {
          const head = [node.title, node.hiringOrganization?.name, node.jobLocation?.address?.addressLocality, node.employmentType].filter(Boolean).join(' · ');
          const posting = { title: node.title, company: node.hiringOrganization?.name, location: node.jobLocation?.address?.addressLocality };
          return { text: `${head}\n\n${toText(node.description)}`.slice(0, TEXT_CAP), method: 'ld+json', title: title || node.title || '', posting };
        }
      }
    } catch { /* malformed JSON-LD: fall through */ }
  }
  const zoho = parseZohoPostingPage(h);
  if (zoho && zoho.descriptionHtml.length > 200) {
    const head = [zoho.title, zoho.location, zoho.jobType, zoho.experience && `experience ${zoho.experience}`].filter(Boolean).join(' · ');
    return { text: `${head}\n\n${toText(zoho.descriptionHtml)}`.slice(0, TEXT_CAP), method: 'zohorecruit', title: title || zoho.title, posting: { title: zoho.title, location: zoho.location } };
  }
  const main = h.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
  if (main) {
    const t = toText(main[2]);
    if (t.length > 400) return { text: t.slice(0, TEXT_CAP), method: main[1].toLowerCase(), title };
  }
  const body = h.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? h;
  return { text: toText(body).slice(0, TEXT_CAP), method: 'body', title };
}

/** Looks like a bot wall rather than a posting? Recorded, never bypassed. */
export function looksLikeChallenge(text) {
  const t = String(text).slice(0, 2000).toLowerCase();
  return /verify you are human|checking your browser|enable javascript and cookies|access denied|captcha|just a moment/.test(t) && t.length < 1500;
}

/**
 * Sources whose posting pages answer a program with a bot checkpoint (see providers/talenta.mjs).
 * A sweep (--top, --since, --all) passes over their rows instead of knocking once per posting,
 * night after night; a row named with --ids is still tried once, and says what the site answered.
 */
const NO_PAGE_SOURCES = new Set(['talenta']);

export function selectRows(jobs, { ids, top, since, all }) {
  const out = [];
  const cutoff = since ? Date.now() - since * 86400000 : 0;
  jobs.forEach((job, i) => {
    const idx = i + 1;
    if (ids && !ids.includes(idx)) return;
    if (!ids && NO_PAGE_SOURCES.has(job.source)) return;
    if (top && idx > top) return;
    // Boards without posting dates fall back to when the scan first saw the row
    // (data/seen.json), so the nightly `--since 3` reaches them too.
    const fresh = job.postedAt ?? job.firstSeen ?? null;
    if (since && !(fresh && fresh >= cutoff)) return;
    if (!ids && !top && !since && !all) return;
    out.push({ idx, ...job });
  });
  return out;
}

/** The data/jd/ record for a description a person copied out of their browser; null when it is empty. */
export function pastedRecord(url, raw) {
  const text = String(raw ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, TEXT_CAP);
  if (!text) return null;
  return { url, fetchedAt: new Date().toISOString(), status: text.length < 200 ? 'thin' : 'ok', title: '', method: 'pasted', text, chars: text.length };
}

/** One page → the record stored in data/jd/, and what the page's JSON-LD says about the posting (may be empty). */
export async function fetchPosting(ctx, url) {
  const rec = { url, fetchedAt: new Date().toISOString(), status: 'ok', title: '', method: null, text: '', chars: 0 };
  let posting = {};
  try {
    const html = await ctx.fetchText(url, { timeoutMs: 15_000, redirect: 'follow', headers: { accept: 'text/html,application/xhtml+xml' } });
    const { text, method, title, posting: stated } = extractJobText(html);
    rec.title = title; rec.method = method; posting = stated ?? {};
    if (looksLikeChallenge(text)) { rec.status = 'challenge'; rec.text = ''; }
    else { rec.text = text; rec.chars = text.length; if (text.length < 200) rec.status = 'thin'; }
  } catch (err) {
    rec.status = err.status ? `HTTP ${err.status}` : (err.name === 'AbortError' ? 'timeout' : `error: ${String(err.message).slice(0, 80)}`);
  }
  return { rec, posting };
}

/**
 * With the full text in hand, tag the row again (the feed's teaser may have said less than the page)
 * and write the tag into the JD record and into jobs.json / jobs.md. Never drops a row.
 */
function retag(row, rec) {
  const fit = loadFit(__dirname);
  if (!fit || !rec?.text) return;
  const r = fit(row, {}, rec.text);
  rec.eligibility = { tag: r.tag, why: r.why, signals: r.signals };
  const file = path.join(DATA_DIR, 'jobs.json');
  if (!existsSync(file) || !row.idx) return;
  try {
    const scan = JSON.parse(readFileSync(file, 'utf8'));
    const job = scan.jobs?.[row.idx - 1];
    if (!job || job.url !== row.url) return;
    // The page text decides more than a teaser did, but a verdict only moves, never hides the row.
    stamp(job, r);
    writeFileSync(file, JSON.stringify(scan, null, 2));
    writeFileSync(path.join(DATA_DIR, 'jobs.md'), renderMarkdown(scan));
  } catch { /* leave the stored tag as it was */ }
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const ids = opt('--ids')?.split(',').map((s) => Number(s.trim())).filter(Number.isInteger);
  const top = opt('--top') ? Number(opt('--top')) : 0;
  const since = opt('--since') ? Number(opt('--since')) : 0;
  const single = opt('--url');

  let rows;
  if (single) {
    rows = [{ idx: 0, title: '(ad hoc)', company: '', url: single }];
  } else {
    const file = path.join(DATA_DIR, 'jobs.json');
    if (!existsSync(file)) { console.error('no data/jobs.json — run `node scan.mjs` first'); process.exit(1); }
    const { jobs } = JSON.parse(readFileSync(file, 'utf8'));
    rows = selectRows(jobs, { ids, top, since, all: flag('--all') });
    if (!rows.length) { console.error('nothing selected. Use --ids, --top, --since, --url or --all.'); process.exit(1); }
  }

  mkdirSync(JD_DIR, { recursive: true });

  // ── pasted: one row, the text from stdin, no request ─────────────────────────
  if (flag('--stdin')) {
    if (rows.length !== 1) { console.error('--stdin takes exactly one posting: --ids <row> or --url <posting>.'); process.exit(2); }
    const r = rows[0];
    const rec = pastedRecord(r.url, readFileSync(0, 'utf8'));
    if (!rec) { console.error('--stdin given but nothing was piped in'); process.exit(2); }
    retag(r, rec);
    const key = urlKey(r.url);
    writeFileSync(path.join(JD_DIR, `${key}.json`), JSON.stringify({ key, idx: r.idx || undefined, company: r.company, ...rec, title: r.title }, null, 2));
    console.log(`  ✓  #${r.idx} ${r.title} · ${r.company}: ${rec.chars} chars pasted${rec.status === 'thin' ? ' (under 200: too short to analyse)' : ''}. Now: cd ../../profile && node gaps.mjs`);
    return;
  }

  const ctx = makeHttpCtx();
  const tally = { ok: 0, skipped: 0, failed: 0 };
  console.log(`fetching ${rows.length} posting(s) → data/jd/\n`);
  for (const r of rows) {
    const key = urlKey(r.url);
    const dst = path.join(JD_DIR, `${key}.json`);
    const label = `#${String(r.idx).padStart(3)} ${String(r.title).slice(0, 44).padEnd(44)} ${String(r.company).slice(0, 20).padEnd(20)}`;
    let prev = null;
    if (existsSync(dst)) { try { prev = JSON.parse(readFileSync(dst, 'utf8')); } catch { /* rewrite it */ } }
    if (prev?.status === 'ok' && prev.method === 'pasted') { tally.skipped++; console.log(`  =  ${label} pasted by hand (${prev.chars} chars); paste again to replace it`); continue; }
    if (prev?.status === 'ok' && !flag('--force')) { tally.skipped++; console.log(`  =  ${label} cached (${prev.chars} chars)`); continue; }
    const { rec } = await fetchPosting(ctx, r.url);
    if (rec.status === 'ok') retag(r, rec);
    // A description that was read once (or pasted in by hand) is not replaced by a failed refetch.
    if (rec.status !== 'ok' && prev?.status === 'ok') { tally.failed++; console.log(`  ✖  ${label} ${rec.status}; kept the stored description`); await new Promise((res) => setTimeout(res, PAUSE_MS)); continue; }
    writeFileSync(dst, JSON.stringify({ key, idx: r.idx || undefined, company: r.company, ...rec }, null, 2));
    if (rec.status === 'ok') { tally.ok++; console.log(`  ✓  ${label} ${String(rec.chars).padStart(6)} chars via ${rec.method}`); }
    else { tally.failed++; console.log(`  ✖  ${label} ${rec.status}`); }
    await new Promise((res) => setTimeout(res, PAUSE_MS));
  }
  console.log(`\n${tally.ok} fetched, ${tally.skipped} cached, ${tally.failed} failed. Now: cd ../../profile && node gaps.mjs`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
