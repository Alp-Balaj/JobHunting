#!/usr/bin/env node
// Offline checks for the profile repo: skills.yml is well-formed, the matcher behaves, the CV rule holds.
//   node test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { loadSkills, loadProfile, loadPipeline, buildMatchers, detectSkills, hasEvidence, repoPath, tex, urlKey, slugify, skillRows, bulletTags } from './lib/common.mjs';

let pass = 0; const fail = [];
const test = (name, fn) => { try { fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail.push(name); console.log(`  ✖ ${name}\n      ${e.message}`); } };

const skills = loadSkills();
const matchers = buildMatchers(skills);
const ids = (text) => [...detectSkills(text, matchers).keys()].sort();

test('skills.yml loads, ids unique, every regex compiles', () => {
  assert.ok(skills.length > 40);
  for (const m of matchers) assert.ok(Array.isArray(m.res));
});

test('every `have` skill with evidence points at a file that exists in the cv repo (or a URL)', () => {
  const cv = repoPath(loadPipeline(), 'cv');
  const missing = [];
  for (const s of skills) {
    if (s.state !== 'have') continue;
    for (const e of s.evidence) if (!/^https?:\/\//.test(e) && !existsSync(path.join(cv, e))) missing.push(`${s.id}: ${e}`);
  }
  assert.deepEqual(missing, []);
});

test('profile.yml history and project blocks exist in the cv repo', () => {
  const cv = repoPath(loadPipeline(), 'cv'); const p = loadProfile();
  const missing = [...(p.history || []), ...(p.projects || [])].map((h) => h.block).filter((b) => b && !existsSync(path.join(cv, b)));
  assert.deepEqual(missing, []);
});

test('profile.yml skill references resolve to skills.yml ids', () => {
  const known = new Set(skills.map((s) => s.id)); const p = loadProfile();
  const bad = [...(p.history || []), ...(p.projects || [])].flatMap((h) => (h.skills || []).filter((id) => !known.has(id)));
  assert.deepEqual(bad, []);
});

test('aliases are word-bounded: go/Django, c#, .net, java/JavaScript', () => {
  assert.ok(!ids('We use Django and Goal-setting').includes('go'), 'Django/Goal must not hit go');
  assert.ok(ids('Backend in Go and Rust').includes('go'));
  assert.ok(ids('Backend in Go and Rust').includes('rust'));
  assert.ok(!ids('Ready to go for it').includes('go'), '"go for" is English, not Golang');
  assert.ok(ids('Strong C# and .NET Core').includes('csharp'));
  assert.ok(ids('Strong C# and .NET Core').includes('dotnet'));
  assert.ok(!ids('JavaScript and TypeScript only').includes('java'));
  assert.ok(ids('Java 21, Spring Boot').includes('java'));
  assert.ok(ids('REST APIs over HTTP').includes('rest'));
  assert.ok(!ids('and the rest of the team').includes('rest'), 'lowercase "rest" is not REST');
  assert.ok(ids('Node.js services').includes('nodejs'));
});

test('a realistic JD paragraph yields the expected buckets', () => {
  const jd = 'You will own services in C#/.NET on AWS (ECS, Lambda), provision with Terraform, run Kubernetes clusters and keep Postgres fast. Experience with Kafka and OpenTelemetry is a plus.';
  const hits = detectSkills(jd, matchers);
  const by = (state) => [...hits.values()].filter((h) => h.skill.state === state).map((h) => h.skill.id).sort();
  assert.deepEqual(by('have'), ['aws', 'csharp', 'dotnet', 'kafka', 'postgres']);
  assert.deepEqual(by('learning'), ['terraform']);
  assert.deepEqual(by('not-yet'), ['kubernetes', 'observability']);
});

test('the CV rule: have + evidence only', () => {
  const onCv = skills.filter((s) => s.state === 'have' && hasEvidence(s) && s.cv !== false).map((s) => s.id);
  assert.ok(onCv.includes('csharp') && onCv.includes('dotnet') && onCv.includes('angular'));
  for (const s of skills) if (s.state !== 'have') assert.ok(!onCv.includes(s.id), `${s.id} is ${s.state} but would render`);
  const unproven = skills.filter((s) => s.state === 'have' && !hasEvidence(s));
  for (const s of unproven) assert.ok(!onCv.includes(s.id), `${s.id} has no evidence but would render`);
});

test('every \\tb tag in cv/content resolves to a skills.yml id', () => {
  const cv = repoPath(loadPipeline(), 'cv'); const known = new Set(skills.map((s) => s.id));
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.tex') ? [path.join(d, e.name)] : []));
  const bad = []; let tagged = 0;
  for (const f of walk(path.join(cv, 'content'))) for (const tags of bulletTags(f)) { tagged++; for (const id of tags) if (!known.has(id)) bad.push(`${path.relative(cv, f)}: ${id}`); }
  assert.ok(tagged >= 8, 'experience and project bullets are tagged');
  assert.deepEqual(bad, []);
});

test('skillRows: wanted first in a row, Data folded into Backend, committed named in a comment', () => {
  const rows = skillRows([
    { id: 'csharp', name: 'C\\#', category: 'languages' },
    { id: 'go', name: 'Go', category: 'languages' },
    { id: 'dotnet', name: '.NET', category: 'backend' },
    { id: 'mongodb', name: 'MongoDB', category: 'data' },
  ], { wantedIds: new Set(['go', 'mongodb']), committedIds: new Set(['go']) });
  assert.deepEqual(rows, [
    '\\skillrow{Languages}{Go, C\\#}   % committed, learn before the interview: Go',
    '\\skillrow{Backend}{MongoDB, .NET}',
  ]);
});

test('helpers: tex escaping, url key, slug', () => {
  assert.equal(tex('C# & .NET_core 100%'), 'C\\# \\& .NET\\_core 100\\%');
  assert.equal(tex('C\\#'), 'C\\#', 'already-escaped names pass through');
  assert.equal(urlKey('https://a.b/c').length, 16);
  assert.equal(slugify('Rockstardevelopers GmbH – Backend (m/w/d)'), 'rockstardevelopers-gmbh-backend-m-w-d');
});

console.log(`\n${fail.length ? '✖' : '▸'} ${pass} passed, ${fail.length} failed\n`);
process.exit(fail.length ? 1 : 0);
