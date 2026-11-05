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
 *   node tailor.mjs 31 --slug acme-backend --cv acme   # this posting goes out with a CV that exists:
 *                                         no file is written, and the commitment is what that CV lists
 *
 * The flow Alp asked for: find posting → put everything on the CV → the skills he lacks become
 * brian-brennt tiers → learn them before the interview. So this script:
 *   1. writes cv/applications/<slug>.tex: blocks ordered by overlap, a \wanted{...} line naming the
 *      posting's skill ids so \trimbullets can keep only the tagged bullets that answer the posting,
 *      and an inline Skills section = evidenced `have` skills + every skill the posting names that
 *      is not `have`, with the posting's skills first in every row;
 *   2. flips those gap skills to `learning` in skills.yml and writes a skeleton pack for each
 *      one the game does not teach yet (write the pack with /learn <id>, then learn.mjs --register);
 *   3. records the application in applications.yml and refreshes brian-brennt/content/targets.json,
 *      so the game shows "Before the interview: <company> — Kubernetes (no pack yet), RAG (drill)".
 * The two-line Summary stays yours. The shared content/skills.tex is untouched (have + evidence only).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { OUT_DIR, loadPipeline, loadProfile, loadSkills, repoPath, slugify, todayStr, tex, hasEvidence, skillRows, inSharedRow, inRowWhenWanted, bulletTags } from './lib/common.mjs';
import { editSkill } from './lib/skills-edit.mjs';
import { hasPack, writeSkeleton, tierIdFor } from './lib/packs.mjs';
import { upsertApplication, loadApplications, pushTargets, wantedIds as cvWantedIds } from './lib/applications.mjs';

const args = process.argv.slice(2);
const sel = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!sel) { console.error('usage: node tailor.mjs <#|substring> [--slug name] [--force] [--no-commit] [--cv existing-name]'); process.exit(2); }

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

const slug = slugify(opt('--slug') ?? job.company ?? job.title);
const dst = path.join(cvRoot, 'applications', `${slug}.tex`);
// --cv: the posting goes out with a CV that already exists (two applications, one page). Nothing is
// written to cv/. Of the skills the posting names that Alp lacks, the ones that CV lists are the
// commitment; the rest are recorded as `unlisted`: nothing on the page claims them.
const useCv = opt('--cv') ? slugify(opt('--cv')) : null;
const taken = loadApplications().find((a) => a.slug === slug);
const before = prior ?? (taken?.url === job.url ? taken : null);
let listed = null;
if (useCv) {
  const src = path.join(cvRoot, 'applications', `${useCv}.tex`);
  if (!existsSync(src)) { console.error(`no CV at ${src}`); process.exit(1); }
  if (taken && taken.url !== job.url) { console.error(`an application named ${slug} exists (${taken.company}: ${taken.title}). Pass --slug for another name.`); process.exit(1); }
  listed = new Set(cvWantedIds(readFileSync(src, 'utf8')));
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
const skillLines = skillRows(onCv, { wantedIds, committedIds: new Set(committed.map((s) => s.id)) });

// ── experience and projects ─────────────────────────────────────────────────
// Each block gets a comment: which wanted skills it is evidence for (profile.yml), and how many of
// its tagged bullets would survive \trimbullets. That is the number to look at when cutting.
const C = (s) => `% ${s}`;
const overlap = (block) => (block.skills || []).filter((id) => wantedIds.has(id));
const texPath = (block) => block.replace(/\.tex$/, '');
const nameOf = (id) => byId.get(id)?.name ?? id;
const describe = (b) => {
  const tags = bulletTags(path.join(cvRoot, b.block));
  const keep = tags.filter((t) => t.some((id) => wantedIds.has(id))).length;
  const m = overlap(b);
  const what = m.length ? `matches: ${m.map(nameOf).join(', ')}` : 'no skill overlap with this posting';
  const trim = tags.length ? ` · trimmed: ${keep} of ${tags.length} bullets` : '';
  return { tags: tags.length, keep, note: C(what + trim) };
};
const expBlocks = (profile.history || []).filter((h) => h.block).map((h) => ({ ...h, ...describe(h) }));
const expLines = expBlocks.map((h) => `\\input{${texPath(h.block)}}   ${h.note}`);
const projBlocks = (profile.projects || []).filter((p) => p.block).map((p) => ({ ...p, m: overlap(p), ...describe(p) })).sort((a, b) => b.m.length - a.m.length);
const projLines = projBlocks.map((p, i) => (i < 3 ? `\\input{${texPath(p.block)}}   ${p.note}` : `% \\input{${texPath(p.block)}}   ${p.note}`));

// \trimbullets goes on when it is safe: every included block with tags keeps at least one bullet,
// and at least half of all tagged bullets survive. Otherwise it is written commented out, with the
// numbers, so turning it on is a one-line decision when the PDF runs over a page.
const included = [...expBlocks, ...projBlocks.slice(0, 3)];
const totalTags = included.reduce((a, b) => a + b.tags, 0);
const totalKeep = included.reduce((a, b) => a + b.keep, 0);
const trimOn = totalTags > 0 && included.every((b) => b.tags === 0 || b.keep >= 1) && totalKeep * 2 >= totalTags;
// When it is not safe, \maxbullets{4} goes on instead: every block keeps its first four bullets
// (content lists them most important first), so nothing is stripped bare and the long blocks lose
// their tail. When \trimbullets is on, \maxbullets is written commented out as the next knob.
const MAX_BULLETS = 4;
const longest = Math.max(0, ...included.map((b) => b.tags));
const trimLine = trimOn
  ? `\\trimbullets   % keeps ${totalKeep} of ${totalTags} tagged bullets; comment out to show them all
% \\maxbullets{${MAX_BULLETS}}   % next knob if still over a page: at most ${MAX_BULLETS} bullets per block (longest has ${longest})`
  : `% \\trimbullets   % off: would keep only ${totalKeep} of ${totalTags} tagged bullets; a block would go bare. Enable only if \\maxbullets is not enough.
\\maxbullets{${MAX_BULLETS}}   % at most ${MAX_BULLETS} bullets per block, first ones win (longest block has ${longest}); \\maxbullets{0} shows all`;

const list = (st) => job.skills[st].map((s) => s.name).join(', ') || '—';
const committedNames = committed.map((s) => s.name);

const out = `% =================================================================
% ONE FILE PER APPLICATION. Not per role type.
% Generated by profile/tailor.mjs on ${todayStr()} from posting #${job.idx}. Edit freely; it is yours now.
%   1. rewrite the Summary below (two lines, their words)
%   2. ./build.sh ${slug}: if it is over one page, lower \\maxbullets or enable \\trimbullets, then cut a block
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
\\documentclass[10pt,a4paper]{article}
\\input{preamble}

\\begin{document}

\\input{content/header}

% ---- The only per-application prose. Rewrite it every time. -------
% Two lines max. Say what you are and what you want, in their words.
\\section{Summary}
TODO: two lines. Who you are for ${tex(job.company)}, for the \`\`${tex(job.title)}'' role.

% ---- What the posting asks for (skill ids). With \\trimbullets on, a tagged bullet prints only
% when one of these ids is on it; a block that keeps nothing drops its list. \\maxbullets{N} caps
% every block at its first N bullets. \\allbullets and \\maxbullets{0} before an \\input show that
% block in full again.
\\wanted{${[...wantedIds].join(',')}}
${trimLine}

% ---- Experience: newest first. Comment out what doesn't serve. ---
\\section{Experience}
${expLines.join('\n')}

% ---- Projects: three slots. Order is the argument you're making. -
\\section{Projects}
${projLines.join('\n')}

% ---- Skills: evidenced 'have' + everything this posting names, the posting's first in each row.
% Built from profile/skills.yml for this posting; the shared content/skills.tex is 'have' only.
\\section{Skills}
${skillLines.join('\n')}

\\input{content/education}

\\end{document}
`;

if (useCv) console.log(`using  ${path.join(cvRoot, 'applications', `${useCv}.tex`)} for ${slug}; no file written`);
else { writeFileSync(dst, out); console.log(`wrote  ${dst}`); }
console.log(`posting #${job.idx}: ${job.title} — ${job.company}  (coverage ${job.coverage}%)`);
console.log(`  have       ${list('have')}`);
console.log(`  learning   ${list('learning')}`);
console.log(`  not yet    ${list('not-yet')}`);
if (useCv) console.log(`  on that CV ${committed.map((s) => s.name).join(', ') || '—'} (of what you lack)${unlisted.length ? `; not on it: ${unlisted.map((s) => s.name).join(', ')}` : ''}`);
else console.log(`  bullets    \\trimbullets ${trimOn ? 'on' : 'off'}: ${totalKeep} of ${totalTags} tagged bullets answer this posting${trimOn ? '' : `; \\maxbullets{${MAX_BULLETS}} on instead`}`);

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
    created: before?.created ?? todayStr(), status: before?.status ?? 'drafted', interview: before?.interview ?? null, coverage: job.coverage,
    ...(before?.sent ? { sent: before.sent, pdf: before.pdf } : {}),
    ...(before?.note ? { note: before.note } : {}),
    ...(useCv && useCv !== slug ? { cv: useCv } : {}),
    have: job.skills.have.filter((s) => !s.unproven).map((s) => s.id),
    committed: committed.map((s) => s.id),
    ...(unlisted.length ? { unlisted: unlisted.map((s) => s.id) } : {}),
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
console.log(useCv ? `\nnext: read cv/out/${useCv}.pdf against this posting before it goes out (in cv/: ./build.sh ${useCv})` : `\nnext: write the Summary, then in cv/: ./build.sh ${slug}`);
if (!job.hasJd) console.log(`note: no full description for this posting — in jobscan run: node fetch-jd.mjs --ids ${job.idx}, then gaps.mjs, then re-run tailor with --force`);
