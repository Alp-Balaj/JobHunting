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
 *
 * The flow Alp asked for: find posting → put everything on the CV → the skills he lacks become
 * brian-brennt tiers → learn them before the interview. So this script:
 *   1. writes cv/applications/<slug>.tex with blocks ordered by overlap and an inline Skills
 *      section = evidenced `have` skills + every skill the posting names that is not `have`;
 *   2. flips those gap skills to `learning` in skills.yml and writes a skeleton pack for each
 *      one the game does not teach yet (write the pack with /learn <id>, then learn.mjs --register);
 *   3. records the application in applications.yml and refreshes brian-brennt/content/targets.json,
 *      so the game shows "Before the interview: <company> — Kubernetes (no pack yet), RAG (drill)".
 * The two-line Summary stays yours. The shared content/skills.tex is untouched (have + evidence only).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { OUT_DIR, loadPipeline, loadProfile, loadSkills, repoPath, slugify, todayStr, tex, hasEvidence, CATEGORY_ORDER, CATEGORY_LABEL } from './lib/common.mjs';
import { editSkill } from './lib/skills-edit.mjs';
import { hasPack, writeSkeleton, tierIdFor } from './lib/packs.mjs';
import { upsertApplication, pushTargets } from './lib/applications.mjs';

const args = process.argv.slice(2);
const sel = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!sel) { console.error('usage: node tailor.mjs <#|substring> [--slug name] [--force] [--no-commit]'); process.exit(2); }

const gapsFile = path.join(OUT_DIR, 'gaps.json');
if (!existsSync(gapsFile)) { console.error('no out/gaps.json — run `node gaps.mjs` first'); process.exit(1); }
const gaps = JSON.parse(readFileSync(gapsFile, 'utf8'));
const n = Number(sel);
const job = gaps.jobs.find((j) => (Number.isInteger(n) ? j.idx === n : `${j.title} ${j.company} ${j.url}`.toLowerCase().includes(sel.toLowerCase())));
if (!job) { console.error(`no posting matches "${sel}" in out/gaps.json (${gaps.jobs.length} rows). If it was filtered as too thin, re-run gaps.mjs --all.`); process.exit(1); }

const pipeline = loadPipeline();
const profile = loadProfile();
const skills = loadSkills();
const byId = new Map(skills.map((s) => [s.id, s]));
const cvRoot = repoPath(pipeline, 'cv');
const wantedIds = new Set(['have', 'learning', 'not-yet'].flatMap((st) => job.skills[st].map((s) => s.id)));

const slug = slugify(opt('--slug') ?? job.company ?? job.title);
const dst = path.join(cvRoot, 'applications', `${slug}.tex`);
if (existsSync(dst) && !flag('--force')) { console.error(`${dst} exists. Pass --force to overwrite, or --slug for another name.`); process.exit(1); }

// ── what goes on this CV ────────────────────────────────────────────────────
const evidenced = skills.filter((s) => s.state === 'have' && hasEvidence(s) && s.cv !== false);
const wantedSkills = [...wantedIds].map((id) => byId.get(id)).filter(Boolean);
const committed = wantedSkills.filter((s) => s.state !== 'have');                 // learning or not-yet → tier to beat
const unproven = wantedSkills.filter((s) => s.state === 'have' && !hasEvidence(s)); // claimed, needs evidence, not a lesson
const onCv = [...new Map([...evidenced, ...unproven, ...committed].map((s) => [s.id, s])).values()];

const C = (s) => `% ${s}`;
const skillRows = [];
for (const cat of CATEGORY_ORDER) {
  const inCat = onCv.filter((s) => s.category === cat);
  if (!inCat.length) continue;
  const names = inCat.map((s) => tex(s.label ?? s.name)).join(', ');
  const learn = inCat.filter((s) => committed.includes(s)).map((s) => s.name);
  skillRows.push(`\\skillrow{${CATEGORY_LABEL[cat]}}{${names}}${learn.length ? `   ${C(`committed, learn before the interview: ${learn.join(', ')}`)}` : ''}`);
}
if (Array.isArray(profile.languages) && profile.languages.length) skillRows.push(`\\skillrow{Spoken}{${profile.languages.map(tex).join(', ')}}`);

// ── experience and projects ─────────────────────────────────────────────────
const overlap = (block) => (block.skills || []).filter((id) => wantedIds.has(id));
const texPath = (block) => block.replace(/\.tex$/, '');
const nameOf = (id) => byId.get(id)?.name ?? id;
const expLines = (profile.history || []).filter((h) => h.block).map((h) => {
  const m = overlap(h);
  return `\\input{${texPath(h.block)}}   ${C(m.length ? `matches: ${m.map(nameOf).join(', ')}` : 'no skill overlap with this posting')}`;
});
const projects = (profile.projects || []).filter((p) => p.block).map((p) => ({ ...p, m: overlap(p) })).sort((a, b) => b.m.length - a.m.length);
const projLines = projects.map((p, i) => {
  const note = C(p.m.length ? `matches: ${p.m.map(nameOf).join(', ')}` : 'no overlap');
  return i < 3 ? `\\input{${texPath(p.block)}}   ${note}` : `% \\input{${texPath(p.block)}}   ${note}`;
});

const list = (st) => job.skills[st].map((s) => s.name).join(', ') || '—';
const committedNames = committed.map((s) => s.name);

const out = `% =================================================================
% ONE FILE PER APPLICATION. Not per role type.
% Generated by profile/tailor.mjs on ${todayStr()} from posting #${job.idx}. Edit freely; it is yours now.
%   1. rewrite the Summary below (two lines, their words)
%   2. cut blocks until the PDF is one page (./build.sh ${slug} tells you)
% Never edit content/ to suit one application. Content is shared.
% =================================================================
% ${job.title} -- ${job.company}${job.location ? ` (${job.location})` : ''}
% ${job.url}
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
\\documentclass[11pt,a4paper]{article}
\\input{preamble}

\\begin{document}

\\input{content/header}

% ---- The only per-application prose. Rewrite it every time. -------
% Two lines max. Say what you are and what you want, in their words.
\\section{Summary}
TODO: two lines. Who you are for ${tex(job.company)}, for the \`\`${tex(job.title)}'' role.

% ---- Experience: newest first. Comment out what doesn't serve. ---
\\section{Experience}
${expLines.join('\n')}

% ---- Projects: three slots. Order is the argument you're making. -
\\section{Projects}
${projLines.join('\n')}

% ---- Skills: evidenced 'have' + everything this posting names. ----
% Built from profile/skills.yml for this posting; the shared content/skills.tex is 'have' only.
\\section{Skills}
${skillRows.join('\n')}

\\input{content/education}

\\end{document}
`;

writeFileSync(dst, out);
console.log(`wrote  ${dst}`);
console.log(`posting #${job.idx}: ${job.title} — ${job.company}  (coverage ${job.coverage}%)`);
console.log(`  have       ${list('have')}`);
console.log(`  learning   ${list('learning')}`);
console.log(`  not yet    ${list('not-yet')}`);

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
    slug, company: job.company, title: job.title, url: job.url, source: job.source, posting: job.idx,
    created: todayStr(), status: 'drafted', interview: null, coverage: job.coverage,
    have: job.skills.have.filter((s) => !s.unproven).map((s) => s.id),
    committed: committed.map((s) => s.id),
  });
  const dstTargets = (await pushTargets(pipeline)).join(', ');
  if (committed.length) {
    console.log(`\ncommitted to learn before the interview: ${committedNames.join(', ')}`);
    for (const k of skeletons) console.log(`  ${k.created ? 'skeleton written' : 'skeleton exists '}  brian-brennt/content/gap-${k.id}.json  → write it with /learn ${k.id}, then: node learn.mjs ${k.id} --register`);
    const ready = committed.filter((s) => hasPack(pipeline, s));
    if (ready.length) console.log(`  already in the game: ${ready.map((s) => s.name).join(', ')}`);
  }
  if (unproven.length) console.log(`on the CV but not evidenced: ${unproven.map((s) => s.name).join(', ')} — add evidence in skills.yml (no lesson created)`);
  console.log(`recorded in applications.yml; pushed ${path.relative(process.cwd(), dstTargets)}`);
}
console.log(`\nnext: write the Summary, then in cv/: ./build.sh ${slug}`);
if (!job.hasJd) console.log(`note: no full description for this posting — in jobscan run: node fetch-jd.mjs --ids ${job.idx}, then gaps.mjs, then re-run tailor with --force`);
