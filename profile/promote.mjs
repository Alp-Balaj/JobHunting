#!/usr/bin/env node
/**
 * promote.mjs — move a skill between states, with the honesty rule enforced.
 *
 *   node promote.mjs kafka --to learning
 *   node promote.mjs kafka --to have --evidence https://github.com/you/kafka-outbox-demo
 *   node promote.mjs kafka --to have --evidence content/projects/outbox.tex --progress ~/Downloads/brian-brennt-progress-2026-11-20.json
 *   node promote.mjs kafka --to not-yet
 *
 * `--to have` needs:
 *   - at least one evidence entry (a cv block path relative to ../cv, or a URL), existing or given now
 *   - when the skill has a brian-brennt tier: a progress export (Settings → Export progress) in which
 *     that tier's hearing is beaten. `--skip-hearing` overrides, and says so in the file.
 * Afterwards it re-renders cv/content/skills.tex so the PDF and skills.yml cannot drift.
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, STATES, loadPipeline, loadSkills, repoPath, hasEvidence, todayStr } from './lib/common.mjs';
import { editSkill } from './lib/skills-edit.mjs';

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(n);
const opts = (n) => args.flatMap((a, i) => (a === n && args[i + 1] ? [args[i + 1]] : []));
const to = opts('--to')[0];
if (!id || !STATES.includes(to)) { console.error(`usage: node promote.mjs <skill-id> --to ${STATES.join('|')} [--evidence <path|url>]... [--progress <export.json>] [--skip-hearing]`); process.exit(2); }

const pipeline = loadPipeline();
const skill = loadSkills().find((s) => s.id === id);
if (!skill) { console.error(`no skill ${id} in skills.yml`); process.exit(1); }

const evidence = opts('--evidence');
const cvRoot = repoPath(pipeline, 'cv');
for (const e of evidence) {
  if (!/^https?:\/\//.test(e) && !existsSync(path.join(cvRoot, e))) { console.error(`evidence not found in cv repo: ${e}`); process.exit(1); }
}

const set = { state: to };
const unset = [];
if (to === 'have') {
  if (!hasEvidence(skill) && !evidence.length) {
    console.error(`refusing: ${id} → have needs evidence. Pass --evidence <cv block or URL>. The CV only lists what can be backed up.`);
    process.exit(1);
  }
  if (skill.tier) {
    const progressFile = opts('--progress')[0];
    if (progressFile) {
      const p = JSON.parse(readFileSync(progressFile, 'utf8'));
      const tier = (p.tiers || []).find((t) => t.id === skill.tier);
      if (!tier) { console.error(`progress export has no tier ${skill.tier}`); process.exit(1); }
      if (!tier.beaten) { console.error(`refusing: the ${tier.name} hearing is not beaten yet (${Math.round((tier.stable?.f ?? 0) * 100)}% stable). Beat it, export again, retry.`); process.exit(1); }
      console.log(`hearing ${skill.tier} beaten on ${tier.beatenAt ? new Date(tier.beatenAt).toISOString().slice(0, 10) : '?'} — ok`);
    } else if (flag('--skip-hearing')) {
      set.hearing = `"skipped ${todayStr()}"`;   // recorded in skills.yml so the shortcut is visible later
    } else {
      console.error(`refusing: ${id} has brian-brennt tier "${skill.tier}". Pass --progress <export.json> (Settings → Export progress) to prove the hearing is beaten, or --skip-hearing.`);
      process.exit(1);
    }
  }
  set.since = todayStr().slice(0, 7);
  unset.push('confirm');
}
if (to !== 'have') unset.push('since');

editSkill(id, { set, addEvidence: evidence, unset });
console.log(`skills.yml: ${id} ${skill.state} → ${to}${evidence.length ? `, evidence +${evidence.length}` : ''}`);

const r = spawnSync(process.execPath, [path.join(ROOT, 'render-skills.mjs')], { encoding: 'utf8' });
process.stdout.write(r.stdout); process.stderr.write(r.stderr);
if (to === 'have') console.log(`\nNow: rebuild the CV (cd ../cv && ./build.sh) and check it still fits one page.`);
