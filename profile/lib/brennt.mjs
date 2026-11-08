// The two feeds brian-brennt reads from the pipeline: today.json (market backlog, from gaps.mjs) and
// targets.json (open applications + committed skills, from tailor/track). Each is written into the
// game's content dir when that folder is on this machine, and PUT to a running game when
// BRENNT_URL + BRENNT_PASSPHRASE are set (the game stores it on its volume and serves it from there).
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { repoPath } from './common.mjs';

export const FEEDS = ['today.json', 'targets.json'];
const tokens = new Map(); // "<base url> <passphrase>" -> token, per process

// The game's login is POST /api/login with its APP_PASSPHRASE; the token it returns is an HMAC of that passphrase,
// so it stays valid until the passphrase changes. The pipeline holds it as BRENNT_PASSPHRASE (desk service, PC .env).
async function token(base, pass) {
  if (tokens.has(`${base} ${pass}`)) return tokens.get(`${base} ${pass}`);
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`login ${r.status}`);
  const t = (await r.json()).token;
  if (!t) throw new Error('login returned no token');
  tokens.set(`${base} ${pass}`, t);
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

// ───────────── hearings: what the game says was learned ─────────────
// A hearing is a tier's boss fight in brian-brennt. promote.mjs moves a skill with a tier to `have` only once
// that hearing is beaten. Two sources give the same shape, { tiers: [{ id, name, beaten, beatenAt, stable? }] }:
// a file from the game's Settings → Export progress, or the running game's GET /api/hearings (its synced progress).

/** The running game's hearings. Needs BRENNT_URL + BRENNT_PASSPHRASE; throws with a reason the desk can show. */
export async function fetchHearings({ base = process.env.BRENNT_URL, pass = process.env.BRENNT_PASSPHRASE } = {}) {
  base = String(base || '').replace(/\/+$/, '');
  if (!base || !pass) throw new Error('BRENNT_URL and BRENNT_PASSPHRASE are not both set, so the game cannot be asked');
  const get = async () => fetch(`${base}/api/hearings`, { headers: { authorization: `Bearer ${await token(base, pass)}` }, signal: AbortSignal.timeout(10000) });
  let r = await get();
  if (r.status === 401) { tokens.delete(`${base} ${pass}`); r = await get(); }   // the game's passphrase changed since this process logged in
  if (r.status === 404) throw new Error(`${base} does not serve /api/hearings (an older game, or sync is off there)`);
  if (!r.ok) throw new Error(`${base}/api/hearings: HTTP ${r.status}`);
  const body = await r.json();
  if (!Array.isArray(body?.tiers)) throw new Error(`${base}/api/hearings: no tiers in the answer`);
  return body;
}

/**
 * Is this tier's hearing beaten, according to a progress document? Returns { ok, message }.
 * The one rule promote.mjs applies, whichever source the progress came from.
 */
export function hearingVerdict(progress, tierId) {
  const tier = (progress?.tiers || []).find((t) => t.id === tierId);
  if (!tier) return { ok: false, message: `refusing: the progress has no tier ${tierId}, so there is no beaten hearing to show` };
  if (!tier.beaten) {
    const st = typeof tier.stable?.f === 'number' ? ` (${Math.round(tier.stable.f * 100)}% stable)` : '';
    return { ok: false, message: `refusing: the ${tier.name || tierId} hearing is not beaten yet${st}. Beat it in brian-brennt, then retry.` };
  }
  return { ok: true, message: `hearing ${tierId} beaten on ${tier.beatenAt ? String(tier.beatenAt).slice(0, 10) : '?'} — ok` };
}
