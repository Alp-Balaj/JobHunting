#!/usr/bin/env node
// @ts-check
/**
 * probe.mjs — try one portals.yml entry the way scan.mjs would, without touching the scan.
 *
 * Same provider routing, same profile filters, same Apply verdict; nothing is merged, no ledger is
 * moved, jobs.json and jobs.md stay as they are. The outcome is printed and kept, per entry name,
 * in data/probe.json, which the desk's Sources tab shows beside the entry.
 *
 *   node probe.mjs "KODE Labs"           # an entry by name, enabled or not
 *   echo '{"name":"Acme","careers_url":"https://jobs.ashbyhq.com/acme"}' | node probe.mjs --stdin
 *                                         # an entry that is not in portals.yml yet
 *
 * It fetches what the scan would fetch for that entry (fetchDetails included), through the same
 * HTTP context and SSRF guard. No other network.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';
import { makeHttpCtx, sleep } from './providers/_http.mjs';
import { makeKeep } from './lib/filter.mjs';
import { makeEligibility, dropSet } from './lib/eligibility.mjs';
import { DROP_LABEL } from './lib/render.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'data', 'probe.json');
const SAMPLE = 12;

const argv = process.argv.slice(2);
const load = (f) => (existsSync(f) ? yaml.load(readFileSync(f, 'utf8')) ?? {} : {});
const die = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };

let entry;
if (argv.includes('--stdin')) {
  try { entry = JSON.parse(readFileSync(0, 'utf8')); } catch (e) { die(`stdin is not JSON: ${e.message}`); }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.name !== 'string') die('stdin must be one entry: { "name": ..., ... }');
} else {
  const name = argv.find((a) => !a.startsWith('--'));
  if (!name) die('usage: node probe.mjs "<entry name>"  |  --stdin');
  const portals = load(path.join(ROOT, 'config', 'portals.yml'));
  entry = [...(portals.job_boards ?? []), ...(portals.tracked_companies ?? [])].find((e) => e?.name === name);
  if (!entry) die(`no entry named "${name}" in config/portals.yml`);
}

const profile = load(path.join(ROOT, 'config', 'profile.yml'));
const keep = makeKeep(profile.filters ?? {});
const classify = makeEligibility(profile);
const DROP = dropSet(profile);

const providers = await loadProviders(path.join(ROOT, 'providers'));
const resolved = resolveProvider(entry, providers);
const t0 = Date.now();
/** @type {any} */
const result = { name: entry.name, at: new Date().toISOString(), entry, provider: null, status: 'ok', raw: 0, kept: 0, dropped: {}, keptRows: [], droppedRows: [], ms: 0 };

if (!resolved) { result.status = 'unrouted'; result.error = 'no provider claims this entry: name one with provider:, or check careers_url'; }
else if ('error' in resolved) { result.status = 'error'; result.error = resolved.error; }
else {
  result.provider = resolved.provider.id;
  console.log(`▸ ${entry.name} → ${resolved.provider.id}`);
  try {
    const ctx = { ...makeHttpCtx(), sleep: (ms) => sleep(ms, {}) };
    const jobs = (await resolved.provider.fetch(entry, ctx)) ?? [];
    for (const job of jobs) {
      if (!job?.title || !job?.url) continue;
      result.raw++;
      const row = { title: String(job.title).trim(), company: String(job.company || entry.name).trim(), location: String(job.location || '').trim(), url: job.url, description: job.description ? String(job.description) : '' };
      let why = keep(row, entry);
      let apply = null;
      if (!why && classify) {
        const v = classify(row, entry); apply = { verdict: v.verdict, why: v.why };
        if (DROP.has(v.verdict)) why = 'eligibility';
      }
      const out = { title: row.title, company: row.company, location: row.location, url: row.url, ...(apply ? { apply: apply.verdict, applyWhy: apply.why } : {}) };
      if (why) {
        result.dropped[why] = (result.dropped[why] ?? 0) + 1;
        if (result.droppedRows.length < SAMPLE * 2) result.droppedRows.push({ ...out, why });
      } else {
        result.kept++;
        if (result.keptRows.length < SAMPLE * 2) result.keptRows.push(out);
      }
    }
  } catch (err) {
    result.status = 'fail'; result.error = err instanceof Error ? err.message : String(err);
  }
}
result.ms = Date.now() - t0;

// ── report ───────────────────────────────────────────────────────────────────
if (result.status !== 'ok') console.log(`✖ ${result.status}: ${result.error}`);
else {
  const why = Object.entries(result.dropped).map(([k, n]) => `${DROP_LABEL[k] ?? k} ${n}`).join(', ');
  console.log(`✓ ${result.raw} fetched, ${result.kept} would be kept (${result.ms} ms)${why ? `; dropped: ${why}` : ''}`);
  for (const r of result.keptRows.slice(0, SAMPLE)) console.log(`   + ${r.title} · ${r.location || 'no location'}${r.apply ? ` · ${r.apply}` : ''}`);
  for (const r of result.droppedRows.slice(0, SAMPLE)) console.log(`   - ${r.title} · ${r.location || 'no location'} · ${DROP_LABEL[r.why] ?? r.why}`);
  if (!result.raw) console.log('   The provider answered with no postings: the board is empty, or the URL points at the wrong board.');
}

// The desk shows the last probe of each entry; a probe of an unsaved entry is kept under its name too.
let all = {};
try { all = JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* first probe */ }
all[entry.name] = result;
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(all, null, 2));
process.exit(result.status === 'ok' ? 0 : 1);
