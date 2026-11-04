#!/usr/bin/env node
/**
 * track.mjs — update an application's status / interview date and refresh brian-brennt's targets.
 *
 *   node track.mjs                                  # list applications
 *   node track.mjs rockstar --status sent
 *   node track.mjs rockstar --status interview --interview 2026-11-20
 *   node track.mjs rockstar --status rejected       # drops it from the game's targets
 *
 * brian-brennt sprints toward the nearest interview date it finds in targets.json.
 */
import { loadPipeline } from './lib/common.mjs';
import { loadApplications, saveApplications, pushTargets, STATUSES } from './lib/applications.mjs';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const apps = loadApplications();

if (!slug) {
  if (!apps.length) { console.log('no applications yet. tailor.mjs creates them.'); process.exit(0); }
  for (const a of apps) console.log(`${a.slug.padEnd(28)} ${String(a.status).padEnd(10)} ${a.interview ?? '          '}  ${a.company} — ${a.title}${a.committed?.length ? `  [learning: ${a.committed.join(', ')}]` : ''}`);
  process.exit(0);
}

const app = apps.find((a) => a.slug === slug || a.slug.includes(slug));
if (!app) { console.error(`no application matching "${slug}". node track.mjs lists them.`); process.exit(1); }
const status = opt('--status');
if (status) { if (!STATUSES.includes(status)) { console.error(`status must be one of ${STATUSES.join('|')}`); process.exit(1); } app.status = status; }
const interview = opt('--interview');
if (interview) { if (!/^\d{4}-\d{2}-\d{2}$/.test(interview)) { console.error('interview must be YYYY-MM-DD'); process.exit(1); } app.interview = interview; if (!status) app.status = 'interview'; }
if (!status && !interview) { console.error('nothing to change. Pass --status and/or --interview.'); process.exit(1); }
saveApplications(apps);
const dst = (await pushTargets(loadPipeline())).join(', ');
console.log(`${app.slug}: status ${app.status}${app.interview ? `, interview ${app.interview}` : ''}. targets pushed to ${dst}`);
