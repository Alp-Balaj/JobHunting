#!/usr/bin/env node
/**
 * track.mjs — update an application's status / interview date and refresh brian-brennt's targets.
 *
 *   node track.mjs                                  # list applications
 *   node track.mjs rockstar --status sent           # also freezes cv/out/rockstar.pdf as cv/sent/rockstar-<date>.pdf
 *   node track.mjs rockstar --status interview --interview 2026-11-20
 *   node track.mjs rockstar --status rejected       # drops it from the game's targets
 *   node track.mjs acme-backend --cv acme           # send it with another application's CV (--cv none: with no CV)
 *   node track.mjs rockstar --delete                # forget the application; its CV file and any sent PDF stay
 *
 * brian-brennt sprints toward the nearest interview date it finds in targets.json.
 *
 * `sent` copies the PDF that was actually sent into cv/sent/ (committed, unlike cv/out/), so when
 * the company calls months later the page they are holding can be opened, not rebuilt with whatever
 * TeX engine is around by then. It refuses when there is no PDF or a placeholder (TODO, YOURHANDLE, YOURREPO, YOURAPP)
 * is still in it: a CV with one of those was not sent, or should not have been.
 */
import { loadPipeline } from './lib/common.mjs';
import { loadApplications, saveApplications, pushTargets, freezePdf, attachCv, cvOf, removeApplication, STATUSES } from './lib/applications.mjs';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const apps = loadApplications();
const pipeline = loadPipeline();

if (!slug) {
  if (!apps.length) { console.log('no applications yet. tailor.mjs creates them.'); process.exit(0); }
  for (const a of apps) console.log(`${a.slug.padEnd(28)} ${String(a.status).padEnd(10)} ${a.interview ?? '          '}  ${a.company} — ${a.title}${a.committed?.length ? `  [learning: ${a.committed.join(', ')}]` : ''}${cvOf(a) === a.slug ? '' : `  [cv: ${cvOf(a) ?? 'none'}]`}${a.pdf ? `  (${a.pdf})` : ''}`);
  process.exit(0);
}

const app = apps.find((a) => a.slug === slug || a.slug.includes(slug));
if (!app) { console.error(`no application matching "${slug}". node track.mjs lists them.`); process.exit(1); }
const status = opt('--status');
if (status && !STATUSES.includes(status)) { console.error(`status must be one of ${STATUSES.join('|')}`); process.exit(1); }
const interview = opt('--interview');
if (interview && !/^\d{4}-\d{2}-\d{2}$/.test(interview)) { console.error('interview must be YYYY-MM-DD'); process.exit(1); }
const cv = opt('--cv');
if (args.includes('--delete')) {
  removeApplication(app.slug);
  await pushTargets(pipeline);
  console.log(`${app.slug}: removed from applications.yml.${cvOf(app) ? ` cv/applications/${cvOf(app)}.tex stays.` : ''}${app.pdf ? ` cv/${app.pdf} stays.` : ''}`);
  process.exit(0);
}
if (!status && !interview && cv === undefined) { console.error('nothing to change. Pass --status, --interview and/or --cv.'); process.exit(1); }
if (cv !== undefined) {
  try { attachCv(pipeline, app, cv === 'none' ? null : cv); } catch (e) { console.error(e.message); process.exit(1); }
}

if (status === 'sent') {
  try { freezePdf(pipeline, app); } catch (e) { console.error(e.message); process.exit(1); }
}
if (status) app.status = status;
if (interview) { app.interview = interview; if (!status) app.status = 'interview'; }
saveApplications(apps);
const dst = (await pushTargets(pipeline)).join(', ');
console.log(`${app.slug}: status ${app.status}${app.interview ? `, interview ${app.interview}` : ''}${cv !== undefined ? `, cv ${cvOf(app) ?? 'none'}` : ''}. targets pushed to ${dst}`);
if (app.pdf && status === 'sent') console.log(`frozen: cv/${app.pdf} — commit it; that is the page they are holding. "node sync.mjs push" copies it to the desk.`);
