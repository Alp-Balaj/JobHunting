#!/usr/bin/env node
/**
 * gaps.mjs — compare what postings ask for with what skills.yml says Alp has.
 *
 *   node gaps.mjs                 # all postings in jobscan/data/jobs.json (last `since_days`)
 *   node gaps.mjs --since 14      # only postings from the last 14 days
 *   node gaps.mjs --job 12        # one posting, by its row number in jobs.md
 *   node gaps.mjs --job stripe    # one posting, by substring of title/company/url
 *   node gaps.mjs --all           # keep title-only rows too (normally skipped as too thin)
 *   node gaps.mjs --push          # also copy out/today.json into brian-brennt/content/
 *
 * Writes out/gaps.json, out/gaps.md (per posting), out/backlog.md (what to
 * learn, ranked by how many postings want it) and out/today.json (the same
 * ranking in the shape brian-brennt shows on its home screen).
 *
 * Zero tokens. Pure string matching against the aliases in skills.yml. It will
 * miss a skill that a posting phrases unusually and it cannot tell "nice to
 * have" from "required" — that reading is the agent's job (see /apply).
 * Posting text is untrusted: it is matched, never executed or followed.
 */
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  OUT_DIR, loadPipeline, loadSkills, buildMatchers, detectSkills, loadJobs, postingText, urlKey,
  repoPath, hasEvidence, todayStr,
} from './lib/common.mjs';
import { readManifest, teaches, tierLabel } from './lib/packs.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

const pipeline = loadPipeline();
const knobs = { since_days: 45, min_requirements: 2, top_backlog: 25, ...(pipeline.gaps ?? {}) };
const sinceDays = opt('--since') !== undefined ? Number(opt('--since')) : knobs.since_days;
const jobSel = opt('--job');

const skills = loadSkills();
const byId = new Map(skills.map((s) => [s.id, s]));
const manifest = readManifest(pipeline);   // which tiers the game actually teaches; a tier id alone is not a pack
const matchers = buildMatchers(skills);
const { scan, jd } = loadJobs(pipeline);

const cutoff = sinceDays > 0 ? Date.now() - sinceDays * 86400000 : 0;
const rows = [];
scan.jobs.forEach((job, i) => {
  const idx = i + 1; // matches the # column in jobs.md
  if (jobSel !== undefined) {
    const n = Number(jobSel);
    const hay = `${job.title} ${job.company} ${job.url}`.toLowerCase();
    if (Number.isInteger(n) ? n !== idx : !hay.includes(String(jobSel).toLowerCase())) return;
  } else if (cutoff && job.postedAt && job.postedAt < cutoff) {
    return;
  }
  const jdDoc = jd.get(urlKey(job.url));
  const hasJd = Boolean(jdDoc?.text && jdDoc.text.length > 200) || Boolean(job.description && job.description.length > 200);
  const hits = detectSkills(postingText(job, jdDoc), matchers);
  const buckets = { have: [], learning: [], 'not-yet': [] };
  for (const { skill, terms } of hits.values()) {
    const unproven = skill.state === 'have' && !hasEvidence(skill);
    buckets[skill.state].push({ id: skill.id, name: unproven ? `${skill.name}?` : skill.name, terms: [...terms], unproven });
  }
  const total = hits.size;
  // A posting added by hand (jobscan/add-job.mjs) was chosen, not scanned: it is never dropped as too thin.
  if (!flag('--all') && jobSel === undefined && job.source !== 'manual' && total < knobs.min_requirements) return;
  // A `have` without evidence is not on the CV, so the employer cannot see it: weight it like `learning`.
  const proven = buckets.have.filter((s) => !s.unproven).length;
  const coverage = total ? (proven + 0.5 * (buckets.have.length - proven) + 0.5 * buckets.learning.length) / total : 0;
  rows.push({
    idx, title: job.title, company: job.company, location: job.location, url: job.url, source: job.source,
    postedAt: job.postedAt ? new Date(job.postedAt).toISOString().slice(0, 10) : null,
    hasJd, jdStatus: jdDoc?.status ?? null, requirements: total, coverage: Math.round(coverage * 100), skills: buckets,
  });
});

rows.sort((a, b) => b.coverage - a.coverage || b.requirements - a.requirements);

// ── aggregate: what the market wants that Alp does not have yet ─────────────
const agg = new Map();
for (const r of rows) {
  for (const state of ['learning', 'not-yet']) {
    for (const s of r.skills[state]) {
      const sk = byId.get(s.id);
      const cur = agg.get(s.id) ?? { id: s.id, name: s.name, state, tier: sk?.tier ?? null, hasPack: teaches(manifest, sk), postings: 0, examples: [] };
      cur.postings++;
      if (cur.examples.length < 3) cur.examples.push({ idx: r.idx, title: r.title, company: r.company, url: r.url });
      agg.set(s.id, cur);
    }
  }
}
const backlog = [...agg.values()].sort((a, b) => b.postings - a.postings || a.name.localeCompare(b.name));
const unconfirmed = skills.filter((s) => s.state === 'have' && !hasEvidence(s));

// ── write ───────────────────────────────────────────────────────────────────
mkdirSync(OUT_DIR, { recursive: true });
const generatedAt = new Date().toISOString();
const withJd = rows.filter((r) => r.hasJd).length;

writeFileSync(path.join(OUT_DIR, 'gaps.json'), JSON.stringify({ generatedAt, scannedAt: scan.scannedAt, sinceDays, postings: rows.length, withJd, jobs: rows, backlog }, null, 2));

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
const list = (arr) => arr.map((s) => s.name).join(', ') || '—';
let md = `# Gap report — ${generatedAt.slice(0, 16).replace('T', ' ')}\n\n`;
md += `${rows.length} postings (scan of ${String(scan.scannedAt).slice(0, 10)}, last ${sinceDays || 'all'} days), ${withJd} with a full description. `;
md += `Coverage = have + ½·learning over every skill the posting names; a "have" marked "?" has no evidence yet and counts as learning. Rows without a description are judged on the title alone — fetch them before trusting the number.\n\n`;
md += `| # | Role | Company | Cov. | Have | Learning | Not yet | JD |\n|---|------|---------|-----:|------|----------|---------|----|\n`;
for (const r of rows) {
  md += `| ${r.idx} | [${esc(r.title)}](${r.url}) | ${esc(r.company)} | ${r.coverage}% | ${esc(list(r.skills.have))} | ${esc(list(r.skills.learning))} | ${esc(list(r.skills['not-yet']))} | ${r.hasJd ? 'yes' : r.jdStatus ? `no (${r.jdStatus})` : 'no'} |\n`;
}
if (!withJd) md += `\nNo posting has a description yet. In jobscan run \`node fetch-jd.mjs --top 15\` (or \`--ids 3,7,12\`), then re-run this.\n`;
writeFileSync(path.join(OUT_DIR, 'gaps.md'), md);

let bl = `# Learning backlog — ${generatedAt.slice(0, 10)}\n\n`;
bl += `Skills the market asked for across ${rows.length} postings that are not \`have\` yet, ranked by how many postings named them. `;
bl += `Pick from the top. A skill becomes a brian-brennt tier with \`node learn.mjs <id>\` and reaches the CV with \`node promote.mjs <id> --to have --evidence <url>\`.\n\n`;
bl += `| Skill | id | State | Postings | Share | Tier | Example postings |\n|-------|----|-------|---------:|------:|------|------------------|\n`;
for (const b of backlog.slice(0, knobs.top_backlog)) {
  const ex = b.examples.map((e) => `[#${e.idx} ${esc(e.company)}](${e.url})`).join(', ');
  bl += `| ${esc(b.name)} | \`${b.id}\` | ${b.state} | ${b.postings} | ${rows.length ? Math.round((100 * b.postings) / rows.length) : 0}% | ${tierLabel(manifest, byId.get(b.id))} | ${ex} |\n`;
}
if (unconfirmed.length) {
  bl += `\n## Claimed, not evidenced\n\nThese are \`have\` in skills.yml but have no evidence, so they are **not rendered on the CV**. Add a cv block or URL under \`evidence\`, or demote them.\n\n`;
  for (const s of unconfirmed) bl += `- \`${s.id}\` ${s.name}${s.confirm ? ` — ${s.confirm}` : ''}\n`;
}
writeFileSync(path.join(OUT_DIR, 'backlog.md'), bl);

const today = {
  date: todayStr(), generatedAt, postings: rows.length,
  focus: backlog.slice(0, 8).map((b) => ({ id: b.id, name: b.name, state: b.state, tier: b.hasPack ? b.tier : null, hasPack: b.hasPack, postings: b.postings, share: rows.length ? Math.round((100 * b.postings) / rows.length) : 0 })),
};
writeFileSync(path.join(OUT_DIR, 'today.json'), JSON.stringify(today, null, 2));
if (flag('--push')) {
  const { publishFeed } = await import('./lib/brennt.mjs');
  const { buildTargets } = await import('./lib/applications.mjs');
  for (const dst of await publishFeed(pipeline, 'today.json', today)) console.log(`pushed  ${dst}`);
  for (const dst of await publishFeed(pipeline, 'targets.json', buildTargets(pipeline))) console.log(`pushed  ${dst}`);
}

// ── console summary ─────────────────────────────────────────────────────────
console.log(`gaps: ${rows.length} postings, ${withJd} with full description → out/gaps.md`);
console.log(`backlog: top ${Math.min(5, backlog.length)} of ${backlog.length}`);
for (const b of backlog.slice(0, 5)) console.log(`  ${String(b.postings).padStart(3)}  ${b.name} (${b.state}, ${b.hasPack ? `tier ${tierLabel(manifest, byId.get(b.id))}` : 'no pack'})`);
if (unconfirmed.length) console.log(`unconfirmed 'have' without evidence (not on CV): ${unconfirmed.map((s) => s.id).join(', ')}`);
