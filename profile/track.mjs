#!/usr/bin/env node
/**
 * track.mjs — update an application's status / interview date / follow-up / outcome / note, and refresh brian-brennt's targets.
 *
 *   node track.mjs                                  # list applications: status, days since update, follow-up, flags
 *   node track.mjs --due                            # only the ones to follow up on, gone stale, ghosted or awaiting an outcome
 *   node track.mjs rockstar --status applied        # also freezes cv/out/rockstar.pdf as cv/sent/rockstar-<date>.pdf
 *   node track.mjs rockstar --status screening --interview 2026-11-20
 *   node track.mjs rockstar --status rejected --reason "role filled internally"   # drops it from the game's targets; --reason is optional
 *   node track.mjs rockstar --status ghosted        # no reply; also drops it from the game's targets
 *   node track.mjs rockstar --followed-up           # chased today: next follow-up in 7 days (or --followed-up 2026-12-01)
 *   node track.mjs rockstar --outcome offer|rejected|ghosted   # how the interview ended
 *   node track.mjs rockstar --outcome next-round --interview 2026-12-03   # another round, on that day
 *   node track.mjs rockstar --follow-up 2026-12-01  # chase it on this date (--follow-up none dismisses the follow-up)
 *   node track.mjs rockstar --note "recruiter said Q1 budget"   # free text, <=300 chars
 *   node track.mjs rockstar --history               # what happened, oldest first
 *   node track.mjs acme-backend --cv acme           # send it with another application's CV (--cv none or master: with the master CV)
 *   node track.mjs rockstar --delete                # forget the application; its CV file and any sent PDF stay
 *
 * Statuses: saved applied screening technical final offer accepted declined rejected ghosted withdrawn.
 * A status change stamps `updated` (staleness counts from it) and is appended to the application's `history`.
 * An applied application's follow-up defaults to 7 days after `sent`; an applied one with no change for 21 days (a saved
 * one for 14) is flagged stale. An applied one with no reply for GHOST_DAYS (env, default 21) since sending is flagged `ghosted?`.
 * An interview whose date has passed is flagged `interview outcome needed` until --outcome records how it ended.
 *
 * brian-brennt sprints toward the nearest interview date it finds in targets.json.
 *
 * `applied` copies the PDF that was actually sent into cv/sent/ (committed, unlike cv/out), so when
 * the company calls months later the page they are holding can be opened, not rebuilt with whatever
 * TeX engine is around by then. It refuses when there is no PDF or a placeholder (TODO, YOURHANDLE, YOURREPO, YOURAPP)
 * is still in it: a CV with one of those was not sent, or should not have been.
 */
import { loadPipeline, todayStr } from './lib/common.mjs';
import { loadApplications, saveApplications, pushTargets, freezePdf, attachCv, cvOf, removeApplication, touchStatus, noteInterview, setInterview, setFollowUp, markFollowedUp, recordOutcome, historyOf, appHealth, isDay, FOLLOW_UP_NONE, STATUSES } from './lib/applications.mjs';

const OUTCOMES = ['offer', 'rejected', 'ghosted', 'next-round'];
const args = process.argv.slice(2);
const VALUE_OPTS = ['--status', '--interview', '--cv', '--follow-up', '--note', '--outcome', '--reason'];
// --followed-up takes an optional day: when the next argument is a day, it is that value and not the application.
const slug = args.find((a, i) => !a.startsWith('--') && !VALUE_OPTS.includes(args[i - 1]) && !(args[i - 1] === '--followed-up' && isDay(a)));
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const apps = loadApplications();
const pipeline = loadPipeline();

if (!slug) {
  if (!apps.length) { console.log('no applications yet. tailor.mjs creates them.'); process.exit(0); }
  const today = todayStr();
  const onlyDue = args.includes('--due');
  let needFollowUp = 0;
  let stale = 0;
  let ghost = 0;
  let outcomes = 0;
  let shown = 0;
  for (const a of apps) {
    const h = appHealth(a, today);
    if (h.followUpDue) needFollowUp++;
    if (h.stale) stale++;
    if (h.ghostSuggested) ghost++;
    if (h.outcomeDue) outcomes++;
    if (onlyDue && !h.followUpDue && !h.stale && !h.ghostSuggested && !h.outcomeDue) continue;
    shown++;
    const since = h.daysSince === null ? '   —' : `${String(h.daysSince).padStart(3)}d`;
    const fu = h.followUp ? `follow-up ${h.followUp}` : (h.dismissed ? 'follow-up dismissed' : 'follow-up —');
    console.log(`${a.slug.padEnd(28)} ${String(a.status).padEnd(10)} ${since}  ${fu.padEnd(22)} ${a.interview ? `interview ${a.interview}  ` : ''}${a.company} — ${a.title}${a.committed?.length ? `  [learning: ${a.committed.join(', ')}]` : ''}${cvOf(a) === a.slug ? '' : `  [cv: ${cvOf(a) ?? 'master'}]`}${a.pdf ? `  (${a.pdf})` : ''}${h.flags.length ? `  ! ${h.flags.join('; ')}` : ''}`);
  }
  if (onlyDue && !shown) console.log('nothing due.');
  console.log(`${needFollowUp} need follow-up, ${stale} stale, ${ghost} ghosted?, ${outcomes} outcome needed`);
  process.exit(0);
}

const app = apps.find((a) => a.slug === slug || a.slug.includes(slug));
if (!app) { console.error(`no application matching "${slug}". node track.mjs lists them.`); process.exit(1); }
const status = opt('--status');
if (status && !STATUSES.includes(status)) { console.error(`status must be one of ${STATUSES.join('|')}`); process.exit(1); }
const interview = opt('--interview');
if (interview && !isDay(interview)) { console.error('interview must be a real day, YYYY-MM-DD'); process.exit(1); }
const followUp = opt('--follow-up');
if (followUp !== undefined && followUp !== FOLLOW_UP_NONE && !isDay(followUp)) { console.error('--follow-up must be a real day, YYYY-MM-DD, or none to dismiss it'); process.exit(1); }
const note = opt('--note');
if (note !== undefined && note.length > 300) { console.error(`--note is ${note.length} characters; the limit is 300`); process.exit(1); }
const cv = opt('--cv');
const reason = opt('--reason');
if (reason !== undefined && reason.length > 300) { console.error(`--reason is ${reason.length} characters; the limit is 300`); process.exit(1); }
if (reason !== undefined && (status ?? opt('--outcome') ?? app.status) !== 'rejected') { console.error('--reason goes with --status rejected'); process.exit(1); }
const outcome = opt('--outcome');
if (outcome !== undefined && !OUTCOMES.includes(outcome)) { console.error(`--outcome must be one of ${OUTCOMES.join('|')}`); process.exit(1); }
if (outcome === 'next-round' && !isDay(interview ?? '')) { console.error('--outcome next-round needs --interview YYYY-MM-DD (the day of the next round)'); process.exit(1); }
const fuAt = args.indexOf('--followed-up');
const followedUp = fuAt >= 0;
const nextFollowUp = followedUp && isDay(args[fuAt + 1] ?? '') ? args[fuAt + 1] : undefined;

if (args.includes('--delete')) {
  removeApplication(app.slug);
  await pushTargets(pipeline);
  console.log(`${app.slug}: removed from applications.yml.${cvOf(app) ? ` cv/applications/${cvOf(app)}.tex stays.` : ''}${app.pdf ? ` cv/${app.pdf} stays.` : ''}`);
  process.exit(0);
}
const changing = Boolean(status || interview || outcome || followedUp || followUp !== undefined || note !== undefined || cv !== undefined || reason !== undefined);
if (args.includes('--history') && !changing) {
  for (const h of historyOf(app)) console.log(`${h.date}  ${h.event ?? `status ${h.status}`}${h.note ? `  ${h.note}` : ''}`);
  process.exit(0);
}
if (!changing) {
  console.error('nothing to change. Pass --status, --interview, --outcome, --followed-up, --cv, --follow-up, --note, --reason, or --history.');
  process.exit(1);
}
if (cv !== undefined) {
  try { attachCv(pipeline, app, cv === 'none' || cv === 'master' ? null : cv); } catch (e) { console.error(e.message); process.exit(1); }
}

if (status === 'applied') {
  try { freezePdf(pipeline, app); } catch (e) { console.error(e.message); process.exit(1); }
}
if (status) touchStatus(app, status, { rejectionReason: reason });
else if (reason !== undefined) app.rejectionReason = reason;
// A next round is recorded by --outcome, which also sets the interview date; the plain interview path is for everything else.
if (interview && outcome !== 'next-round') { setInterview(app, interview); if (!status && !outcome) noteInterview(app); }
if (outcome) {
  try { recordOutcome(app, outcome, { date: interview }); } catch (e) { console.error(e.message); process.exit(1); }
  if (outcome === 'rejected' && reason !== undefined) app.rejectionReason = reason;
}
if (followUp === FOLLOW_UP_NONE) setFollowUp(app, null);
else if (followUp !== undefined) setFollowUp(app, followUp);
if (followedUp) markFollowedUp(app, { next: nextFollowUp });
if (note !== undefined) { if (note === '') delete app.note; else app.note = note; }
saveApplications(apps);
const dst = (await pushTargets(pipeline)).join(', ');
console.log(`${app.slug}: status ${app.status}${app.interview ? `, interview ${app.interview}` : ''}${outcome ? `, outcome ${outcome}` : ''}${cv !== undefined ? `, cv ${cvOf(app) ?? 'master'}` : ''}${followedUp ? `, followed up, next ${app.followUp}` : ''}${followUp !== undefined ? `, follow-up ${app.followUp === FOLLOW_UP_NONE ? 'dismissed' : app.followUp}` : ''}${note !== undefined ? ', note saved' : ''}. targets pushed to ${dst}`);
if (app.pdf && status === 'applied') console.log(`frozen: cv/${app.pdf} — commit it; that is the page they are holding. "node sync.mjs push" copies it to the desk.`);
