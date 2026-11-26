#!/usr/bin/env node
/**
 * tailor.mjs — one posting → an application CV that names everything the posting asks for,
 * plus a learning commitment for everything on it that Alp does not have yet.
 *
 *   node tailor.mjs 12                    # posting #12 from out/gaps.json (same numbers as jobs.md)
 *   node tailor.mjs rockstar              # or a substring of title / company / url
 *   node tailor.mjs 12 --slug rockstar    # file name: cv/applications/rockstar.tex
 *   add --force to overwrite an existing application file
 *   add --no-commit to only write the .tex (no skills.yml / brian-brennt changes)
 *   add --fit to build the PDF and shrink the page step by step until it is one page (the desk does)
 *   add --brief to print the full refine brief at the end (every printed bullet with its relevance score)
 *   add --pages 2 for a two-page CV: summary, employment and skills on page 1, the projects on page 2,
 *                 in the roomy layout, starting from every bullet; --fit then holds it to two pages
 *   node tailor.mjs 31 --slug acme-backend --cv acme   # this posting goes out with a CV that exists:
 *                                         no file is written, and the commitment is what that CV lists
 *   node tailor.mjs 31 --slug acme-backend --master    # this posting goes out with the master CV (cv/master):
 *                                         no file is written, cv: null, nothing is committed (all of it is unlisted)
 *
 * The flow Alp asked for: find posting → put everything on the CV → the skills he lacks become
 * brian-brennt tiers → learn them before the interview. So this script:
 *   1. writes cv/applications/<slug>.tex, ready to send: a headline that mirrors the posting's title
 *      and stack, a two-sentence summary written from profile.yml facts in the posting's vocabulary,
 *      every experience block with the bullets that carry the most of the posting's skills
 *      (\keepbullets per block), the projects that overlap it most, and an inline Skills section =
 *      evidenced `have` skills + every skill the posting names that is not `have`, the posting's
 *      skills first in every row and spelled the way the posting spells them (SQL Server, not MSSQL);
 *   2. flips those gap skills to `learning` in skills.yml and writes a skeleton pack for each
 *      one the game does not teach yet (write the pack with /learn <id>, then learn.mjs --register);
 *   3. records the application in applications.yml and refreshes brian-brennt/content/targets.json,
 *      so the game shows "Before the interview: <company> — Kubernetes (no pack yet), RAG (drill)".
 * With --fit it then builds the PDF and, while it runs past one page, cuts bullets and project slots
 * in a fixed order (lib/tailoring.mjs FIT_LEVELS) and builds again. The file is yours after that:
 * the summary and the \keepbullets lines are plain text to edit. The shared content/ is untouched.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { OUT_DIR, CV_ROW_OF, buildMatchers, loadJobs, urlKey, loadPipeline, loadProfile, loadSkills, repoPath, slugify, todayStr, tex, hasEvidence, skillRows, inSharedRow, inRowWhenWanted, bulletTags, bulletTexts } from './lib/common.mjs';
import { skillWeights, postingVocabulary, scoreBullet, rankBullets, refineBrief } from './lib/relevance.mjs';
import { safeText, roleTitle, postingLabel, yearsOfExperience, writeSummary, isCurrent, nearDuplicate, FIT_LEVELS, FIT_LEVELS_TWO_PAGES } from './lib/tailoring.mjs';
import { editSkill } from './lib/skills-edit.mjs';
import { hasPack, writeSkeleton, tierIdFor } from './lib/packs.mjs';
import { upsertApplication, loadApplications, pushTargets, extrasOf, wantedIds as cvWantedIds, MASTER_REL } from './lib/applications.mjs';

const args = process.argv.slice(2);
const sel = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!sel) { console.error('usage: node tailor.mjs <#|substring> [--slug name] [--force] [--no-commit] [--fit] [--pages 2] [--cv existing-name | --master]'); process.exit(2); }
const pagesTarget = opt('--pages') === undefined ? 1 : Number(opt('--pages'));
if (![1, 2].includes(pagesTarget)) { console.error('--pages takes 1 or 2'); process.exit(2); }
const LEVELS = pagesTarget === 2 ? FIT_LEVELS_TWO_PAGES : FIT_LEVELS;

const gapsFile = path.join(OUT_DIR, 'gaps.json');
if (!existsSync(gapsFile)) { console.error('no out/gaps.json — run `node gaps.mjs` first'); process.exit(1); }
const gaps = JSON.parse(readFileSync(gapsFile, 'utf8'));
const pipeline = loadPipeline();
const profile = loadProfile();
const skills = loadSkills();
const byId = new Map(skills.map((s) => [s.id, s]));
const cvRoot = repoPath(pipeline, 'cv');

// Which posting? Row numbers change with every scan, so an application that already exists under
// --slug is resolved by its recorded URL first. When that posting has left gaps.json altogether,
// the CV is rebuilt from the application entry itself (its have + committed skills are the posting's).
const n = Number(sel);
const prior = opt('--slug') ? loadApplications().find((a) => a.slug === slugify(opt('--slug'))) : null;
let job = prior && gaps.jobs.find((j) => j.url === prior.url);
if (job && Number.isInteger(n) && job.idx !== n) console.log(`note: ${prior.slug} is posting #${job.idx} now (was #${n}); using the recorded URL`);
if (!prior) job = gaps.jobs.find((j) => (Number.isInteger(n) ? j.idx === n : `${j.title} ${j.company} ${j.url}`.toLowerCase().includes(sel.toLowerCase())));
if (!job && prior) {
  const sk = (ids) => ids.map((id) => byId.get(id)).filter(Boolean);
  const named = [...new Set([...(prior.have ?? []), ...(prior.committed ?? [])])];
  const bucket = (st) => sk(named).filter((s) => s.state === st).map((s) => ({ id: s.id, name: s.name, unproven: st === 'have' && !hasEvidence(s) }));
  job = { idx: prior.posting, title: prior.title, company: prior.company, url: prior.url, source: prior.source, location: '', postedAt: '',
          hasJd: true, requirements: named.length, coverage: prior.coverage, skills: { have: bucket('have'), learning: bucket('learning'), 'not-yet': bucket('not-yet') } };
  console.log(`note: posting #${prior.posting} is no longer in out/gaps.json; rebuilding ${prior.slug} from applications.yml (${named.length} skills)`);
}
if (!job) { console.error(`no posting matches "${sel}" in out/gaps.json (${gaps.jobs.length} rows). If it was filtered as too thin, re-run gaps.mjs --all.`); process.exit(1); }
const wantedIds = new Set(['have', 'learning', 'not-yet'].flatMap((st) => job.skills[st].map((s) => s.id)));
// How much the posting cares about each skill (title, how often the description names it) and which domain
// words it repeats: the zero-token relevance that orders and picks bullets (lib/relevance.mjs).
let jdText = '';
try { jdText = loadJobs(pipeline).jd.get(urlKey(job.url))?.text ?? ''; } catch { /* no scan data on this machine: weights fall back to the title and the skills named */ }
const weights = skillWeights({ wantedIds, title: job.title, jdText, matchers: buildMatchers(skills) });
const vocab = postingVocabulary(jdText);
/** id → the words the posting used for it (gaps.mjs records the alias that matched) */
const termsOf = new Map(['have', 'learning', 'not-yet'].flatMap((st) => job.skills[st].map((s) => [s.id, Array.isArray(s.terms) ? s.terms : []])));

const slug = slugify(opt('--slug') ?? job.company ?? job.title);
const dst = path.join(cvRoot, 'applications', `${slug}.tex`);
// --cv: the posting goes out with a CV that already exists (two applications, one page). Nothing is
// written to cv/. Of the skills the posting names that Alp lacks, the ones that CV lists are the
// commitment; the rest are recorded as `unlisted`: nothing on the page claims them.
const useCv = opt('--cv') ? slugify(opt('--cv')) : null;
// --master: the posting goes out with the master CV (cv/master). Nothing is written and nothing is listed on it, so
// every gap the posting names is `unlisted` and no skill is committed.
const master = flag('--master');
const taken = loadApplications().find((a) => a.slug === slug);
const before = prior ?? (taken?.url === job.url ? taken : null);
let listed = null;
if (useCv) {
  const src = path.join(cvRoot, 'applications', `${useCv}.tex`);
  if (!existsSync(src)) { console.error(`no CV at ${src}`); process.exit(1); }
  if (taken && taken.url !== job.url) { console.error(`an application named ${slug} exists (${taken.company}: ${taken.title}). Pass --slug for another name.`); process.exit(1); }
  listed = new Set(cvWantedIds(readFileSync(src, 'utf8')));
} else if (master) {
  if (taken && taken.url !== job.url) { console.error(`an application named ${slug} exists (${taken.company}: ${taken.title}). Pass --slug for another name.`); process.exit(1); }
  listed = new Set();
} else if (existsSync(dst) && !flag('--force')) { console.error(`${dst} exists. Pass --force to overwrite, or --slug for another name.`); process.exit(1); }

// ── what goes on this CV ────────────────────────────────────────────────────
const evidenced = skills.filter((s) => s.state === 'have' && hasEvidence(s) && inSharedRow(s));
const wantedSkills = [...wantedIds].map((id) => byId.get(id)).filter(Boolean);
const onDemand = wantedSkills.filter((s) => s.state === 'have' && hasEvidence(s) && inRowWhenWanted(s)); // cv: wanted, and this posting names it
const lacking = wantedSkills.filter((s) => s.state !== 'have');
const committed = listed ? lacking.filter((s) => listed.has(s.id)) : lacking;       // learning or not-yet, on the CV → tier to beat
const unlisted = listed ? lacking.filter((s) => !listed.has(s.id)) : [];            // asked for, not on the shared CV
const unproven = wantedSkills.filter((s) => s.state === 'have' && !hasEvidence(s)); // claimed, needs evidence, not a lesson
const onCv = [...new Map([...evidenced, ...onDemand, ...unproven, ...committed].map((s) => [s.id, s])).values()];
// The posting's words for each skill it names: a keyword gate looks for its own spelling.
const labels = new Map(wantedSkills.map((s) => [s.id, postingLabel(s, termsOf.get(s.id))]));
const committedIds = new Set(committed.map((s) => s.id));
const skillLines = skillRows(onCv, { wantedIds, committedIds, labels, weights });
// From the fit level that says so, only the rows with something the posting asks for.
const rowOf = (s) => CV_ROW_OF[s.category] ?? s.category;
const rowsWanted = new Set(onCv.filter((s) => wantedIds.has(s.id)).map(rowOf));
const wantedRowsOnly = skillRows(onCv.filter((s) => rowsWanted.has(rowOf(s))), { wantedIds, committedIds, labels, weights });

// ── headline and summary: facts, in the posting's vocabulary ────────────────
const ownRole = safeText(profile.history?.[0]?.role ?? 'Software Developer');
const role = roleTitle(job.title, ownRole);
const sorted = (list) => skills.filter((s) => list.includes(s)); // skills.yml order is the priority order
const byWeight = (list) => list.map((s, i) => [s, i]).sort((a, b) => (weights.get(b[0].id) ?? 0) - (weights.get(a[0].id) ?? 0) || a[1] - b[1]).map(([s]) => s); // what this posting weighs most leads
const provenWanted = byWeight(sorted(wantedSkills.filter((s) => s.state === 'have' && hasEvidence(s)))).map((s) => ({ ...s, label: labels.get(s.id) ?? s.label ?? s.name }));
const stackForHeadline = (() => {
  const out = []; const per = new Map();
  const inTitle = (label) => role.toLowerCase().includes(String(label).replace(/\\/g, '').toLowerCase()); // ".NET Developer · .NET" says it twice
  for (const s of provenWanted) {
    if (!['languages', 'frontend', 'backend', 'cloud', 'devops'].includes(s.category) || inTitle(s.name)) continue;
    const c = per.get(s.category) ?? 0; if (c >= 2) continue;
    per.set(s.category, c + 1); out.push(s.label); if (out.length === 4) break;
  }
  return out;
})();
const headline = tex(role) + (stackForHeadline.length ? ` \\textperiodcentered{} ${stackForHeadline.map(tex).join(', ')}` : '');
const fallbackSkills = sorted(evidenced).map((s) => ({ ...s, label: s.label ?? s.name }));
const summary = tex(writeSummary({ role, years: yearsOfExperience(profile.history), skills: provenWanted, fallback: fallbackSkills, history: profile.history ?? [] }));

// ── experience and projects ─────────────────────────────────────────────────
// Every block gets a \keepbullets line: the bullets that carry the most of the posting's skills, at
// least one so no role goes bare, at most what the fit level allows. The comment says which and why.
const C = (s) => `% ${s}`;
const nameOf = (id) => byId.get(id)?.name ?? id;
const texPath = (block) => block.replace(/\.tex$/, '');
const describeBlock = (b) => {
  const tags = bulletTags(path.join(cvRoot, b.block));
  const texts = bulletTexts(path.join(cvRoot, b.block));
  const ids = [...new Set([...(b.skills || []), ...tags.flat()])].filter((id) => wantedIds.has(id));
  const scores = tags.map((t, i) => scoreBullet(t, texts[i] ?? '', weights, vocab));
  return { ...b, tags, texts, scores, overlap: ids, current: isCurrent(b) };
};
const expBlocks = (profile.history || []).filter((h) => h.block).map(describeBlock);
const projAll = (profile.projects || []).filter((p) => p.block).map(describeBlock);
// Projects: the ones that overlap the posting, most first; a project with nothing for it stays out.
// The first project is always in, so the section never disappears.
const blockScore = (b) => b.scores.reduce((x, y) => x + y, 0);
const projRanked = projAll.map((p, i) => ({ ...p, i })).sort((a, b) => b.overlap.length - a.overlap.length || blockScore(b) - blockScore(a) || a.i - b.i);

const list = (st) => job.skills[st].map((s) => s.name).join(', ') || '—';
const committedNames = committed.map((s) => s.name);

/** What the last render put on the page that only the Skills section carries; the run prints it. */
let rowOnly = [];
let lastPicked = [];

function render(level) {
  const L = LEVELS[level];
  // Bullets already on the page, so a later role does not print the same sentence again (two roles
  // with one stack list). Only roles are compared: two projects on one stack are still two projects.
  // `shown` are the skill ids some printed bullet is tagged with. On two pages a block prints up to its
  // limit, not only the bullets that answer the posting: there is room, and the reader came for the detail.
  const printed = []; const shown = new Set(); lastPicked = [];
  const blockLine = (b, max, min, { onPage = true, dedupe = false } = {}) => {
    const skip = new Set(dedupe ? b.texts.map((t, i) => (printed.some((p) => nearDuplicate(p, t)) ? i + 1 : 0)).filter(Boolean) : []);
    const { keep, order, answering } = rankBullets(b.scores, { min, max, skip });
    if (onPage) lastPicked.push({ block: b.block, items: order.map((i) => ({ idx: i, score: b.scores[i - 1], text: safeText(b.texts[i - 1]).slice(0, 110) })) });
    if (onPage) for (const i of order) { if (b.texts[i - 1]) printed.push(b.texts[i - 1]); for (const id of b.tags[i - 1] ?? []) shown.add(id); }
    const all = keep.length === b.tags.length;
    const what = b.overlap.length ? `matches: ${b.overlap.map(nameOf).join(', ')}` : 'no skill overlap with this posting';
    const which = b.tags.length ? ` · ${all ? `all ${b.tags.length} bullets` : `bullets ${keep.join(', ')} of ${b.tags.length}`}, ${answering} answer the posting` : '';
    const passed = [...skip].filter((i) => !keep.includes(i));
    const repeat = passed.length ? ` · bullet${passed.length === 1 ? '' : 's'} ${passed.join(', ')} left out: the same line is printed above` : '';
    const reordered = order.join(',') !== keep.join(',');
    const keepLine = reordered ? `\\orderbullets{${order.join(',')}} ` : b.tags.length && !all ? `\\keepbullets{${keep.join(',')}} ` : '';
    const scored = reordered ? ` · best first: ${order.map((i) => `#${i} ${b.scores[i - 1]}`).join(', ')}` : '';
    return `${keepLine}\\input{${texPath(b.block)}}   ${C(what + which + scored + repeat)}`;
  };
  const fill = (max) => (pagesTarget === 2 ? max : 1);
  // When two roles carry the same line, the role with more to say keeps it: blocks are picked fullest
  // first and printed in profile.yml order.
  const expPicked = new Map([...expBlocks].sort((a, b) => b.tags.length - a.tags.length).map((h) => { const max = h.current ? L.current : L.earlier; return [h, blockLine(h, max, fill(max), { dedupe: true })]; }));
  const expLines = expBlocks.map((h) => expPicked.get(h));
  const projIn = projRanked.filter((p, i) => i < L.projects && (i === 0 || p.overlap.length));
  const projLines = projRanked.map((p) => (projIn.includes(p) ? blockLine(p, L.projectBullets, fill(L.projectBullets)) : `% ${blockLine(p, L.projectBullets, fill(L.projectBullets), { onPage: false }).replace(/\s+%.*$/, '')}   ${C(p.overlap.length ? `out at this fit level (${L.projects} project slot${L.projects === 1 ? '' : 's'}); it would add: ${p.overlap.map(nameOf).join(', ')}` : 'no skill overlap with this posting')}`));
  // A `have` skill the posting names that no printed bullet is tagged with is a bare word in the Skills
  // section: the reader has nothing to check it against. Say so, and say when its evidence block never
  // tags it either (then the claim has no line anywhere, on any CV).
  rowOnly = wantedSkills.filter((s) => s.state === 'have' && !shown.has(s.id)).map((s) => {
    const blocks = (s.evidence ?? []).filter((e) => /\.tex$/.test(e));
    const hollow = blocks.length > 0 && blocks.length === (s.evidence ?? []).length && blocks.every((e) => !bulletTags(path.join(cvRoot, e)).flat().includes(s.id));
    return { name: s.name, hollow, text: hollow ? `${s.name} (no bullet in ${blocks.join(', ')} is tagged ${s.id})` : s.name };
  });
  const two = pagesTarget === 2;
  const skillsSection = `% ---- Skills: evidenced 'have' + everything this posting names, the posting's first in each row and in
% the posting's own words. Built from profile/skills.yml for this posting; the shared content/skills.tex
% is 'have' only.
\\section{Skills}
${(L.wantedRowsOnly ? wantedRowsOnly : skillLines).join('\n')}${L.wantedRowsOnly && wantedRowsOnly.length < skillLines.length ? `\n% rows with nothing this posting asks for are out at this fit level: ${skillLines.filter((r) => !wantedRowsOnly.includes(r)).map((r) => /\\skillrow\{([^}]*)\}/.exec(r)?.[1]).join(', ')}` : ''}`;
  const projectsSection = `% ---- Projects: most overlap first. Order is the argument you're making. -
\\section{Projects}
${projLines.join('\n')}`;

  return `% =================================================================
% ONE FILE PER APPLICATION. Not per role type.
% Generated by profile/tailor.mjs on ${todayStr()} from posting #${job.idx}. Edit freely; it is yours now.
%   The headline and the Summary are written from profile.yml facts in the posting's words: reword them
%   if you like, add nothing you cannot defend. \\keepbullets / \\orderbullets before a block says which bullets print, best for this posting first.
%   ./build.sh ${slug} rebuilds the PDF and says if it runs past ${two ? 'two pages' : 'one page'}.
% Never edit content/ to suit one application. Content is shared.
% =================================================================
% ${safeText(job.title)} -- ${safeText(job.company)}${job.location ? ` (${safeText(job.location)})` : ''}
% ${safeText(job.url)}
% source ${job.source}${job.postedAt ? `, posted ${job.postedAt}` : ''}; full description ${job.hasJd ? 'read' : 'NOT fetched — title only'}
%
% The posting names ${job.requirements} skills. Coverage when written: ${job.coverage}%.
%   have       ${list('have')}
%   learning   ${list('learning')}
%   not yet    ${list('not-yet')}
%
% COMMITMENT
%   This CV lists everything above. ${committedNames.length ? `The following were not 'have' when it was written and are\n%   now learning tiers in brian-brennt, due before this interview: ${committedNames.join(', ')}.` : 'Nothing on it is unproven.'}
${unproven.length ? `%   Claimed but not evidenced (on the CV, no lesson): ${unproven.map((s) => s.name).join(', ')}. Add evidence in skills.yml.\n` : ''}%   Track the application: node track.mjs ${slug} --status sent --interview YYYY-MM-DD   (in profile/)
${rowOnly.length ? `%   In the Skills section only, no line on this page shows it: ${rowOnly.map((r) => r.text).join('; ')}.\n` : ''}%   Fit level ${level} of ${LEVELS.length - 1}${two ? ' (two pages)' : ''}: up to ${L.current} bullets per current role, ${L.earlier} per earlier role, ${L.projects} project${L.projects === 1 ? '' : 's'} with ${L.projectBullets} bullet${L.projectBullets === 1 ? '' : 's'} each.${L.wantedRowsOnly ? ' Skills rows the posting does not touch are out.' : ''}
\\documentclass[10pt,a4paper]{article}
\\input{preamble}
${two ? '\\roomylayout   % two pages: summary, employment and skills on page 1, the projects on page 2\n' : ''}
\\begin{document}

% ---- The role line under the name: the posting's title (seniority words dropped) and the stack it
% asks for that you have. It is what an ATS matches against the job title. Edit the words, keep a line.
\\headline{${headline}}
\\input{content/header}

% ---- Summary: two sentences from facts on this page, in the posting's vocabulary. Rewrite in your
% voice if you like; every claim must stay defensible from the blocks below.
\\section{Summary}
${summary}

% ---- What the posting asks for (skill ids). \\keepbullets{...} before a block lists the bullets that
% print (page order), chosen for carrying the most of these ids. Remove the \\keepbullets line to show a
% block in full; \\trimbullets and \\maxbullets{N} (preamble.tex) are the coarser knobs.
\\wanted{${[...wantedIds].join(',')}}

% ---- Experience: newest first. Comment out what doesn't serve. ---
\\section{Experience}
${expLines.join('\n')}

${two ? `${skillsSection}\n\n\\newpage   % page 2 is the projects\n${projectsSection}` : `${projectsSection}\n\n${skillsSection}`}

\\input{content/education}

\\end{document}
`;
}

let level = 0;
let pages = null;
if (master) console.log(`using  the master CV (cv/${MASTER_REL}) for ${slug}; no file written`);
else if (useCv) console.log(`using  ${path.join(cvRoot, 'applications', `${useCv}.tex`)} for ${slug}; no file written`);
else {
  writeFileSync(dst, render(level));
  console.log(`wrote  ${dst}`);
  if (flag('--fit')) {
    // Build, and while the PDF runs past the page target cut the next least important thing and build again.
    // The desk calls this; on a PC without a TeX engine the file stays at level 0 and build.sh says why.
    const build = () => {
      const r = spawnSync('bash', ['./build.sh', slug], { cwd: cvRoot, encoding: 'utf8' });
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
      const over = /NOTE: (\d+) pages/.exec(out);
      return { ok: r.status === 0 || /^built /m.test(out), pages: over ? Number(over[1]) : /^built /m.test(out) ? pagesTarget : null, out }; // build.sh notes the count only when it is over
    };
    let b = build();
    while (b.ok && b.pages > pagesTarget && level < LEVELS.length - 1) {
      level++;
      writeFileSync(dst, render(level));
      console.log(`  ${b.pages} pages at fit level ${level - 1}; trying level ${level}`);
      b = build();
    }
    pages = b.pages;
    if (!b.ok) console.log(`  build failed; the file is written at fit level ${level}:\n${b.out.trim().split('\n').map((l) => `    ${l}`).join('\n')}`);
    else console.log(`  built  cv/out/${slug}.pdf: ${b.pages > pagesTarget ? `${b.pages} pages` : `fits ${pagesTarget === 1 ? 'one page' : 'two pages'}`} at fit level ${level}${b.pages > pagesTarget ? ' — still over; cut a block by hand' : ''}`);
  }
}
console.log(`posting #${job.idx}: ${job.title} — ${job.company}  (coverage ${job.coverage}%)`);
console.log(`  headline   ${role}${stackForHeadline.length ? ` · ${stackForHeadline.join(', ')}` : ''}`);
console.log(`  have       ${list('have')}`);
console.log(`  learning   ${list('learning')}`);
console.log(`  not yet    ${list('not-yet')}`);
if (!useCv && !master && rowOnly.length) console.log(`  skills row only, no bullet on the page shows it: ${rowOnly.map((r) => r.text).join('; ')}`);
if (!useCv && !master) console.log(`\n${refineBrief({ slug, company: safeText(job.company), headline: role + (stackForHeadline.length ? ` · ${stackForHeadline.join(', ')}` : ''), summary: safeText(summary.replace(/\\([#&%$_])/g, '$1')), weights, nameOf, picked: lastPicked, committed: committedNames, full: flag('--brief') })}`);
if (useCv || master) console.log(`  on ${useCv ? 'that CV' : 'the master CV'} ${committed.map((s) => s.name).join(', ') || '—'} (of what you lack)${unlisted.length ? `; not on it: ${unlisted.map((s) => s.name).join(', ')}` : ''}`);

// ── the commitment: gaps become learning tiers ──────────────────────────────
if (!flag('--no-commit')) {
  const skeletons = [];
  for (const s of committed) {
    const set = {};
    if (s.state === 'not-yet') set.state = 'learning';
    if (!s.tier) set.tier = tierIdFor(s);
    if (Object.keys(set).length) editSkill(s.id, { set });
    if (!hasPack(pipeline, s)) {
      const r = writeSkeleton(pipeline, s, { forApplication: slug });
      skeletons.push({ id: s.id, created: r.created });
    }
  }
  upsertApplication({
    slug, company: job.company, title: job.title, url: job.url, source: job.source, posting: job.idx, ...extrasOf(before),
    created: before?.created ?? todayStr(), status: before?.status ?? 'saved', history: before?.history ?? [{ status: 'saved', at: new Date().toISOString() }], interview: before?.interview ?? null, coverage: job.coverage,
    ...(before?.sent ? { sent: before.sent, pdf: before.pdf } : {}),
    ...(before?.note ? { note: before.note } : {}),
    ...(before?.rejectionReason ? { rejectionReason: before.rejectionReason } : {}),
    ...(master ? { cv: null } : useCv && useCv !== slug ? { cv: useCv } : {}),
    have: job.skills.have.filter((s) => !s.unproven).map((s) => s.id),
    committed: committed.map((s) => s.id),
    ...(unlisted.length ? { unlisted: unlisted.map((s) => s.id) } : {}),
  });
  const dstTargets = (await pushTargets(pipeline)).join(', ');
  if (committed.length) {
    console.log(`\ncommitted to learn before the interview: ${committedNames.join(', ')}`);
    for (const k of skeletons) console.log(`  ${k.created ? 'skeleton written' : 'skeleton exists '}  brian-brennt/content/packs/${k.id}.json  → write it with /learn ${k.id}, then: node learn.mjs ${k.id} --register`);
    const ready = committed.filter((s) => hasPack(pipeline, s));
    if (ready.length) console.log(`  already in the game: ${ready.map((s) => s.name).join(', ')}`);
  }
  if (unproven.length) console.log(`on the CV but not evidenced: ${unproven.map((s) => s.name).join(', ')} — add evidence in skills.yml (no lesson created)`);
  console.log(`recorded in applications.yml; pushed ${path.relative(process.cwd(), dstTargets)}`);
}
if (master) console.log(`\nnext: nothing to build; the master CV goes out with ${slug} (a tailored one: node tailor.mjs ${job.idx} --slug ${slug} --fit)`);
else if (useCv) console.log(`\nnext: read cv/out/${useCv}.pdf against this posting before it goes out (in cv/: ./build.sh ${useCv})`);
else if (pages !== null && pages <= pagesTarget) console.log(`\nnext: read cv/out/${slug}.pdf against the posting once, then send it`);
else console.log(`\nnext: read the headline and Summary, then in cv/: ./build.sh ${slug}`);
if (!job.hasJd) console.log(`note: no full description for this posting — in jobscan run: node fetch-jd.mjs --ids ${job.idx}, then gaps.mjs, then re-run tailor with --force`);
