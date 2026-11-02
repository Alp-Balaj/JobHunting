#!/usr/bin/env node
/**
 * learn.mjs — turn a skill into a brian-brennt tier.
 *
 *   node learn.mjs kubernetes                 # 1. write the brief + skeleton pack, print what to do
 *   (write the pack: /learn kubernetes in Claude Code, or by hand against content/SCHEMA.md)
 *   node learn.mjs kubernetes --register      # 2. validate, add to packs.json, set tier (+ learning if not-yet)
 *
 * tailor.mjs calls step 1 automatically for every gap it puts on an application CV, so most of
 * the time you only run --register here after writing the pack.
 */
import { loadPipeline, loadSkills } from './lib/common.mjs';
import { writeSkeleton, registerPack, hasPack } from './lib/packs.mjs';

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!id) { console.error('usage: node learn.mjs <skill-id> [--register] [--level 1|2|3] [--force]'); process.exit(2); }

const pipeline = loadPipeline();
const skill = loadSkills().find((s) => s.id === id);
if (!skill) { console.error(`no skill ${id} in skills.yml. Add it there first (aliases are what gaps.mjs matches on).`); process.exit(1); }

if (flag('--register')) {
  const r = registerPack(pipeline, skill);
  process.stdout.write(r.output);
  if (!r.ok) { console.error('\npack does not validate; not registering.'); process.exit(1); }
  console.log(`registered gap-${skill.id}.json as tier ${r.tier}; skills.yml: ${skill.id} → ${r.state}`);
  console.log('Open brian-brennt (or `npm start` in Int-Prep): the tier is in the tree.');
  process.exit(0);
}

if (hasPack(pipeline, skill) && !flag('--force')) { console.log(`${skill.id} is already taught (tier ${skill.tier}). Nothing to do; --force writes a new skeleton anyway.`); process.exit(0); }
const { file, brief, created } = writeSkeleton(pipeline, skill, { level: opt('--level'), force: flag('--force') });
console.log(`${created ? 'wrote' : 'exists'} ${file}`);
console.log(`\nbrief: ${skill.name} (${skill.state}) — wanted by ${brief.postings}${brief.of ? ` of ${brief.of}` : ''} postings${brief.phrases.length ? `, phrased as: ${brief.phrases.join(', ')}` : ''}`);
for (const e of brief.examples) console.log(`  #${e.idx} ${e.title} — ${e.company}\n      ${e.url}`);
console.log(`\nnow write the pack (in Claude Code: /learn ${skill.id}), then: node learn.mjs ${skill.id} --register`);
