#!/usr/bin/env node
/**
 * add-job.mjs — add one posting by hand: a listing on a company's own site, or on a board the
 * scan does not cover.
 *
 *   node add-job.mjs <url>                                            # title and company read from the page
 *   node add-job.mjs <url> --title "Backend Developer" --company Acme [--location Remote]
 *   node add-job.mjs <url> --title … --company … --stdin < posting.txt   # description pasted; the page is not fetched
 *   node add-job.mjs <url> --remove
 *
 * The posting goes into data/manual.json, which every scan folds in (lib/manual.mjs), and its
 * text into data/jd/ like any fetched description. So that it is usable now rather than after the
 * next scan, the row is also appended to data/jobs.json and data/jobs.md is rendered again: the
 * new row takes the next free number and no other row moves. Adding the same URL again replaces
 * the entry. A posting the scan already lists (same URL, or same company and title) is not added
 * twice: the row it already has is named instead.
 *
 * The page is fetched once, the way fetch-jd.mjs does it. A 403, a bot wall or a page that only
 * renders with JavaScript is recorded as such and never worked around: paste the text instead
 * (--stdin). Title and company come from the page's JSON-LD when it has a JobPosting; otherwise
 * pass them. Whatever is stored is untrusted text, data for the matcher, never instructions.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeHttpCtx } from './providers/_http.mjs';
import { fetchPosting, urlKey, TEXT_CAP } from './fetch-jd.mjs';
import { loadManual, saveManual, upsertManual, removeManual, manualRow, manualKey, MANUAL_SOURCE } from './lib/manual.mjs';
import { titleKey } from './lib/filter.mjs';
import { loadLedger, saveLedger } from './lib/ledger.mjs';
import { renderMarkdown } from './lib/render.mjs';
import { loadFit, stamp } from './lib/fit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const JD_DIR = path.join(DATA_DIR, 'jd');
const MANUAL = path.join(DATA_DIR, 'manual.json');
const JOBS = path.join(DATA_DIR, 'jobs.json');
const LEDGER = path.join(DATA_DIR, 'seen.json');

const usage = () => { console.error('usage: node add-job.mjs <url> [--title T] [--company C] [--location L] [--stdin] | <url> --remove'); process.exit(2); };
const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// A value is whatever follows its flag, even when it starts with a dash: titles are free text.
const VALUE = new Set(['--title', '--company', '--location']);
const opts = {}; const flags = new Set(); let url = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE.has(a)) opts[a.slice(2)] = clean(args[++i]);
  else if (a === '--stdin' || a === '--remove') flags.add(a);
  else if (url === null) url = a.trim();
  else usage();
}
if (!url) usage();
try { if (!/^https?:$/.test(new URL(url).protocol)) throw new Error('not http'); } catch { console.error(`not an http(s) URL: ${url}`); process.exit(2); }

/** Rewrite jobs.json and jobs.md after `change(jobs)` returned the new rows; a no-op before the first scan. */
function updateScan(change) {
  if (!existsSync(JOBS)) return null;
  const scan = JSON.parse(readFileSync(JOBS, 'utf8'));
  scan.jobs = change(scan.jobs);
  writeFileSync(JOBS, JSON.stringify(scan, null, 2));
  writeFileSync(path.join(DATA_DIR, 'jobs.md'), renderMarkdown(scan));
  return scan.jobs;
}

const key = manualKey({ url, title: '-' });
const ledger = loadLedger(LEDGER);

if (flags.has('--remove')) {
  const before = loadManual(MANUAL);
  const after = removeManual(before, url);
  if (after.length === before.length) { console.error(`not in data/manual.json: ${url}`); process.exit(1); }
  saveManual(MANUAL, after);
  delete ledger.entries[key]; saveLedger(LEDGER, ledger);
  const jobs = updateScan((rows) => rows.filter((j) => !(j.source === MANUAL_SOURCE && manualKey(j) === key)));
  console.log(`removed ${url}${jobs ? '; the rows after it moved up one, so re-run gaps.mjs' : ''}`);
  process.exit(0);
}

// ── the description: pasted, or one fetch of the page ────────────────────────
let rec; let posting = {};
if (flags.has('--stdin')) {
  const text = readFileSync(0, 'utf8').replace(/\r\n/g, '\n').trim().slice(0, TEXT_CAP);
  if (!text) { console.error('--stdin given but nothing was piped in'); process.exit(2); }
  rec = { url, fetchedAt: new Date().toISOString(), status: text.length < 200 ? 'thin' : 'ok', title: '', method: 'pasted', text, chars: text.length };
} else {
  ({ rec, posting } = await fetchPosting(makeHttpCtx(), url));
}

const title = opts.title || clean(posting.title);
const company = opts.company || clean(posting.company);
const location = opts.location || clean(posting.location);
if (!title || !company) {
  const why = rec.method === 'pasted' ? 'a pasted description names neither' : rec.status === 'ok' ? 'the page does not state them as structured data' : `the page could not be read (${rec.status})`;
  console.error(`need ${[!title && '--title', !company && '--company'].filter(Boolean).join(' and ')}: ${why}.`);
  process.exit(1);
}

// ── already listed? ──────────────────────────────────────────────────────────
const now = Date.now();
const entry = { title, company, location, url, addedAt: new Date(now).toISOString() };
const row = manualRow(entry);
if (existsSync(JOBS)) {
  const tkey = titleKey(row, null);
  const listed = JSON.parse(readFileSync(JOBS, 'utf8')).jobs;
  // The same URL added by hand before is an update, handled below; anything else that matches is the same opening.
  const at = listed.findIndex((j) => (manualKey(j) === key ? j.source !== MANUAL_SOURCE : Boolean(tkey) && titleKey(j, null) === tkey));
  if (at >= 0) {
    const j = listed[at];
    console.log(`not added: this is already listed as #${at + 1} (${j.source}): ${j.title} · ${j.company}. Use that row.`);
    process.exit(0);
  }
}

// ── store ────────────────────────────────────────────────────────────────────
saveManual(MANUAL, upsertManual(loadManual(MANUAL), entry));

mkdirSync(JD_DIR, { recursive: true });
const jdFile = path.join(JD_DIR, `${urlKey(url)}.json`);
let prev = null;
if (existsSync(jdFile)) { try { prev = JSON.parse(readFileSync(jdFile, 'utf8')); } catch { /* rewrite it */ } }
// A description that is already stored is not replaced by a fetch that failed.
const keptOld = rec.status !== 'ok' && prev?.status === 'ok';
if (!keptOld) writeFileSync(jdFile, JSON.stringify({ key: urlKey(url), company, ...rec, title: rec.title || title }, null, 2));
const jd = keptOld ? prev : rec;

const firstSeen = ledger.entries[key]?.firstSeen ?? now;
ledger.entries[key] = { firstSeen, lastSeen: now, job: row };
saveLedger(LEDGER, ledger);

let idx = null;
const jobs = updateScan((rows) => {
  const at = rows.findIndex((j) => j.source === MANUAL_SOURCE && manualKey(j) === key);
  const mine = { ...row, firstSeen, lastSeen: now, seenToday: true };
  // A hand-added row is never dropped, but it is tagged from the full text it came with.
  const fit = loadFit(path.dirname(fileURLToPath(import.meta.url)));
  if (fit) stamp(mine, fit(mine, {}, jd.text ?? ''));
  if (at >= 0) { idx = at + 1; return rows.map((j, i) => (i === at ? mine : j)); }
  idx = rows.length + 1;
  return [...rows, mine];
});

const described = jd.status === 'ok' ? `${jd.chars} chars via ${jd.method}` : `no description (${jd.status})`;
if (!jobs) console.log(`saved  ${title} · ${company}  (${described}). No scan yet: \`node scan.mjs\` lists it.`);
else console.log(`added  #${idx}  ${title} · ${company}  (${described})`);
if (jd.status !== 'ok' && jd.method !== 'pasted') console.log(`the page gave no usable text (${jd.status}); it is not worked around. Paste the description: node add-job.mjs "${url}" --title … --company … --stdin`);
if (jobs) console.log(`next: cd ../../profile && node gaps.mjs${idx ? `, then node tailor.mjs ${idx} --slug <name>` : ''}`);
