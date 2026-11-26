// tests-filter.mjs — title filters and stack scoring, against the real lists in config/profile.yml.
//   node --test tests-filter.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { makeKeep, titleMatches, titleExcludes } from './lib/filter.mjs';
import { scoreFit, stampScore } from './lib/fit.mjs';

const profile = yaml.load(readFileSync(new URL('./config/profile.yml', import.meta.url), 'utf8'));
const F = profile.filters;
const keep = makeKeep(F);
const excludes = (title) => titleExcludes(title, F.title_exclude);
const remote = (title, extra = {}) => ({ title, location: 'Remote', description: '', ...extra });

test('misfire: "staff engineer" no longer hides Staff Software Engineer, and "intern" leaves International alone', () => {
  assert.equal(excludes('Staff Software Engineer'), true);
  assert.equal(excludes('International Business Systems Engineer'), false);
  assert.notEqual(keep(remote('International Business Systems Engineer')), 'title_exclude');
  assert.equal(keep(remote('Backend Intern')), 'title_exclude');
});

test('title_exclude catches each seniority, internship and non-engineering role', () => {
  const titles = [
    'Junior Software Engineer', 'Associate Software Engineer', 'Backend Intern', 'Software Engineering Internship',
    'Backend Trainer', 'Agile Coach', 'Software Distributor', 'Developer Advocate', 'Developer Relations Engineer',
    'Staff Software Engineer', 'Principal Backend Engineer', 'Tech Lead', 'Team Lead Backend Developer',
    'Lead Developer', 'Head of Engineering', 'Backend Director',
  ];
  for (const t of titles) {
    assert.equal(excludes(t), true, `titleExcludes: ${t}`);
    assert.equal(keep(remote(`${t} - Backend`)), 'title_exclude', `keep: ${t}`);
  }
});

test('plurals and German compounds still match', () => {
  assert.equal(keep(remote('Backend Interns')), 'title_exclude');
  assert.equal(keep(remote('Backend Coaches')), 'title_exclude');
  assert.equal(keep(remote('Teamleitung Softwareentwicklung')), 'title_exclude');
  assert.equal(keep(remote('Praktikantin Backend Entwicklung')), 'title_exclude');
  assert.equal(keep(remote('Werkstudent Softwareentwicklung')), 'title_exclude');
});

test('whole-word lead and head do not hit Leading or Ahead', () => {
  assert.equal(excludes('Leading Backend Engineer'), false);
  assert.equal(excludes('Headless CMS Engineer'), false);
});

test('Senior roles stay eligible', () => {
  assert.equal(keep(remote('Senior Software Engineer')), null);
  assert.equal(keep(remote('Senior Backend Developer')), null);
});

test('title_include still matches plurals and substrings', () => {
  assert.equal(keep(remote('Backend Engineers')), null);
  assert.equal(keep(remote('Softwareentwickler (m/w/d)')), null);
  assert.equal(titleMatches('Full-Stack Developers', F.title_include), true);
  assert.equal(titleMatches('Capital Markets Engineer', ['api']), false);
});

test('low-fit niches are tagged, not excluded', () => {
  const cases = [
    ['Microsoft Dynamics 365 Developer', 'low-fit:dynamics'],
    ['SAP ABAP Consultant', 'low-fit:sap'],
    ['Power BI Developer', 'low-fit:power-bi'],
    ['Business Central Developer', 'low-fit:business-central'],
    ['Magento Developer', 'low-fit:magento'],
    ['Embedded Firmware Engineer', 'low-fit:embedded'],
    ['iOS Developer', 'low-fit:mobile-native'],
    ['Golang Developer', 'low-fit:go-only'],
    ['Go Engineer', 'low-fit:go-only'],
  ];
  for (const [title, tag] of cases) {
    const r = scoreFit({ title, description: '' });
    assert.ok(r.signals.includes(tag), `${title} -> ${r.signals}`);
    assert.equal(r.lowFit, true);
    assert.equal(keep(remote(title)) === 'title_exclude', false, `${title} is kept, not excluded`);
  }
});

test('Go-dominated description is low-fit only without the home stack', () => {
  const goText = 'We write our services in Go. Golang microservices, Go developers pair daily. Go is our language.';
  assert.ok(scoreFit({ title: 'Backend Engineer', description: goText }).signals.includes('low-fit:go-only'));
  assert.equal(scoreFit({ title: 'Backend Engineer', description: goText + ' Front end in Angular.' }).signals.includes('low-fit:go-only'), false);
});

test('stampScore keeps the eligibility tag and appends low-fit signals', () => {
  const job = { title: 'Golang Developer', eligibility: 'eligible', eligibilityWhy: 'x', eligibilitySignals: ['names-home'] };
  stampScore(job, scoreFit(job));
  assert.equal(job.eligibility, 'eligible');
  assert.equal(job.eligibilityWhy, 'x');
  assert.deepEqual(job.eligibilitySignals, ['names-home', 'low-fit:go-only']);
  assert.equal(typeof job.stackScore, 'number');
});

test('generic title with a stack match scores above the same title without', () => {
  const plain = scoreFit({ title: 'Software Engineer', description: 'We build internal tools and process data.' });
  const stack = scoreFit({ title: 'Software Engineer', description: 'We build .NET services with Angular and SQL Server.' });
  assert.ok(stack.score > plain.score, `${stack.score} > ${plain.score}`);
  assert.deepEqual(stack.stackHits.sort(), ['angular', 'dotnet', 'sql-server']);
});

test('stack names match whole words only', () => {
  assert.deepEqual(scoreFit({ title: 'Backend Developer', description: 'Reactive programming and reactions.' }).stackHits, []);
  assert.deepEqual(scoreFit({ title: 'Backend Developer', description: 'Build C# APIs on ASP.NET.' }).stackHits, ['dotnet']);
  assert.deepEqual(scoreFit({ title: 'Developer', description: 'MCP servers and LLM agents.' }).stackHits, ['llm', 'mcp']);
});

test('a low-fit niche in the title takes a large penalty off a stack match', () => {
  const clean = scoreFit({ title: 'Software Engineer', description: '.NET and Angular' });
  const niche = scoreFit({ title: 'SAP Software Engineer', description: '.NET and Angular' });
  assert.ok(niche.score < clean.score);
  assert.equal(niche.lowFit, true);
});

test('a C# role that mentions SAP or Dynamics in passing stays out of low-fit', () => {
  const r = scoreFit({ title: 'Software Engineer', description: 'Build C# services. You will integrate with SAP and Dynamics 365 via REST.' });
  assert.equal(r.lowFit, false);
  assert.deepEqual(r.signals, []);
  assert.equal(r.score, scoreFit({ title: 'Software Engineer', description: 'Build C# services.' }).score);
});

test('a niche in the description is low-fit when no home stack is named or it is the main subject', () => {
  assert.equal(scoreFit({ title: 'Software Engineer', description: 'Maintain our SAP landscape.' }).lowFit, true);
  assert.equal(scoreFit({ title: 'Software Engineer', description: 'C# role. SAP, SAP, SAP: SAP modules all day.' }).lowFit, true);
});
