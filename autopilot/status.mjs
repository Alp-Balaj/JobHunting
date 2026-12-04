#!/usr/bin/env node
// One-line summary of autopilot: node autopilot/status.mjs
import { existsSync } from 'node:fs';
import { loadConfig, readLog, todayStr, STOP } from './lib/common.mjs';

const cfg = loadConfig();
const ev = readLog().filter((e) => ['submitted', 'dry-run', 'needs-you', 'unconfirmed', 'skipped', 'error', 'gone'].includes(e.event));
const today = todayStr();
const n = (name, list = ev) => list.filter((e) => e.event === name).length;
const td = ev.filter((e) => todayStr(new Date(e.ts)) === today);
const last = readLog().filter((e) => e.event === 'cycle').at(-1);
console.log(`autopilot ${cfg.dry_run ? 'DRY-RUN' : 'LIVE'}${existsSync(STOP) ? ' STOPPED' : ''} · today: ${n('submitted', td)} submitted, ${n('dry-run', td)} dry-run, ${n('needs-you', td)} needs-you, ${n('skipped', td)} skipped, ${n('error', td)} errors · all time: ${n('submitted')} submitted, ${n('unconfirmed')} unconfirmed, ${n('needs-you')} needs-you · last cycle ${last ? last.ts.slice(0, 16).replace('T', ' ') : 'never'}`);
