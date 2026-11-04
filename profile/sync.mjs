#!/usr/bin/env node
/**
 * sync.mjs — move the pipeline's runtime state between this PC and the desk in the cloud.
 *
 *   node sync.mjs pull     # desk → here: scan data, gap reports, applications, skills.yml, application CVs
 *   node sync.mjs push     # here → desk, after promote.mjs / learn.mjs --register / edits on this side
 *
 * Needs DESK_URL and DESK_PASSPHRASE (../.env is read). The set of files is deploy/state-paths.txt;
 * cv/out is rebuilt locally, never copied. Pull overwrites and never deletes: check `git status` after.
 */
import { bundle, unbundle } from './lib/state.mjs';
import './lib/common.mjs';

const cmd = process.argv[2];
const base = (process.env.DESK_URL || '').replace(/\/+$/, '');
const pass = process.env.DESK_PASSPHRASE || '';
if (!['pull', 'push'].includes(cmd)) { console.error('usage: node sync.mjs pull|push'); process.exit(2); }
if (!base || !pass) { console.error('set DESK_URL and DESK_PASSPHRASE (see ../.env.example)'); process.exit(2); }

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }) });
if (!login.ok) { console.error(`login failed: HTTP ${login.status}`); process.exit(1); }
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
if (!cookie) { console.error('login returned no cookie'); process.exit(1); }

if (cmd === 'pull') {
  const r = await fetch(`${base}/api/sync`, { headers: { cookie } });
  if (!r.ok) { console.error(`pull failed: HTTP ${r.status}`); process.exit(1); }
  const b = await r.json();
  const written = unbundle(b);
  console.log(`pulled ${written.length} files from ${base} (desk state of ${b.generatedAt})`);
} else {
  const b = bundle();
  const r = await fetch(`${base}/api/sync`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`push failed: HTTP ${r.status} ${body.error || ''}`); process.exit(1); }
  console.log(`pushed ${Object.keys(b.files).length} files to ${base}`);
}
