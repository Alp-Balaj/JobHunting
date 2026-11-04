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
 * output can say what is new today, `--since` works for boards that carry no
 * posting date, and a posting that drops out of a board's window is carried
 * for `retain_days` (portals.yml, default 7) instead of vanishing overnight.
 *
 * Boards whose list API ships the posting body get it stored straight into
 * data/jd/ (method "feed"), so fetch-jd.mjs only has to visit the rest.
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
import { makeKeep, dedupKey, titleKey } from './lib/filter.mjs';
import { loadLedger, saveLedger, applyLedger, DEFAULT_RETAIN_DAYS } from './lib/ledger.mjs';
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
const JSON_ONLY = argv.includes('--json');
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
const stats = [];
const dropLabel = { title: 'title', title_exclude: 'seniority/role', exclude: 'phrase', location: 'location' };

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
        postedAt: job.postedAt ?? null,
        salary: job.salary ?? null,
        description: job.description ? String(job.description).slice(0, DESCRIPTION_CAP) : '',
      };
      const why = keep(normalized, entry);
      if (why) { dropped[why] = (dropped[why] ?? 0) + 1; continue; }

      const key = dedupKey(normalized, provider);
      const tkey = titleKey(normalized, entry.name);
      const twin = seen.get(key) ?? (tkey && byTitle.has(tkey) ? seen.get(byTitle.get(tkey)) : null);
      if (twin) {
        // Same opening, another URL or another board: keep one row, remember the rest.
        if (twin.url !== normalized.url) {
          twin.alsoAt ??= [];
          if (!twin.alsoAt.some((a) => a.url === normalized.url)) twin.alsoAt.push({ url: normalized.url, source: provider.id });
        }
        if (!twin.description && normalized.description) twin.description = normalized.description;
        if (!twin.postedAt && normalized.postedAt) twin.postedAt = normalized.postedAt;
        merged++;
        continue;
      }
      seen.set(key, normalized);
      if (tkey) byTitle.set(tkey, key);
      kept++;
    }
    stats.push({ name: entry.name, status: 'ok', count: kept, raw: jobs.length, merged, dropped, ms: Date.now() - t0 });
    const why = Object.entries(dropped).map(([k, n]) => `${dropLabel[k] ?? k} ${n}`).join(', ');
    console.log(`  ✓  ${entry.name.padEnd(28)} ${String(kept).padStart(4)} kept / ${jobs.length} raw  (${provider.id}, ${Date.now() - t0}ms)${why ? `  dropped: ${why}` : ''}${merged ? `  merged ${merged}` : ''}`);
  } catch (err) {
    stats.push({ name: entry.name, status: 'fail', count: 0, error: err.message });
    console.log(`  ✖  ${entry.name.padEnd(28)} ${err.message.slice(0, 70)}`);
  }
});

// ── ledger: first seen, carried rows, --since ────────────────────────────────
const now = Date.now();
const ledger = loadLedger(LEDGER);
const applied = applyLedger(ledger, seen, { now, retainDays: ONLY ? 0 : RETAIN_DAYS });
mkdirSync(OUT_DIR, { recursive: true });
if (!ONLY) saveLedger(LEDGER, ledger); // a partial scan must not mark everything else as gone

const freshness = (j) => j.postedAt ?? j.firstSeen ?? 0;
const cutoff = SINCE_DAYS ? now - SINCE_DAYS * 86_400_000 : 0;
const jobs = applied.jobs
  .filter((j) => !cutoff || freshness(j) >= cutoff)
  .sort((a, b) => freshness(b) - freshness(a) || a.company.localeCompare(b.company));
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
  }, null, 2));
  seeded++;
}

// ── output ───────────────────────────────────────────────────────────────────
const rawTotal = stats.reduce((n, s) => n + (s.raw ?? 0), 0);
const droppedTotal = stats.reduce((n, s) => n + Object.values(s.dropped ?? {}).reduce((a, b) => a + b, 0), 0);
const mergedTotal = stats.reduce((n, s) => n + (s.merged ?? 0), 0);
const summary = {
  scannedAt: new Date(now).toISOString(), raw: rawTotal, dropped: droppedTotal, merged: mergedTotal,
  kept: seen.size, newToday, carried, retainDays: RETAIN_DAYS, seededDescriptions: seeded,
};

writeFileSync(path.join(OUT_DIR, `jobs${SUFFIX}.json`), JSON.stringify({ scannedAt: summary.scannedAt, summary, stats, jobs }, null, 2));

if (!JSON_ONLY) {
  const date = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '—');
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim() || '—';
  const money = (s) =>
    !s ? '—' : `${s.min ? Math.round(s.min / 1000) + 'k' : ''}${s.max ? '–' + Math.round(s.max / 1000) + 'k' : ''} ${s.currency ?? ''}`.trim();
  const seenCell = (j) => (!j.seenToday ? `gone since ${date(j.lastSeen)}` : j.firstSeen === now ? '**new**' : date(j.firstSeen));
  const drops = (s) => Object.entries(s.dropped ?? {}).map(([k, n]) => `${dropLabel[k] ?? k} ${n}`).join(' · ');

  const md = [
    `# Job scan — ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')}`,
    ``,
    `${jobs.length} unique postings from ${stats.filter((s) => s.status === 'ok').length}/${entries.length} sources: ${newToday} new today, ${carried} carried from earlier scans (no longer listed, kept ${RETAIN_DAYS} days). ${rawTotal} rows fetched, ${droppedTotal} dropped by the profile filters, ${mergedTotal} duplicates merged, ${seeded} descriptions taken from the feeds.`,
    ``,
    `| # | Role | Company | Location | Posted | Seen | Comp | Source |`,
    `|---|------|---------|----------|--------|------|------|--------|`,
    ...jobs.map((j, i) =>
      `| ${i + 1} | [${cell(j.title)}](${j.url}) | ${cell(j.company)} | ${cell(j.location)} | ${date(j.postedAt)} | ${seenCell(j)} | ${money(j.salary)} | ${j.source}${j.alsoAt?.length ? ` +${j.alsoAt.length}` : ''} |`,
    ),
    ``,
    `## Source health`,
    ``,
    `| Source | Status | Kept | Raw | Dropped | Merged | Note |`,
    `|--------|--------|------|-----|---------|--------|------|`,
    ...stats.map((s) => `| ${cell(s.name)} | ${s.status} | ${s.count} | ${s.raw ?? '—'} | ${drops(s) || '—'} | ${s.merged || '—'} | ${cell(s.error ?? '')} |`),
    ``,
  ].join('\n');
  writeFileSync(path.join(OUT_DIR, `jobs${SUFFIX}.md`), md);
}

const failed = stats.filter((s) => s.status !== 'ok').length;
console.log(`\n▸ ${jobs.length} unique postings (${newToday} new, ${carried} carried) → data/jobs.md${seeded ? `, ${seeded} descriptions from feeds → data/jd/` : ''}${failed ? `  (${failed} source(s) had trouble)` : ''}`);
