#!/usr/bin/env node
// @ts-check
/**
 * scan.mjs — minimal zero-token job scanner.
 *
 * Loads config/portals.yml, routes each entry through the vendored provider
 * registry, fetches in bounded parallel, dedups, filters against your profile,
 * and writes data/jobs.md (human + agent readable) plus data/jobs.json.
 *
 * data/seen.json remembers when each posting was first and last seen, so the
 * output can say what is new today and `--since` works for boards that carry no
 * posting date. A posting that drops off its board drops out of the output the
 * same scan, marked gone only while an application for it is open
 * (`keep_applied` in portals.yml names the applications file) or, if
 * `retain_days` is set, for that many days.
 *
 * Postings with a posting date older than MAX_AGE_DAYS (default 60; `max_age_days` in portals.yml,
 * 0 = off; `--since N` replaces it) are dropped. Undated rows first seen over 30 days ago stay but
 * carry `staleUndated: true`. A feed that returns no rows at all is recorded as 'empty', with a warning.
 *
 * Boards whose list API ships the posting body get it stored straight into
 * data/jd/ (method "feed"), so fetch-jd.mjs only has to visit the rest.
 *
 * Postings added by hand (add-job.mjs → data/manual.json) are folded in after
 * the boards, unfiltered: see lib/manual.mjs.
 *
 * No LLM calls. No network beyond the boards you list. Run it as often as you like.
 *
 *   node scan.mjs                 # scan everything enabled
 *   node scan.mjs --only remoteok # scan one provider or entry name
 *   node scan.mjs --since 14      # only postings posted (or first seen) in last 14 days
 *   node scan.mjs --json          # write jobs.json only, no markdown
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

import { loadProviders, resolveProvider } from './providers/_registry.mjs';
import { makeHttpCtx, sleep } from './providers/_http.mjs';
import { makeKeep, dedupKey, titleKey, titleBase, locationsCompatible } from './lib/filter.mjs';
import { RANK } from './lib/eligibility.mjs';
import { makeFit, dropTags, verdictDropSet, stamp, TAG_RANK, scoreFit, stampScore } from './lib/fit.mjs';
import { loadLedger, saveLedger, applyLedger, DEFAULT_RETAIN_DAYS } from './lib/ledger.mjs';
import { loadManual, mergeManual, MANUAL_NAME } from './lib/manual.mjs';
import { renderMarkdown, DROP_LABEL as dropLabel } from './lib/render.mjs';
import { urlKey } from './fetch-jd.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROVIDERS_DIR = path.join(ROOT, 'providers');
const CONFIG = path.join(ROOT, 'config', 'portals.yml');
const OUT_DIR = path.join(ROOT, 'data');
const JD_DIR = path.join(OUT_DIR, 'jd');

/** Longest description kept per posting, in jobs.json and in the seeded data/jd/ record. */
const DESCRIPTION_CAP = 12_000;
/** A feed description shorter than this is a teaser, not a body: leave it to fetch-jd. */
const FEED_BODY_MIN = 300;

// ── CLI ──────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : (argv[i + 1] ?? true);
};
const ONLY = /** @type {string|null} */ (flag('only'));
const SINCE_DAYS = Number(flag('since') ?? 0) || 0;
/** Default posted-age cutoff when --since is absent; `max_age_days` in portals.yml overrides, 0 turns it off. */
const DEFAULT_MAX_AGE_DAYS = 60;
/** An undated row first seen longer ago than this is flagged `staleUndated`. */
const STALE_UNDATED_DAYS = 30;
const JSON_ONLY = argv.includes('--json');
const SHOW_BLOCKED = argv.includes('--show-blocked'); // keep blocked rows in the table (sorted last) instead of listing them under it
const CONCURRENCY = Number(flag('concurrency') ?? 5) || 5;

// --profile backend  →  config/profile.backend.yml  →  data/jobs.backend.md
// Omitted            →  config/profile.yml         →  data/jobs.md
// Namespacing the OUTPUT matters as much as the input: without it a second
// scan silently overwrites the first, and you lose the list you were working.
const PROFILE_NAME = typeof flag('profile') === 'string' ? String(flag('profile')) : null;
if (PROFILE_NAME && !/^[a-z0-9-]+$/i.test(PROFILE_NAME)) {
  console.error(`✖ --profile must be a plain name (a-z, 0-9, -), got "${PROFILE_NAME}"`);
  process.exit(1);
}
const SUFFIX = PROFILE_NAME ? `.${PROFILE_NAME}` : '';
const PROFILE = path.join(ROOT, 'config', `profile${SUFFIX}.yml`);
const LEDGER = path.join(OUT_DIR, `seen${SUFFIX}.json`);

// ── config ───────────────────────────────────────────────────────────────────
function loadYaml(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return yaml.load(readFileSync(file, 'utf8')) ?? fallback;
  } catch (err) {
    console.error(`✖ ${path.basename(file)}: ${err.message}`);
    process.exit(1);
  }
}

const portals = loadYaml(CONFIG, null);
if (!portals) {
  console.error(`✖ no config/portals.yml — copy config/portals.example.yml first.`);
  process.exit(1);
}
if (PROFILE_NAME && !existsSync(PROFILE)) {
  console.error(`✖ no config/profile${SUFFIX}.yml — available: ${
    readdirSync(path.join(ROOT, 'config'))
      .filter(f => /^profile\..+\.yml$/.test(f))
      .map(f => f.replace(/^profile\.|\.yml$/g, ''))
      .join(', ') || '(none)'
  }`);
  process.exit(1);
}
const profile = loadYaml(PROFILE, {});
const RETAIN_DAYS = Number.isFinite(Number(portals.retain_days)) ? Number(portals.retain_days) : DEFAULT_RETAIN_DAYS;

/**
 * URLs of the postings with an open application (profile/applications.yml, named by `keep_applied`
 * in portals.yml, relative to this folder). A row that left its board stays in the output while it
 * is on this list; every other vanished row is dropped the scan it vanishes.
 */
function openApplicationUrls() {
  if (!portals.keep_applied) return new Set();
  const file = path.resolve(ROOT, String(portals.keep_applied));
  const doc = loadYaml(file, null);
  const apps = Array.isArray(doc?.applications) ? doc.applications : [];
  const closed = new Set(['rejected', 'withdrawn']);
  return new Set(apps.filter((a) => a?.url && !closed.has(a.status)).map((a) => String(a.url).trim()));
}
const KEEP_URLS = openApplicationUrls();
const MAX_AGE_DAYS = Number.isFinite(Number(portals.max_age_days)) && portals.max_age_days !== null ? Number(portals.max_age_days) : DEFAULT_MAX_AGE_DAYS;

/**
 * A tracked company's entry is named after the employer, so its rows may merge by company and title
 * with the same opening on a board (Talenta lists it without a body, the employer's ATS with one).
 * A board's name is not an employer: a row that only has the board's name for a company never merges.
 */
const TRACKED = new Set(portals.tracked_companies ?? []);
const boardNameOf = (entry) => (TRACKED.has(entry) ? null : entry.name);

/** Entries from both sections; job_boards and tracked_companies route identically. */
const entries = [...(portals.job_boards ?? []), ...(portals.tracked_companies ?? [])]
  .filter((e) => e && e.enabled !== false)
  .filter((e) => !ONLY || e.name === ONLY || e.provider === ONLY);

if (!entries.length) {
  console.error('✖ no enabled entries matched.');
  process.exit(1);
}

// ── filters (all optional — absent config means "keep everything") ───────────
const keep = makeKeep(profile.filters ?? {});
// Can it be applied for from where the candidate lives? Decided once every board is in, so a row
// merged from two boards is judged on the fullest location and text it got (lib/eligibility.mjs).
const classify = makeFit(profile);
const DROP_TAGS = dropTags(profile);
// The default (restricted) applies when profile.yml sets no `eligibility.drop`.
const DROP = verdictDropSet(profile);

// ── scan ─────────────────────────────────────────────────────────────────────
async function pool(items, size, worker) {
  const out = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) out.push(await worker(items[cursor++]));
  });
  await Promise.all(runners);
  return out;
}

const providers = await loadProviders(PROVIDERS_DIR);
console.log(`▸ ${providers.size} providers loaded, ${entries.length} entries enabled\n`);

const ctx = { ...makeHttpCtx(), sleep: (ms) => sleep(ms, {}) };
/** dedupKey → normalized job */
const seen = new Map();
/** titleKey → dedupKey of the row that represents it */
const byTitle = new Map();
/** "company|title" → the titleKeys under it (they differ by location) */
const byBase = new Map();
/** The row that already stands for this opening: same company+title and a compatible location. */
function findTwin(tkey) {
  if (!tkey) return null;
  if (byTitle.has(tkey)) return seen.get(byTitle.get(tkey)) ?? null;
  for (const k of byBase.get(titleBase(tkey)) ?? []) {
    if (byTitle.has(k) && locationsCompatible(k, tkey)) return seen.get(byTitle.get(k)) ?? null;
  }
  return null;
}
const stats = [];
// Last scan's raw row count per entry, so a feed that went quiet can be called out.
const ledger = loadLedger(LEDGER);
ledger.feeds ??= {};

await pool(entries, CONCURRENCY, async (entry) => {
  const resolved = resolveProvider(entry, providers);
  if (!resolved) {
    stats.push({ name: entry.name, status: 'unrouted', count: 0 });
    console.log(`  ?  ${entry.name.padEnd(28)} no provider claimed it`);
    return;
  }
  if ('error' in resolved) {
    stats.push({ name: entry.name, status: 'error', count: 0, error: resolved.error });
    console.log(`  ✖  ${entry.name.padEnd(28)} ${resolved.error}`);
    return;
  }

  const { provider } = resolved;
  const t0 = Date.now();
  try {
    const jobs = (await provider.fetch(entry, ctx)) ?? [];
    let kept = 0;
    let merged = 0;
    const dropped = {};
    for (const job of jobs) {
      if (!job?.title || !job?.url) continue;
      const normalized = {
        title: String(job.title).trim(),
        company: String(job.company || entry.name).trim(),
        location: String(job.location || '').trim(),
        url: job.url,
        source: provider.id,
        // The portals.yml entry the row came from: several entries share a provider (every Ashby
        // company is "ashby"), and the desk's Sources tab counts and lists postings per entry.
        via: entry.name,
        postedAt: job.postedAt ?? null,
        salary: job.salary ?? null,
        description: job.description ? String(job.description).slice(0, DESCRIPTION_CAP) : '',
      };
      const why = keep(normalized, entry);
      if (why) { dropped[why] = (dropped[why] ?? 0) + 1; continue; }

      const key = dedupKey(normalized, provider);
      const tkey = titleKey(normalized, boardNameOf(entry));
      const twin = seen.get(key) ?? findTwin(tkey);
      if (twin) {
        // Same opening, another URL or another board: keep one row, remember the rest.
        if (twin.url !== normalized.url) {
          twin.alsoAt ??= [];
          if (!twin.alsoAt.some((a) => a.url === normalized.url)) twin.alsoAt.push({ url: normalized.url, source: provider.id });
        }
        if (!twin.description && normalized.description) twin.description = normalized.description;
        // The row with the body is the employer's own listing: its location is the stated one, where a
        // board row rebuilt from a link (Talenta) only has the board's countries.
        if (normalized.description && normalized.location && twin.description === normalized.description && normalized.location.length > twin.location.length) twin.location = normalized.location;
        if (!twin.postedAt && normalized.postedAt) twin.postedAt = normalized.postedAt;
        merged++;
        continue;
      }
      normalized.entry = entry.name;
      seen.set(key, normalized);
      if (tkey) {
        byTitle.set(tkey, key);
        const base = titleBase(tkey);
        if (!byBase.has(base)) byBase.set(base, new Set());
        byBase.get(base).add(tkey);
      }
      kept++;
    }
    const prevRaw = ledger.feeds[entry.name];
    if (!ONLY) ledger.feeds[entry.name] = jobs.length;
    const empty = jobs.length === 0;
    stats.push({ name: entry.name, status: empty ? 'empty' : 'ok', count: kept, raw: jobs.length, merged, dropped, ms: Date.now() - t0, ...(empty && prevRaw > 0 ? { previousRaw: prevRaw } : {}) });
    if (empty) {
      console.log(`  ⚠  ${entry.name.padEnd(28)} EMPTY FEED — 0 raw rows${prevRaw > 0 ? ` (last scan: ${prevRaw}); the API shape may have changed` : ' (never returned rows)'}  (${provider.id}, ${Date.now() - t0}ms)`);
      return;
    }
    const why = Object.entries(dropped).map(([k, n]) => `${dropLabel[k] ?? k} ${n}`).join(', ');
    console.log(`  ✓  ${entry.name.padEnd(28)} ${String(kept).padStart(4)} kept / ${jobs.length} raw  (${provider.id}, ${Date.now() - t0}ms)${why ? `  dropped: ${why}` : ''}${merged ? `  merged ${merged}` : ''}`);
  } catch (err) {
    stats.push({ name: entry.name, status: 'fail', count: 0, error: err.message });
    console.log(`  ✖  ${entry.name.padEnd(28)} ${err.message.slice(0, 70)}`);
  }
});

// ── eligibility ──────────────────────────────────────────────────────────────
// A row confined to places the candidate cannot work from leaves the table and is listed under it
// with the reason, so a wrong call is visible instead of silent. A row with an open application
// stays whatever it says.
/** @type {any[]} */
const excluded = [];
if (classify) {
  const byName = new Map(entries.map((e) => [e.name, e]));
  for (const [key, job] of [...seen]) {
    const entry = byName.get(job.entry) ?? {};
    delete job.entry;
    const r = classify(job, entry);
    stamp(job, r); const flags = r.signals.filter((x) => x === 'contractor' || x === 'sponsorship'); if (flags.length) job.applyFlags = flags;
    const out = DROP_TAGS.has(r.tag) || DROP.has(r.verdict);
    if (!out || (SHOW_BLOCKED && r.tag === 'blocked') || KEEP_URLS.has(String(job.url).trim())) continue;
    seen.delete(key);
    const tkey = titleKey(job, boardNameOf(entry));
    if (tkey && byTitle.get(tkey) === key) byTitle.delete(tkey);
    excluded.push({ title: job.title, company: job.company, location: job.location, url: job.url, source: job.source, via: job.via, apply: r.verdict, applyWhy: r.why, eligibility: r.tag, eligibilityWhy: r.why, eligibilitySignals: r.signals });
    const stat = stats.find((s) => s.name === entry.name);
    if (stat) { stat.count--; stat.dropped.eligibility = (stat.dropped.eligibility ?? 0) + 1; }
  }
} else {
  for (const job of seen.values()) delete job.entry;
}

// ── postings added by hand ───────────────────────────────────────────────────
const manual = loadManual(path.join(OUT_DIR, 'manual.json'));
/** dedupKeys of board rows a hand-added posting absorbed */
let absorbed = [];
if (manual.length) {
  const { kept, merged, absorbed: gaveWay } = mergeManual(seen, byTitle, manual);
  absorbed = gaveWay;
  stats.push({ name: MANUAL_NAME, status: 'ok', count: kept, raw: manual.length, merged, dropped: {} });
  console.log(`  ✓  ${MANUAL_NAME.padEnd(28)} ${String(kept).padStart(4)} kept / ${manual.length} raw  (data/manual.json)${merged ? `  merged ${merged}` : ''}`);
}

// Hand-added rows are never dropped, but they get a tag like any other.
if (classify) for (const job of seen.values()) if (!job.eligibility) stamp(job, classify(job, {}));
for (const job of seen.values()) stampScore(job, scoreFit(job));

// ── ledger: first seen, carried rows, --since ────────────────────────────────
const now = Date.now();
for (const key of absorbed) delete ledger.entries[key]; // or the board's row would be carried as "gone" beside the hand-added one
const applied = applyLedger(ledger, seen, { now, retainDays: ONLY ? 0 : RETAIN_DAYS, keep: ONLY ? () => false : (j) => KEEP_URLS.has(String(j.url).trim()) });
mkdirSync(OUT_DIR, { recursive: true });
if (!ONLY) saveLedger(LEDGER, ledger); // a partial scan must not mark everything else as gone

const freshness = (j) => j.postedAt ?? j.firstSeen ?? 0;
const cutoff = SINCE_DAYS ? now - SINCE_DAYS * 86_400_000 : 0;
// Default age limit: judged on the posting date only (an undated row has no age to judge), and a
// row with an open application is never aged out. --since N counts first-seen too and replaces it.
const ageCutoff = !SINCE_DAYS && MAX_AGE_DAYS > 0 ? now - MAX_AGE_DAYS * 86_400_000 : 0;
let tooOld = 0;
let staleUndated = 0;
const jobs = applied.jobs
  .filter((j) => !cutoff || freshness(j) >= cutoff)
  .filter((j) => {
    if (!ageCutoff || !j.postedAt || j.postedAt >= ageCutoff || KEEP_URLS.has(String(j.url).trim())) return true;
    tooOld++;
    return false;
  })
  .map((j) => {
    if (!j.postedAt && j.firstSeen && now - j.firstSeen > STALE_UNDATED_DAYS * 86_400_000) { j.staleUndated = true; staleUndated++; }
    return j;
  })
  // What can be applied for today first (home, open), then the unclear, then the ones that need a move.
  .sort((a, b) => (TAG_RANK[a.eligibility] ?? 2) - (TAG_RANK[b.eligibility] ?? 2) || (RANK[a.apply] ?? 2) - (RANK[b.apply] ?? 2) || (b.stackScore ?? 0) - (a.stackScore ?? 0) || freshness(b) - freshness(a) || a.company.localeCompare(b.company));
const newToday = jobs.filter((j) => j.seenToday && j.firstSeen === now).length;
const carried = jobs.filter((j) => !j.seenToday).length;

// ── seed data/jd/ from feed descriptions ─────────────────────────────────────
let seeded = 0;
mkdirSync(JD_DIR, { recursive: true });
for (const j of jobs) {
  if (!j.description || j.description.length < FEED_BODY_MIN) continue;
  const key = urlKey(j.url);
  const dst = path.join(JD_DIR, `${key}.json`);
  if (existsSync(dst)) {
    try { if (JSON.parse(readFileSync(dst, 'utf8')).status === 'ok') continue; } catch { /* rewrite it */ }
  }
  const text = `${[j.title, j.company, j.location].filter(Boolean).join(' · ')}\n\n${j.description}`;
  writeFileSync(dst, JSON.stringify({
    key, company: j.company, url: j.url, fetchedAt: new Date(now).toISOString(),
    status: 'ok', title: j.title, method: 'feed', text, chars: text.length,
    ...(j.eligibility ? { eligibility: { tag: j.eligibility, why: j.eligibilityWhy, signals: j.eligibilitySignals } } : {}),
  }, null, 2));
  seeded++;
}

// Stamp the tag into every stored description too (per-JD metadata), including ones already fetched.
for (const j of jobs) {
  if (!j.eligibility) continue;
  const f = path.join(JD_DIR, `${urlKey(j.url)}.json`);
  if (!existsSync(f)) continue;
  try {
    const rec = JSON.parse(readFileSync(f, 'utf8'));
    rec.eligibility = { tag: j.eligibility, why: j.eligibilityWhy, signals: j.eligibilitySignals };
    writeFileSync(f, JSON.stringify(rec, null, 2));
  } catch { /* unreadable record: leave it */ }
}

// ── output ───────────────────────────────────────────────────────────────────
const rawTotal = stats.reduce((n, s) => n + (s.raw ?? 0), 0);
const droppedTotal = stats.reduce((n, s) => n + Object.values(s.dropped ?? {}).reduce((a, b) => a + b, 0), 0);
const mergedTotal = stats.reduce((n, s) => n + (s.merged ?? 0), 0);
const summary = {
  scannedAt: new Date(now).toISOString(), raw: rawTotal, dropped: droppedTotal, merged: mergedTotal,
  kept: seen.size, newToday, carried, retainDays: RETAIN_DAYS, maxAgeDays: SINCE_DAYS ? 0 : MAX_AGE_DAYS, tooOld, staleUndated, seededDescriptions: seeded,
  sources: entries.length + (manual.length ? 1 : 0),
};

summary.excluded = excluded.length;
summary.eligibility = Object.fromEntries(Object.keys(TAG_RANK).map((t) => [t, jobs.filter((j) => j.eligibility === t).length]));
summary.home = classify ? (profile?.eligibility?.home ?? String(profile?.candidate?.location ?? '').split(',').pop().trim()) : null;
const scan = { scannedAt: summary.scannedAt, summary, stats, jobs, excluded };
writeFileSync(path.join(OUT_DIR, `jobs${SUFFIX}.json`), JSON.stringify(scan, null, 2));
if (!JSON_ONLY) writeFileSync(path.join(OUT_DIR, `jobs${SUFFIX}.md`), renderMarkdown(scan));

const failed = stats.filter((s) => s.status !== 'ok').length;
const emptyFeeds = stats.filter((s) => s.status === 'empty');
if (emptyFeeds.length) console.log(`
⚠ ${emptyFeeds.length} feed(s) returned nothing: ${emptyFeeds.map((s) => s.name + (s.previousRaw ? ` (was ${s.previousRaw})` : '')).join(', ')}`);
if (tooOld || staleUndated) console.log(`▸ ${tooOld ? `${tooOld} posted over ${MAX_AGE_DAYS} days ago left out` : ''}${tooOld && staleUndated ? '; ' : ''}${staleUndated ? `${staleUndated} undated first seen over ${STALE_UNDATED_DAYS} days ago flagged staleUndated` : ''}`);
console.log(`\n▸ ${jobs.length} unique postings (${newToday} new, ${carried} carried${excluded.length ? `, ${excluded.length} left out as not open from ${summary.home}` : ''}) → data/jobs.md${seeded ? `, ${seeded} descriptions from feeds → data/jd/` : ''}${failed ? `  (${failed} source(s) had trouble)` : ''}`);
