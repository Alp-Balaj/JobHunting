#!/usr/bin/env node
// @ts-check
/**
 * route.mjs — which provider each portals.yml entry goes to, as JSON. No network.
 *
 *   node route.mjs            # { providers: [...], routes: { "<entry name>": { provider } | { error } } }
 *   echo '[{"name":"X","careers_url":"https://jobs.lever.co/x"}]' | node route.mjs --stdin
 *                             # the same for entries given on stdin instead of portals.yml
 *
 * The desk runs this in a child process: loading the providers memoizes dns.lookup process-wide
 * (providers/_dns-cache.mjs), which the desk itself should not inherit.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const providers = await loadProviders(path.join(ROOT, 'providers'));

let entries;
if (process.argv.includes('--stdin')) entries = JSON.parse(readFileSync(0, 'utf8'));
else {
  const f = path.join(ROOT, 'config', 'portals.yml');
  const p = existsSync(f) ? yaml.load(readFileSync(f, 'utf8')) ?? {} : {};
  entries = [...(p.job_boards ?? []), ...(p.tracked_companies ?? [])];
}

/** @type {Record<string, any>} */
const routes = {};
for (const e of Array.isArray(entries) ? entries : []) {
  if (!e || typeof e !== 'object' || typeof e.name !== 'string') continue;
  const r = resolveProvider(e, providers);
  routes[e.name] = !r ? { error: 'no provider claims it' } : 'error' in r ? { error: r.error } : { provider: r.provider.id, auto: !e.provider };
}
const list = [...providers.values()].map((p) => ({ id: p.id, detects: typeof p.detect === 'function' }));
process.stdout.write(JSON.stringify({ providers: list, routes }));
