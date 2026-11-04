#!/usr/bin/env node
/**
 * track.mjs — update an application's status / interview date and refresh brian-brennt's targets.
 *
 *   node track.mjs                                  # list applications
 *   node track.mjs rockstar --status sent           # also freezes cv/out/rockstar.pdf as cv/sent/rockstar-<date>.pdf
 *   node track.mjs rockstar --status interview --interview 2026-11-20
 *   node track.mjs rockstar --status rejected       # drops it from the game's targets
 *
 * brian-brennt sprints toward the nearest interview date it finds in targets.json.
 *
 * `sent` copies the PDF that was actually sent into cv/sent/ (committed, unlike cv/out/), so when
 * the company calls months later the page they are holding can be opened, not rebuilt with whatever
 * TeX engine is around by then. It refuses when there is no PDF or a placeholder (TODO, YOURHANDLE, YOURREPO, YOURAPP)
 * is still in it: a CV with one of those was not sent, or should not have been.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { loadPipeline, repoPath, todayStr } from './lib/common.mjs';
import { loadApplications, saveApplications, pushTargets, STATUSES } from './lib/applications.mjs';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const apps = loadApplications();
const pipeline = loadPipeline();

if (!slug) {
  if (!apps.length) { console.log('no applications yet. tailor.mjs creates them.'); process.exit(0); }
  for (const a of apps) console.log(`${a.slug.padEnd(28)} ${String(a.status).padEnd(10)} ${a.interview ?? '          '}  ${a.company} — ${a.title}${a.committed?.length ? `  [learning: ${a.committed.join(', ')}]` : ''}${a.pdf ? `  (${a.pdf})` : ''}`);
  process.exit(0);
}

const app = apps.find((a) => a.slug === slug || a.slug.includes(slug));
if (!app) { console.error(`no application matching "${slug}". node track.mjs lists them.`); process.exit(1); }
const status = opt('--status');
if (status && !STATUSES.includes(status)) { console.error(`status must be one of ${STATUSES.join('|')}`); process.exit(1); }
const interview = opt('--interview');
if (interview && !/^\d{4}-\d{2}-\d{2}$/.test(interview)) { console.error('interview must be YYYY-MM-DD'); process.exit(1); }
if (!status && !interview) { console.error('nothing to change. Pass --status and/or --interview.'); process.exit(1); }

if (status === 'sent') {
  const frozen = freezePdf(app);
  app.sent = todayStr();
  app.pdf = frozen;
}
if (status) app.status = status;
if (interview) { app.interview = interview; if (!status) app.status = 'interview'; }
saveApplications(apps);
const dst = (await pushTargets(pipeline)).join(', ');
console.log(`${app.slug}: status ${app.status}${app.interview ? `, interview ${app.interview}` : ''}. targets pushed to ${dst}`);
if (app.pdf && status === 'sent') console.log(`frozen: cv/${app.pdf} — commit it; that is the page they are holding.`);

/** Copy cv/out/<slug>.pdf to cv/sent/<slug>-<date>.pdf after checking it carries no placeholder. Returns the relative path. */
function freezePdf(a) {
  const cv = repoPath(pipeline, 'cv');
  const src = path.join(cv, 'out', `${a.slug}.pdf`);
  if (!existsSync(src)) { console.error(`no PDF at cv/out/${a.slug}.pdf — build it first (cd cv && ./build.sh ${a.slug})`); process.exit(1); }
  let text = null;
  try { text = execFileSync('pdftotext', [src, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no pdftotext here; skip the check */ }
  if (text !== null) {
    const found = [...new Set((text.match(/TODO|YOURHANDLE|YOURREPO|YOURAPP\.example/g) || []))];
    if (found.length) { console.error(`cv/out/${a.slug}.pdf still has placeholders (${found.join(', ')}). Fix the .tex, rebuild, then mark it sent.`); process.exit(1); }
  } else {
    console.error('warning: pdftotext not found; could not check the PDF for placeholders');
  }
  const rel = `sent/${a.slug}-${todayStr()}.pdf`;
  mkdirSync(path.join(cv, 'sent'), { recursive: true });
  copyFileSync(src, path.join(cv, rel));
  return rel;
}
