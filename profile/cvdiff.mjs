#!/usr/bin/env node
// Shows how far the application CVs in cv/applications/ differ, from what they print (no tokens, no TeX run).
//   node cvdiff.mjs                 table, similarity matrix, bullets unique to each CV
//   node cvdiff.mjs a b             side by side for two CVs (slugs)
//   --json    machine-readable output     --strict  exit 1 if a pair is near-identical (>= 85%)
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApplication } from './lib/cvparse.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cvRoot = path.resolve(here, '..', 'cv');
const appDir = path.join(cvRoot, 'applications');
const NEAR = 0.85;

const args = process.argv.slice(2);
const json = args.includes('--json');
const strict = args.includes('--strict');
const slugs = args.filter((a) => !a.startsWith('--'));
if (slugs.length !== 0 && slugs.length !== 2) {
  console.error('usage: node cvdiff.mjs [--json] [--strict] [a b]');
  process.exit(2);
}

const files = readdirSync(appDir).filter((f) => f.endsWith('.tex') && f !== '_template.tex').sort();
const apps = files.map((f) => parseApplication(path.join(appDir, f), cvRoot));
const bySlug = new Map(apps.map((a) => [a.slug, a]));

function printed(app) {
  return app.blocks.filter((b) => !b.commented).flatMap((b) => b.bullets.map((x) => ({ block: b.block, text: x.text })));
}
const bulletSet = (app) => new Set(printed(app).map((x) => x.text));
const skillSet = (app) => new Set(app.skillRows.flatMap((r) => r.items));

function jaccard(a, b) {
  const union = new Set([...a, ...b]);
  if (union.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / union.size;
}

function compare(a, b) {
  const bulletJ = jaccard(bulletSet(a), bulletSet(b));
  const skillJ = jaccard(skillSet(a), skillSet(b));
  const summarySame = a.summary === b.summary;
  const similarity = (bulletJ + skillJ + (summarySame ? 1 : 0)) / 3;
  const pa = printed(a); const pb = printed(b);
  const ta = new Set(pa.map((x) => x.text)); const tb = new Set(pb.map((x) => x.text));
  const wa = new Set(a.wanted); const wb = new Set(b.wanted);
  const blockNames = [...new Set([...a.blocks, ...b.blocks].filter((x) => !x.commented).map((x) => x.block))];
  const blocks = blockNames.map((name) => {
    const ba = a.blocks.find((x) => x.block === name && !x.commented);
    const bb = b.blocks.find((x) => x.block === name && !x.commented);
    const la = ba ? ba.bullets.map((x) => x.text) : [];
    const lb = bb ? bb.bullets.map((x) => x.text) : [];
    const sa = new Set(la); const sb = new Set(lb);
    const orderA = la.filter((t) => sb.has(t)); const orderB = lb.filter((t) => sa.has(t));
    return {
      block: name,
      kind: (ba || bb).kind,
      inA: !!ba, inB: !!bb,
      both: [...new Set(orderA)],
      onlyA: la.filter((t) => !sb.has(t)),
      onlyB: lb.filter((t) => !sa.has(t)),
      orderDiffers: orderA.length > 1 && orderA.join('\n') !== orderB.join('\n'),
    };
  }).filter((x) => x.both.length || x.onlyA.length || x.onlyB.length);
  const rowsA = new Map(a.skillRows.map((r) => [r.label, r.items]));
  const rowsB = new Map(b.skillRows.map((r) => [r.label, r.items]));
  const labels = [...new Set([...rowsA.keys(), ...rowsB.keys()])];
  const skillRows = labels.map((label) => {
    const ia = rowsA.get(label); const ib = rowsB.get(label);
    return { label, a: ia || null, b: ib || null, differs: !ia || !ib || ia.join('|') !== ib.join('|') };
  });
  return {
    a: a.slug, b: b.slug,
    similarity: Math.round(similarity * 1000) / 1000,
    bulletJaccard: Math.round(bulletJ * 1000) / 1000,
    skillJaccard: Math.round(skillJ * 1000) / 1000,
    summarySame,
    nearIdentical: similarity >= NEAR,
    headline: { a: a.headline, b: b.headline },
    summary: { a: a.summary, b: b.summary },
    wantedOnlyA: [...wa].filter((x) => !wb.has(x)),
    wantedOnlyB: [...wb].filter((x) => !wa.has(x)),
    blocks,
    skillRows,
    bulletsOnlyA: pa.filter((x) => !tb.has(x.text)).length,
    bulletsOnlyB: pb.filter((x) => !ta.has(x.text)).length,
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const short = (s, n = 60) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
const pad = (s, n) => String(s).padEnd(n);

function uniqueTo(app) {
  const others = new Set(apps.filter((o) => o !== app).flatMap((o) => printed(o).map((x) => x.text)));
  return printed(app).filter((x) => !others.has(x.text));
}

function tableMode() {
  const pairs = [];
  for (let i = 0; i < apps.length; i++) for (let j = i + 1; j < apps.length; j++) pairs.push(compare(apps[i], apps[j]));
  const rows = apps.map((app) => ({
    slug: app.slug,
    headline: app.headline,
    wanted: app.wanted.length,
    bullets: printed(app).length,
    firstSkillRow: app.skillRows[0] ? `${app.skillRows[0].label}: ${app.skillRows[0].items.join(', ')}` : '',
  }));
  const unique = Object.fromEntries(apps.map((app) => [app.slug, uniqueTo(app).map((x) => x.text)]));
  if (json) {
    console.log(JSON.stringify({
      applications: rows,
      pairs: pairs.map(({ a, b, similarity, bulletJaccard, skillJaccard, summarySame, nearIdentical }) => ({ a, b, similarity, bulletJaccard, skillJaccard, summarySame, nearIdentical })),
      unique,
    }, null, 2));
  } else {
    const w = Math.max(4, ...rows.map((r) => r.slug.length));
    console.log(`${pad('slug', w)}  ${pad('wanted', 6)} ${pad('bullets', 7)} headline / first skills row`);
    for (const r of rows) {
      console.log(`${pad(r.slug, w)}  ${pad(r.wanted, 6)} ${pad(r.bullets, 7)} ${short(r.headline || '(no headline)', 60)}`);
      if (r.firstSkillRow) console.log(`${' '.repeat(w + 16)}${short(r.firstSkillRow, 90)}`);
    }
    console.log('\nSimilarity (mean of bullet Jaccard, skill Jaccard, summary identical):');
    console.log(`${' '.repeat(w)}  ${rows.map((r) => pad(r.slug.slice(0, 10), 11)).join('')}`);
    for (const app of apps) {
      const cells = apps.map((o) => {
        if (o === app) return pad('-', 11);
        const p = pairs.find((x) => (x.a === app.slug && x.b === o.slug) || (x.a === o.slug && x.b === app.slug));
        return pad(pct(p.similarity), 11);
      });
      console.log(`${pad(app.slug, w)}  ${cells.join('')}`);
    }
    const flagged = pairs.filter((p) => p.nearIdentical);
    console.log('');
    if (!flagged.length) console.log(`No pair at or above ${pct(NEAR)}.`);
    for (const p of flagged) {
      console.log(`NEAR-IDENTICAL: ${p.a} vs ${p.b} (${pct(p.similarity)}; bullets ${pct(p.bulletJaccard)}, skills ${pct(p.skillJaccard)}, summary ${p.summarySame ? 'same' : 'differs'})`);
    }
    console.log('\nBullets printed only in one CV:');
    for (const app of apps) {
      const u = uniqueTo(app);
      console.log(`  ${app.slug}: ${u.length}`);
      for (const x of u) console.log(`    - [${x.block}] ${short(x.text)}`);
    }
  }
  if (strict && pairs.some((p) => p.nearIdentical)) process.exitCode = 1;
}

function detailMode(a, b) {
  const c = compare(a, b);
  if (json) {
    console.log(JSON.stringify(c, null, 2));
  } else {
    console.log(`${c.a} vs ${c.b}: similarity ${pct(c.similarity)} (bullets ${pct(c.bulletJaccard)}, skills ${pct(c.skillJaccard)}, summary ${c.summarySame ? 'identical' : 'differs'})`);
    console.log(`headline ${c.a}: ${a.headline}`);
    console.log(`headline ${c.b}: ${b.headline}`);
    console.log(`summary ${c.a}: ${a.summary}`);
    console.log(`summary ${c.b}: ${b.summary}`);
    console.log(`wanted only in ${c.a}: ${c.wantedOnlyA.join(', ') || '-'}`);
    console.log(`wanted only in ${c.b}: ${c.wantedOnlyB.join(', ') || '-'}`);
    console.log('\nBlocks:');
    for (const bl of c.blocks) {
      const note = !bl.inA ? ' (not in ' + c.a + ')' : !bl.inB ? ' (not in ' + c.b + ')' : '';
      console.log(`  ${bl.block}${note}`);
      console.log(`    both: ${bl.both.length}${bl.both.length > 1 ? (bl.orderDiffers ? ', order differs' : ', same order') : ''}`);
      for (const t of bl.both) console.log(`      = ${short(t)}`);
      console.log(`    only in ${c.a}: ${bl.onlyA.length}`);
      for (const t of bl.onlyA) console.log(`      < ${short(t)}`);
      console.log(`    only in ${c.b}: ${bl.onlyB.length}`);
      for (const t of bl.onlyB) console.log(`      > ${short(t)}`);
    }
    console.log('\nSkills rows:');
    for (const r of c.skillRows) {
      if (!r.differs) { console.log(`  ${r.label}: same`); continue; }
      console.log(`  ${r.label}: differs`);
      console.log(`    ${c.a}: ${r.a ? r.a.join(', ') : '(no row)'}`);
      console.log(`    ${c.b}: ${r.b ? r.b.join(', ') : '(no row)'}`);
    }
  }
  if (strict && c.nearIdentical) process.exitCode = 1;
}

if (slugs.length === 2) {
  const [a, b] = slugs.map((s) => bySlug.get(s));
  const missing = slugs.filter((s) => !bySlug.has(s));
  if (missing.length) {
    console.error(`no application CV named ${missing.join(', ')} (have: ${[...bySlug.keys()].join(', ')})`);
    process.exit(2);
  }
  detailMode(a, b);
} else {
  if (!apps.length || !existsSync(appDir)) { console.error('no application CVs found'); process.exit(2); }
  tableMode();
}
