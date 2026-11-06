#!/usr/bin/env node
// Offline checks for the profile repo: skills.yml is well-formed, the matcher behaves, the CV rule holds.
//   node test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, allowed, hashes, subset, deletable, unbundle } from './lib/state.mjs';
import { wantedIds, attachCv, cvOf } from './lib/applications.mjs';
import { loadSkills, loadProfile, loadPipeline, buildMatchers, detectSkills, hasEvidence, repoPath, tex, urlKey, slugify, companyKey, inKosovo, skillRows, bulletTags, inSharedRow, inRowWhenWanted, CV_ROW_MAX, CV_ROW_OF } from './lib/common.mjs';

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
  // States are pinned: skills.yml is live data that tailor.mjs and promote.mjs move, and this tests the bucketing.
  const pinned = { aws: 'have', csharp: 'have', dotnet: 'have', kafka: 'have', postgres: 'have', terraform: 'learning', kubernetes: 'not-yet', observability: 'not-yet' };
  const hits = detectSkills(jd, buildMatchers(skills.map((s) => ({ ...s, state: pinned[s.id] ?? s.state }))));
  const by = (state) => [...hits.values()].filter((h) => h.skill.state === state).map((h) => h.skill.id).sort();
  assert.deepEqual(by('have'), ['aws', 'csharp', 'dotnet', 'kafka', 'postgres']);
  assert.deepEqual(by('learning'), ['terraform']);
  assert.deepEqual(by('not-yet'), ['kubernetes', 'observability']);
});

test('the CV rule: have + evidence only', () => {
  const onCv = skills.filter((s) => s.state === 'have' && hasEvidence(s) && inSharedRow(s)).map((s) => s.id);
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

test('skillRows: a row holds CV_ROW_MAX; wanted always print; what is left out is named', () => {
  const many = Array.from({ length: CV_ROW_MAX + 3 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, category: 'backend' }));
  const names = (row) => row.match(/\{Backend\}\{([^}]*)\}/)[1].split(', ');

  const [plain] = skillRows(many);
  assert.deepEqual(names(plain), many.slice(0, CV_ROW_MAX).map((s) => s.name), 'first CV_ROW_MAX in input order');
  assert.ok(plain.endsWith(`% left out, row holds ${CV_ROW_MAX}: S${CV_ROW_MAX}, S${CV_ROW_MAX + 1}, S${CV_ROW_MAX + 2}`), plain);

  const last = many.at(-1).id;
  const [tailored] = skillRows(many, { wantedIds: new Set([last]) });
  assert.equal(names(tailored)[0], many.at(-1).name, 'the wanted skill leads the row even though it was past the cap');
  assert.equal(names(tailored).length, CV_ROW_MAX);

  const allWanted = skillRows(many, { wantedIds: new Set(many.map((s) => s.id)) })[0];
  assert.equal(names(allWanted).length, many.length, 'a posting that names more than the cap still gets every one');
});

test('cv: wanted skills stay off the shared CV; no shared row is over the cap', () => {
  const have = skills.filter((s) => s.state === 'have' && hasEvidence(s));
  const onDemand = have.filter(inRowWhenWanted).map((s) => s.id);
  assert.ok(onDemand.includes('message-queues') && onDemand.includes('auth'));
  const shared = have.filter(inSharedRow);
  for (const id of onDemand) assert.ok(!shared.some((s) => s.id === id), `${id} is cv: wanted but is in the shared row`);
  for (const row of skillRows(shared)) assert.ok(!row.includes('left out'), `shared CV drops a skill, reorder or flag it in skills.yml: ${row}`);
  const perRow = {};
  for (const s of shared) { const r = CV_ROW_OF[s.category] ?? s.category; perRow[r] = (perRow[r] ?? 0) + 1; }
  for (const [r, n] of Object.entries(perRow)) assert.ok(n <= CV_ROW_MAX, `${r} row has ${n}`);
});

test('helpers: tex escaping, url key, slug', () => {
  assert.equal(tex('C# & .NET_core 100%'), 'C\\# \\& .NET\\_core 100\\%');
  assert.equal(tex('C\\#'), 'C\\#', 'already-escaped names pass through');
  assert.equal(urlKey('https://a.b/c').length, 16);
  assert.equal(slugify('Rockstardevelopers GmbH – Backend (m/w/d)'), 'rockstardevelopers-gmbh-backend-m-w-d');
});

test('sync: a file travels only when one side changed it since the two last agreed', () => {
  const local = { same: 'a', mine: 'b2', theirs: 'c', both: 'd2', never: 'e2', new: 'f' };
  const remote = { same: 'a', mine: 'b', theirs: 'c2', both: 'd3', never: 'e3', gone: 'g' };
  const base = { same: 'a', mine: 'b', theirs: 'c', both: 'd' };
  assert.deepEqual(compare(local, remote, base), {
    same: 'same', mine: 'local-changed', theirs: 'remote-changed', both: 'conflict', never: 'conflict', new: 'only-local', gone: 'only-remote',
  });
  assert.equal(compare({ x: '1' }, { x: '2' }).x, 'conflict', 'no record of the last sync: nothing says which copy is newer');
});

test('sync: the state set admits text and frozen sent PDFs, nothing that escapes it', () => {
  assert.ok(allowed('profile/skills.yml'));
  assert.ok(allowed('cv/applications/acme.tex'));
  assert.ok(allowed('cv/sent/acme-2026-11-05.pdf', 'binary'));
  assert.ok(!allowed('cv/sent/acme-2026-11-05.pdf'), 'a PDF is not text');
  assert.ok(!allowed('cv/out/acme.pdf', 'binary'), 'built PDFs are rebuilt, not copied');
  assert.ok(!allowed('cv/sent/../../profile/profile.yml'));
  assert.ok(!allowed('profile/profile.yml'), 'authored content moves with git');
  const b = { generatedAt: 'x', files: { 'profile/skills.yml': 'é' }, binary: { 'cv/sent/a-2026-11-05.pdf': 'JVBERg==' } };
  assert.deepEqual(Object.keys(hashes(b)).sort(), ['cv/sent/a-2026-11-05.pdf', 'profile/skills.yml']);
  assert.deepEqual(subset(b, ['cv/sent/a-2026-11-05.pdf']), { generatedAt: 'x', files: {}, binary: { 'cv/sent/a-2026-11-05.pdf': 'JVBERg==' } });
});

test('sync: a deleted application CV travels; anything else that is missing is sent, as before', () => {
  const cv = 'cv/applications/acme.tex';
  assert.equal(compare({}, { [cv]: 'a' }, { [cv]: 'a' })[cv], 'local-deleted');
  assert.equal(compare({ [cv]: 'a' }, {}, { [cv]: 'a' })[cv], 'remote-deleted');
  assert.equal(compare({}, { [cv]: 'a2' }, { [cv]: 'a' })[cv], 'only-remote', 'changed on the other side since: it comes back');
  assert.equal(compare({}, { [cv]: 'a' })[cv], 'only-remote', 'never agreed on: nothing says it was deleted');
  assert.equal(compare({}, { 'profile/skills.yml': 'a' }, { 'profile/skills.yml': 'a' })['profile/skills.yml'], 'only-remote');
  assert.ok(deletable(cv) && !deletable('cv/sent/acme-2026-11-05.pdf') && !deletable('cv/applications/x/y.tex'));
  assert.throws(() => unbundle({ files: {}, deleted: ['profile/skills.yml'] }), /refusing to delete/);
  assert.throws(() => unbundle({ files: {}, deleted: ['cv/applications/../../profile/x.tex'] }), /refusing to delete/);
});

test('companies: one key per employer, however a board spells it', () => {
  assert.equal(companyKey('Vexcash AG'), 'vexcash');
  assert.equal(companyKey('vexcash'), 'vexcash');
  assert.equal(companyKey('Foo GmbH & Co. KG'), 'foo');
  assert.equal(companyKey('Lemon.io'), 'lemon-io');
  assert.equal(companyKey('AG'), 'ag', 'a name that is only a legal form stays a name');
  assert.equal(companyKey(''), '');
});

test('the Kosovo mark: the country by name or code, the capital in any spelling; not a place that may be elsewhere', () => {
  for (const place of ['Prishtina, Kosovo', 'Kosovo', 'Pejë, Kosovo', 'Prishtinë', 'Prishtine', 'Pristina', 'Priština', 'Remote (Kosova)', 'Pristina, XK', 'XK']) assert.ok(inKosovo(place), place);
  for (const place of ['Kosovo or Albania', 'Remote', 'Europe', 'Tirana, Albania', 'Skopje, North Macedonia', 'Boston, MA', 'Luxkit, Poland', '', null, undefined]) assert.ok(!inKosovo(place), String(place));
});

test('a shared CV: the commitment is what that CV lists, the rest is unlisted', () => {
  assert.deepEqual(wantedIds('% \\wanted{csharp,dotnet}\n\\wanted{go, rag}\n'), ['go', 'rag'], 'the commented template line is not it');
  assert.deepEqual(wantedIds('no such line'), []);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  try {
    mkdirSync(path.join(dir, 'applications'));
    writeFileSync(path.join(dir, 'applications', 'acme.tex'), '\\wanted{csharp,go}\n');
    const pipeline = { paths: { cv: dir } };
    const a = { slug: 'acme-backend', committed: ['go', 'kafka'] };
    attachCv(pipeline, a, 'acme');
    assert.deepEqual([cvOf(a), a.committed, a.unlisted], ['acme', ['go'], ['kafka']]);
    attachCv(pipeline, a, null);
    assert.deepEqual([cvOf(a), a.committed, a.unlisted], [null, ['go'], ['kafka']], 'with no CV the record is left as it was');
    assert.throws(() => attachCv(pipeline, a, 'nope'), /no CV/);
    assert.equal(cvOf({ slug: 'own' }), 'own', 'an application goes out with its own file unless it says otherwise');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

console.log(`\n${fail.length ? '✖' : '▸'} ${pass} passed, ${fail.length} failed\n`);
process.exit(fail.length ? 1 : 0);
