// The two feeds brian-brennt reads from the pipeline: today.json (market backlog, from gaps.mjs) and
// targets.json (open applications + committed skills, from tailor/track). Each is written into the
// game's content dir when that folder is on this machine, and PUT to a running game when
// BRENNT_URL + BRENNT_PASSPHRASE are set (the game stores it on its volume and serves it from there).
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { repoPath } from './common.mjs';

export const FEEDS = ['today.json', 'targets.json'];
const tokens = new Map(); // base url -> token, per process

async function token(base, pass) {
  if (tokens.has(base)) return tokens.get(base);
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }) });
  if (!r.ok) throw new Error(`login ${r.status}`);
  const t = (await r.json()).token;
  if (!t) throw new Error('login returned no token');
  tokens.set(base, t);
  return t;
}

/** Publish one feed everywhere it is configured to go. Returns the destinations written. Throws only if none worked. */
export async function publishFeed(pipeline, name, data) {
  if (!FEEDS.includes(name)) throw new Error(`not a feed: ${name}`);
  const body = JSON.stringify(data, null, 2) + '\n';
  const done = []; const failed = [];

  const dir = path.join(repoPath(pipeline, 'intprep'), 'content');
  if (existsSync(dir)) { const f = path.join(dir, name); writeFileSync(f, body); done.push(f); }
  else failed.push(`no game content dir at ${dir}`);

  const base = (process.env.BRENNT_URL || '').replace(/\/+$/, '');
  const pass = process.env.BRENNT_PASSPHRASE || '';
  if (base && pass) {
    try {
      const t = await token(base, pass);
      const r = await fetch(`${base}/api/content/${name}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      done.push(`${base}/content/${name}`);
    } catch (e) { failed.push(`${base}: ${e.message}`); }
  } else if (base || pass) failed.push('BRENNT_URL and BRENNT_PASSPHRASE must both be set');

  if (!done.length) throw new Error(`could not publish ${name}: ${failed.join('; ')}`);
  for (const f of failed) console.error(`warning: ${name} not pushed to ${f}`);
  return done;
}
