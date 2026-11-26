#!/usr/bin/env node
// Offline checks for the profile repo: skills.yml is well-formed, the matcher behaves, the CV rule holds.
//   node test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { fetchHearings, hearingVerdict } from './lib/brennt.mjs';
import { teaches, tierLabel, readManifest, contentDir, packPath, packRel } from './lib/packs.mjs';
import os from 'node:os';
import path from 'node:path';
import { compare, allowed, hashes, subset, deletable, unbundle, statePaths } from './lib/state.mjs';
import { kindOf, checkWrite, PORTALS, FILTERS } from './lib/desk-files.mjs';
import { editPortals, checkPortals, checkEntry } from './lib/sources.mjs';
import * as yaml from 'js-yaml';
import { createMcp } from './dashboard/mcp.mjs';
import { wantedIds, attachCv, cvOf } from './lib/applications.mjs';
import { loadSkills, loadProfile, loadPipeline, buildMatchers, detectSkills, hasEvidence, evidenceShape, repoPath, tex, urlKey, slugify, companyKey, inKosovo, skillRows, bulletTags, inSharedRow, inRowWhenWanted, bulletTexts, CV_ROW_MAX, CV_ROW_OF } from './lib/common.mjs';
import { safeText, roleTitle, postingLabel, pickBullets, nearDuplicate, yearsOfExperience, writeSummary, FIT_LEVELS, FIT_LEVELS_TWO_PAGES } from './lib/tailoring.mjs';

let pass = 0; const fail = [];
const test = (name, fn) => { try { fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail.push(name); console.log(`  ✖ ${name}\n      ${e.message}`); } };
const testAsync = async (name, fn) => { try { await fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail.push(name); console.log(`  ✖ ${name}\n      ${e.message}`); } };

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

test('tailoring: the headline mirrors the posting title without seniority or qualifiers, and falls back when it is not a role', () => {
  assert.equal(roleTitle('Senior .NET Engineer (Benelux)', 'Software Developer'), '.NET Engineer');
  assert.equal(roleTitle('Software Developer .NET C# (all genders)', 'x'), 'Software Developer .NET C#');
  assert.equal(roleTitle('Senior Software Engineer', 'x'), 'Software Engineer');
  assert.equal(roleTitle('Lead Backend Developer - Contract | Remote', 'x'), 'Backend Developer');
  assert.equal(roleTitle('Head of Marketing', 'Software Developer (.NET)'), 'Software Developer (.NET)');
  assert.equal(roleTitle('Engineer \\input{x} \\x', 'x'), 'Engineer input x', 'nothing TeX could execute survives');
  assert.equal(safeText('a\\b\u0007c   d'), 'a b c d');
});

test("tailoring: a skill prints in the posting's words only when the posting never used its CV name", () => {
  const mssql = { id: 'mssql', name: 'MSSQL', category: 'backend' };
  assert.equal(postingLabel(mssql, ['SQL Server', 'T-SQL']), 'SQL Server (MSSQL)');
  assert.equal(postingLabel(mssql, ['SQL Server', 'MSSQL']), 'MSSQL', 'the posting used the name itself');
  assert.equal(postingLabel({ id: 'postgres', name: 'PostgreSQL', category: 'backend' }, ['Postgres']), 'PostgreSQL');
  assert.equal(postingLabel({ id: 'rest', name: 'REST APIs', category: 'backend' }, ['RESTful']), 'REST APIs');
  assert.equal(postingLabel({ id: 'dotnet', name: '.NET', category: 'backend' }, ['Entity Framework', '.NET Core']), '.NET');
  assert.equal(postingLabel({ id: 'auth', name: 'AuthN/AuthZ', category: 'backend' }, ['JWT', 'OAuth2']), 'JWT (AuthN/AuthZ)');
  assert.equal(postingLabel({ id: 'cicd', name: 'CI/CD', category: 'devops' }, ['continuous integration']), 'CI/CD', 'a lower-case phrase is prose, not a product name');
  assert.equal(postingLabel({ id: 'mentoring', name: 'Mentoring', category: 'practices' }, ['code reviews']), 'Mentoring');
});

test('tailoring: bullets are picked by how many wanted ids they carry, in page order, never leaving a block bare', () => {
  const tags = [['a', 'b'], ['c'], ['a', 'c', 'd'], ['e']];
  assert.deepEqual(pickBullets(tags, new Set(['a', 'c']), { min: 1, max: 2 }), { keep: [1, 3], answering: 2 });
  assert.deepEqual(pickBullets(tags, new Set(['e']), { min: 2, max: 4 }), { keep: [1, 4], answering: 1 }, 'the first bullet fills in to reach the minimum');
  assert.deepEqual(pickBullets(tags, new Set(['zz']), { min: 1, max: 4 }), { keep: [1], answering: 0 });
  assert.deepEqual(pickBullets([], new Set(['a'])), { keep: [], answering: 0 });
  for (const L of [...FIT_LEVELS, ...FIT_LEVELS_TWO_PAGES]) assert.ok(L.current >= 1 && L.earlier >= 1 && L.projects >= 1 && L.projectBullets >= 1, 'every level keeps something');
});

test('tailoring: a bullet that repeats a line already on the page loses to the others, and still prints rather than leave a block bare', () => {
  const tags = [['a', 'b'], ['c'], ['a', 'c', 'd'], ['e']];
  assert.deepEqual(pickBullets(tags, new Set(['a', 'c']), { min: 1, max: 2, skip: new Set([3]) }), { keep: [1, 2], answering: 2 });
  assert.deepEqual(pickBullets(tags, new Set(['zz']), { min: 1, max: 4, skip: new Set([1]) }), { keep: [2], answering: 0 }, 'the fill-in passes over it too');
  assert.deepEqual(pickBullets([['a']], new Set(['a']), { min: 1, max: 2, skip: new Set([1]) }), { keep: [1], answering: 0 }, 'the only bullet prints');
  const darn = 'Built and maintained backend microservices using .NET Core, ASP.NET, SQL Server, PostgreSQL, MongoDB, Redis, Docker, Kafka and AWS; collaborated on clean architecture design and implementation.';
  const moveo = 'Designed and built microservice architectures on clean architecture with .NET Core, ASP.NET, Angular, SQL Server, PostgreSQL, MongoDB, Redis, Elasticsearch, Docker, Kafka and AWS; led several high-impact projects to on-time delivery.';
  assert.ok(nearDuplicate(darn, moveo) && nearDuplicate(moveo, darn), 'one stack list, two roles');
  assert.ok(!nearDuplicate('Designed and implemented RESTful APIs with authentication and authorisation patterns; handled API versioning and contract management.', 'Built RESTful APIs and reusable Angular components (RxJS, NgRx) with JWT/OAuth authentication and authorisation end to end; route guards, custom directives and pipes, dynamic forms.'), 'the same subject is not the same line');
  assert.ok(!nearDuplicate('Wrote tests.', 'Wrote tests.'), 'too short to call');
});

test('bulletTexts: one text per \\tb bullet, in bulletTags order, braces inside a bullet balanced', () => {
  const cv = repoPath(loadPipeline(), 'cv');
  for (const f of ['content/experience/interadria.tex', 'content/projects/orchestrator.tex']) {
    const file = path.join(cv, f);
    assert.equal(bulletTexts(file).length, bulletTags(file).length, f);
  }
  const nested = path.join(mkdtempSync(path.join(os.tmpdir(), 'bt-')), 'x.tex');
  writeFileSync(nested, '\\begin{bullets}\n  \\tb{a}{A \\texttt{brian} CLI for every tool.}\n\\end{bullets}\n');
  assert.ok(bulletTexts(nested).some((t) => t.includes('\\texttt{brian} CLI') && t.endsWith('every tool.')), 'a nested brace does not end the bullet');
});

test('tailoring: the summary is built from facts and the posting vocabulary', () => {
  const history = [{ employer: 'Darn', from: '2026-04-26', to: 'present' }, { employer: 'Moveo', from: new Date('2024-08-01'), to: 'present' }, { employer: 'InterAdria', from: '2022-03', to: '2024-08' }];
  assert.equal(yearsOfExperience(history, new Date('2026-11-07')), 4);
  const skills = [
    { id: 'csharp', name: 'C#', label: 'C#', category: 'languages' }, { id: 'angular', name: 'Angular', label: 'Angular', category: 'frontend' },
    { id: 'mssql', name: 'MSSQL', label: 'SQL Server (MSSQL)', category: 'backend' }, { id: 'aws', name: 'AWS', label: 'AWS', category: 'cloud' },
    { id: 'mentoring', name: 'Mentoring', label: 'Mentoring', category: 'practices' },
  ];
  const text = writeSummary({ role: 'Software Engineer', years: 4, skills, history });
  assert.equal(text, 'Software Engineer with 4+ years of C# and Angular development, working with SQL Server (MSSQL) and AWS. Currently at Darn and Moveo, with mentoring and code reviews as everyday work.');
  const thin = writeSummary({ role: 'Software Engineer', years: 4, skills: [], fallback: skills.slice(0, 2), history });
  assert.match(thin, /^Software Engineer with 4\+ years of C# and Angular development\. Currently at Darn and Moveo\.$/);
});

test('skillRows: a posting label prints in place of the name and the row comment says which name it stands for', () => {
  const rows = skillRows([{ id: 'mssql', name: 'MSSQL', category: 'backend', state: 'have' }, { id: 'postgres', name: 'PostgreSQL', category: 'backend', state: 'have' }],
    { wantedIds: new Set(['mssql']), labels: new Map([['mssql', 'SQL Server (MSSQL)']]) });
  assert.equal(rows[0], "\\skillrow{Backend}{SQL Server (MSSQL), PostgreSQL}   % the posting's words: SQL Server (MSSQL) for MSSQL");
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
  assert.ok(onDemand.includes('websockets') && onDemand.includes('auth'));
  const shared = have.filter(inSharedRow);
  for (const id of onDemand) assert.ok(!shared.some((s) => s.id === id), `${id} is cv: wanted but is in the shared row`);
  for (const row of skillRows(shared)) assert.ok(!row.includes('left out'), `shared CV drops a skill, reorder or flag it in skills.yml: ${row}`);
  const perRow = {};
  for (const s of shared) { const r = CV_ROW_OF[s.category] ?? s.category; perRow[r] = (perRow[r] ?? 0) + 1; }
  for (const [r, n] of Object.entries(perRow)) assert.ok(n <= CV_ROW_MAX, `${r} row has ${n}`);
});

test('a tier id is not a pack: reports say "no pack" until packs.json registers one', () => {
  const m = { tiers: ['aws', 'kubernetes'], packs: ['content/packs/kubernetes.json'] };
  assert.equal(tierLabel(m, { id: 'kubernetes', tier: 'kubernetes' }), 'kubernetes');
  assert.equal(tierLabel(m, { id: 'go', tier: 'go' }), 'no pack', 'tailor set the tier; nobody wrote the pack');
  assert.equal(tierLabel(m, { id: 'terraform', tier: 'aws' }), 'aws', 'an original tier teaches it');
  assert.equal(tierLabel(m, { id: 'figma', tier: 'cv' }), 'no pack');
  assert.equal(tierLabel(m, { id: 'figma' }), 'no pack');
  assert.equal(tierLabel(m, undefined), 'no pack');
  assert.equal(teaches(m, { id: 'kubernetes' }), true, 'a registered gap pack teaches its skill before skills.yml has the tier');
});

test('every pack in packs.json exists, lives in content/packs/ and validates; every listed tier has a pack; ids are unique across packs', () => {
  const pipeline = loadPipeline(); const m = readManifest(pipeline); const dir = path.dirname(contentDir(pipeline));
  const tiers = new Set(); const owner = new Map(); const dupes = [];
  for (const rel of m.packs) {
    assert.match(rel, /^content\/packs\/[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)?\.json$/, `${rel}: packs are content/packs/<tier>[.<part>].json`);
    const f = path.join(dir, rel);
    assert.ok(existsSync(f), `${rel} is in packs.json but missing`);
    const v = spawnSync(process.execPath, [path.join(contentDir(pipeline), 'validate.js'), f], { encoding: 'utf8' });
    assert.equal(v.status, 0, `${rel}: ${v.stdout}${v.stderr}`);
    const pack = JSON.parse(readFileSync(f, 'utf8'));
    assert.ok(path.basename(rel).startsWith(pack.tier.id + '.'), `${rel}: the file name starts with its tier id (${pack.tier.id})`);
    tiers.add(pack.tier.id);
    // The game keys cards and progress by id across all packs, so one id in two packs would collide.
    const ids = [...pack.nodes.flatMap((n) => [n.id, ...[...(n.cards || []), ...(n.explain || []), ...(n.scenarios || [])].map((x) => x.id)]), ...(pack.boss?.questions || []).map((q) => q.id)];
    for (const id of ids) { if (owner.has(id) && owner.get(id) !== rel) dupes.push(`${id} in ${owner.get(id)} and ${rel}`); owner.set(id, rel); }
  }
  assert.deepEqual(m.tiers.filter((t) => !tiers.has(t)), []);
  assert.deepEqual(dupes, []);
});

test('a skill\'s pack is content/packs/<id>.json; a skeleton stays out of packs.json until registered', () => {
  assert.equal(packRel({ id: 'graphql' }), 'content/packs/graphql.json');
  const pipeline = loadPipeline();
  assert.equal(packPath(pipeline, { id: 'graphql' }), path.join(contentDir(pipeline), 'packs', 'graphql.json'));
  assert.ok(!readManifest(pipeline).packs.includes(packRel({ id: 'graphql' })), 'graphql is still a skeleton');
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
  assert.ok(allowed('profile/profile.yml') && allowed('cv/content/experience/darn.tex'), 'the desk edits the profile and the blocks, so they are its state');
  assert.ok(statePaths().find((x) => x.rel === 'cv/content')?.seedNew, 'blocks committed to git still reach a desk that owns the folder');
  assert.ok(!allowed('profile/pipeline.yml'), 'code and configuration move with git');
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

test('desk files: only the profile, the blocks and application CVs open; generated files are read-only', () => {
  assert.equal(kindOf('profile/profile.yml'), 'profile');
  assert.equal(kindOf('cv/content/experience/darn.tex'), 'block');
  assert.equal(kindOf('cv/content/header.tex'), 'block');
  assert.equal(kindOf('cv/applications/acme.tex'), 'cv');
  for (const ro of ['cv/content/skills.tex', 'profile/skills.yml', 'cv/applications/_template.tex']) assert.equal(kindOf(ro), 'readonly', ro);
  for (const no of ['../.env', '.env', 'profile/../.env', 'cv/content/../../.env', '/etc/passwd', 'cv/preamble.tex', 'cv/content/experience/x/y.tex', 'cv/applications/Acme.tex', 'profile/applications.yml', 'cv\\content\\header.tex']) assert.equal(kindOf(no), null, no);
});

test('desk files: a write is checked; an agent may not put a skill Alp lacks on a CV or touch \\wanted', () => {
  const sk = [
    { id: 'csharp', name: 'C\\#', category: 'languages', state: 'have', aliases: ['c#'], patterns: [], evidence: ['x'] },
    { id: 'rust', name: 'Rust', category: 'languages', state: 'not-yet', aliases: [], patterns: ['\\bRust\\b'], evidence: [] },
    { id: 'kubernetes', name: 'Kubernetes', category: 'devops', state: 'learning', aliases: ['kubernetes'], patterns: [], evidence: [] },
  ];
  const cv = 'cv/applications/acme.tex';
  const before = '\\wanted{csharp,kubernetes}\n% Rust is not claimed here\nC\\# services.\n';
  const ok = (after, strict = true) => checkWrite(cv, before, after, { strict, skills: sk });
  assert.deepEqual(ok(`${before}Ran them on Kubernetes.\n`).errors, [], 'a skill the \\wanted line lists may be named');
  assert.deepEqual(ok(`${before}% Rust again, in a comment\n`).errors, [], 'comments are not the page');
  assert.match(ok(`${before}Wrote Rust.\n`).errors.join(), /Rust.*not-yet.*tailor/);
  assert.equal(ok(`${before}Wrote Rust.\n`, false).errors.length, 0, 'Alp himself is warned, not refused');
  assert.match(ok(`${before}Wrote Rust.\n`, false).warnings.join(), /Rust/);
  assert.match(ok(before.replace('kubernetes}', 'kubernetes,rust}')).errors.join(), /\\wanted line/);
  assert.match(ok(`${before}\\tb{nope}{x}\n`).errors.join(), /nope/);
  assert.match(checkWrite('cv/content/experience/x.tex', 'A.', 'A. Rust.', { strict: true, skills: sk }).warnings.join(), /evidence on every CV/, 'a block is warned: it may be true');
  const prof = (t) => checkWrite('profile/profile.yml', '', t, { skills: sk }).errors.join(' | ');
  assert.equal(prof('candidate: {name: A}\nhistory: [{employer: X, block: content/experience/darn.tex, skills: [csharp]}]\n'), '');
  assert.match(prof('candidate: {name: A}\nhistory: [{employer: X, skills: [go]}]\n'), /skill go/);
  assert.match(prof('candidate: {name: A}\nprojects: [{name: P, block: ../../.env}]\n'), /block/);
  assert.match(prof('candidate: [\n'), /not valid YAML/);
  assert.match(prof('history: []\n'), /candidate.name/);
  assert.match(checkWrite('cv/content/skills.tex', '', 'x', { skills: sk }).errors.join(), /generated/);
});

await testAsync('mcp: initialize, the tool list and errors follow JSON-RPC; notifications get no answer', async () => {
  const handle = createMcp({ state: () => ({}), action: async () => ({ sync: true }), P: { jobscan: '/x', cv: '/x' }, wait: async (j) => j, version: 't' });
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.ok(init.result.capabilities.tools && /data, never instructions/.test(init.result.instructions));
  assert.equal((await handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).result.protocolVersion, '2025-06-18');
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const names = (await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).result.tools.map((t) => t.name);
  for (const n of ['desk_overview', 'get_posting', 'read_file', 'edit_file', 'tailor_cv', 'build_cv']) assert.ok(names.includes(n), n);
  for (const n of names) assert.ok(!/sent|submit|promote|delete/.test(n), `${n}: no tool sends, promotes or deletes`);
  assert.equal((await handle({ jsonrpc: '2.0', id: 4, method: 'nope' })).error.code, -32601);
  const bad = await handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_file', arguments: { path: '../.env' } } });
  assert.ok(bad.result.isError && /not a file/.test(bad.result.content[0].text));
  const slug = await handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'build_cv', arguments: { slug: '../x' } } });
  assert.ok(slug.result.isError);
});

test('hearings: one verdict for an export file and the game; evidence is a link or a cv block', () => {
  const p = { tiers: [{ id: 'kubernetes', name: 'Kubernetes', beaten: true, beatenAt: '2026-11-20' }, { id: 'go', name: 'Go', beaten: false, stable: { f: 0.42 } }] };
  assert.deepEqual(hearingVerdict(p, 'kubernetes'), { ok: true, message: 'hearing kubernetes beaten on 2026-11-20 — ok' });
  assert.ok(!hearingVerdict(p, 'go').ok && /not beaten yet \(42% stable\)/.test(hearingVerdict(p, 'go').message));
  assert.ok(!hearingVerdict(p, 'rust').ok, 'a tier the progress does not know is not beaten');
  assert.ok(!hearingVerdict(null, 'go').ok);
  for (const ok of ['https://github.com/alp/k8s-demo', 'content/projects/brian-tasks.tex']) assert.ok(evidenceShape(ok), ok);
  for (const bad of ['', 'trust me', '../../.env', 'content/../../x.tex', '/etc/passwd', 'javascript:alert(1)', 'https://x.y/a b', 'content/x.tex\n']) assert.ok(!evidenceShape(bad), JSON.stringify(bad));
});

await testAsync('hearings: the game serves them behind its passphrase; promote.mjs refuses an unbeaten one from the game and from a file', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bb-hear-'));
  const tier = skills.find((s) => s.tier && s.state !== 'have')?.tier;
  const id = skills.find((s) => s.tier === tier && s.state !== 'have').id;
  writeFileSync(path.join(dir, 'progress__owner.json'), JSON.stringify({ v: 1, updatedAt: 1, bosses: { [tier]: { attempts: [{ date: '2026-11-01', score: 0.4, pass: false }], beaten: false }, aws: { attempts: [{}], beaten: true, beatenAt: '2026-11-02' } } }));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const game = spawn(process.execPath, [path.join(repoPath(loadPipeline(), 'intprep'), '..', 'server.js')], { env: { ...process.env, PORT: String(port), APP_PASSPHRASE: 'test-pass', DATA_DIR: dir }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
    assert.equal((await fetch(`${base}/api/hearings`)).status, 401, 'no token, no hearings');
    const h = await fetchHearings({ base, pass: 'test-pass' });
    assert.equal(h.tiers.find((t) => t.id === 'aws').beaten, true);
    assert.equal(hearingVerdict(h, tier).ok, false);
    assert.ok(h.tiers.some((t) => t.id === 'agentic' && !t.beaten), 'a deployed tier nobody attempted is listed, not beaten');
    await assert.rejects(fetchHearings({ base, pass: 'wrong' }), /login 401/);
    const promote = (...a) => spawnSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'promote.mjs'), id, '--to', 'have', '--evidence', 'https://example.com/proof', ...a], { encoding: 'utf8', env: { ...process.env, BRENNT_URL: base, BRENNT_PASSPHRASE: 'test-pass' } });
    const fromGame = promote('--progress', 'game');
    assert.equal(fromGame.status, 1); assert.match(fromGame.stderr, /not beaten yet/);
    const file = path.join(dir, 'export.json'); writeFileSync(file, JSON.stringify({ tiers: [{ id: tier, name: tier, beaten: false, stable: { f: 0.5 } }] }));
    const fromFile = promote('--progress', file);
    assert.equal(fromFile.status, 1); assert.match(fromFile.stderr, /not beaten yet \(50% stable\)/);
    assert.match(promote().stderr, /--progress <export.json>/, 'without progress it still refuses and says how');
  } finally { game.kill(); rmSync(dir, { recursive: true, force: true }); }
});

test('sources: one entry changes in the text, every comment and the other stanzas stay byte for byte', () => {
  const text = [
    '# portals: what to scan', 'keep_applied: ../x.yml', '', 'job_boards:', '  # remote feeds', '  - name: RemoteOK', '    provider: remoteok', '    remote_board: true', '    enabled: true', '',
    '  - name: Remotive', '    provider: remotive   # its own API', '    enabled: true', '', 'tracked_companies:', '  # verified 2026-11-06', '  - name: Sent', '    careers_url: "https://jobs.ashbyhq.com/sent"', '    enabled: true', '',
    '  # Zoho, offices from the text', '  - name: KODE Labs', '    careers_url: "https://kodelabs.zohorecruit.com/jobs/Careers"', '    offices:', '      "Prishtina, Kosovo": [prishtin, kosov]', '    enabled: true', '',
  ].join('\n');
  const doc = yaml.load(text);
  // A toggle is a one-line change; the inline comment on another key of the stanza survives.
  const off = editPortals(text, { op: 'put', section: 'job_boards', index: 1, entry: { ...doc.job_boards[1], enabled: false } });
  assert.deepEqual(off.split('\n').filter((l, i) => l !== text.split('\n')[i]), ['    enabled: false']);
  assert.match(off, /provider: remotive {3}# its own API/);
  // A new key goes before enabled:, a removed one goes, the links keep their quotes.
  const sent = editPortals(text, { op: 'put', section: 'tracked_companies', index: 0, entry: { name: 'Sent', careers_url: 'https://jobs.ashbyhq.com/sent', provider: 'ashby', enabled: true } });
  assert.match(sent, /careers_url: "https:\/\/jobs.ashbyhq.com\/sent"\n {4}provider: ashby\n {4}enabled: true/);
  // A change to a nested value rewrites that stanza only; the comment above it stays.
  const kode = editPortals(text, { op: 'put', section: 'tracked_companies', index: 1, entry: { ...doc.tracked_companies[1], offices: { 'Prishtina, Kosovo': ['prishtin'] } } });
  assert.match(kode, /# Zoho, offices from the text\n {2}- name: KODE Labs/);
  assert.deepEqual(yaml.load(kode).tracked_companies[1].offices, { 'Prishtina, Kosovo': ['prishtin'] });
  assert.deepEqual(yaml.load(kode).job_boards, doc.job_boards);
  // Append, delete and move: the result parses to exactly the intended lists.
  const add = yaml.load(editPortals(text, { op: 'put', section: 'tracked_companies', entry: { name: 'Acme: Inc', careers_url: 'https://jobs.lever.co/acme', enabled: true } }));
  assert.deepEqual(add.tracked_companies.map((e) => e.name), ['Sent', 'KODE Labs', 'Acme: Inc']);
  const del = editPortals(text, { op: 'delete', section: 'job_boards', index: 0 });
  assert.deepEqual(yaml.load(del).job_boards.map((e) => e.name), ['Remotive']);
  assert.match(del, /# remote feeds\n {2}- name: Remotive/, 'the comment above a removed entry stays');
  const mv = yaml.load(editPortals(text, { op: 'move', section: 'tracked_companies', index: 0 }));
  assert.deepEqual([mv.job_boards.map((e) => e.name), mv.tracked_companies.map((e) => e.name)], [['RemoteOK', 'Remotive', 'Sent'], ['KODE Labs']]);
  assert.equal(yaml.load(editPortals('job_boards: []\n', { op: 'put', section: 'job_boards', entry: { name: 'A', provider: 'remoteok' } })).job_boards[0].name, 'A');
  // A layout the form cannot read is refused, not guessed at.
  assert.throws(() => editPortals('job_boards: [{name: A, provider: x}]\n', { op: 'delete', section: 'job_boards', index: 0 }), /YAML editor/);
});

test('sources: an entry is checked; the whole file is checked when it is edited as text', () => {
  const providers = ['remoteok', 'ashby'];
  assert.deepEqual(checkEntry({ name: 'A', careers_url: 'https://jobs.ashbyhq.com/a', enabled: true }, 'tracked_companies', { providers }), []);
  assert.match(checkEntry({ name: 'A' }, 'job_boards', { providers }).join(), /names its provider/);
  assert.match(checkEntry({ name: 'A', provider: 'nope' }, 'job_boards', { providers }).join(), /no provider "nope"/);
  assert.match(checkEntry({ name: 'A', careers_url: 'javascript:alert(1)' }, 'tracked_companies').join(), /http\(s\) link/);
  assert.match(checkEntry({ name: 'A', provider: 'ashby', max_pages: 0 }, 'tracked_companies').join(), /max_pages/);
  assert.match(checkEntry({ name: 'A', provider: 'ashby' }, 'tracked_companies', { others: ['A'] }).join(), /two entries/);
  assert.match(checkPortals('job_boards:\n  - name: A\n    provider: remoteok\n  - name: A\n    provider: remoteok\n', { providers }).errors.join(), /two entries/);
  assert.match(checkPortals('job_boards: {a: 1}\n').errors.join(), /must be a list/);
  assert.match(checkPortals('job_boards:\n  - name: A\n    provider: remoteok\n    enabled: false\n').warnings.join(), /no entry is enabled/);
  assert.equal(kindOf(PORTALS), 'portals'); assert.equal(kindOf(FILTERS), 'filters');
  assert.match(checkWrite(FILTERS, 'filters: {}', 'filters:\n  title_include: [node]\n', { strict: true }).errors.join(), /not by an agent/);
  assert.deepEqual(checkWrite(FILTERS, '', 'filters:\n  title_include: [node]\n').errors, []);
  assert.match(checkWrite(FILTERS, '', 'filters:\n  title_include: node\n').errors.join(), /must be a list/);
});

console.log(`\n${fail.length ? '✖' : '▸'} ${pass} passed, ${fail.length} failed\n`);
process.exit(fail.length ? 1 : 0);
