/* Brian Brennt — a learning game for the job hunt. Plain JS, no framework.
   Topics (tiers) come from content/packs.json. You learn the topics you picked in the Library plus the
   ones your applications commit you to (content/targets.json); the docket draws new material only from
   those, and each topic ends in a hearing that the desk reads before a skill goes on the CV. */
(() => {
'use strict';

// ---------------------------------------------------------------- constants
const ROLLING_HORIZON_DAYS = 30;   // with no interview ahead, the pace plans over this many days
const ROLLING_MAX_IV = 45;         // longest review interval (days) with no interview ahead
const SPRINT_MAX_IV = 14;          // with an interview ahead, every card also resurfaces before it
const DEFAULT_NEW_PER_DAY = 12;
const WEIGHT = { committed: 2, chosen: 1 };   // how often new material comes from each kind of topic
const DAY = 86400000;
const CLEAN_HIT_MS = 8000;
const AGAIN = 0, HARD = 1, GOOD = 2, EASY = 3;
const GRADE_LABEL = ['Again', 'Hard', 'Good', 'Easy'];
const XP = { recall: 10, cleanHit: 5, scenarioBest: 25, scenarioOk: 10, explainGood: 30, explainHard: 15, story: 40, lesson: 15, dailyMin: 100, boss: 500 };
const BOSS_PASS = 0.7;
const BOSS_LOCKOUT_MS = 24 * 3600000;
const BOSS_UNLOCK_STABLE = 0.8;
const RECENT_WINDOW = 40;
const LS = { state: 'bb.state.v1', stories: 'bb.stories.v1', tele: 'bb.tele.v1.' };

// ---------------------------------------------------------------- utilities
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pct = (n) => Math.round(n * 100);
const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); };
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const fmtMs = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
const paras = (s) => String(s || '').split(/\n\s*\n/).map(p => `<p>${inline(p.trim())}</p>`).join('');
const V = window.BBViz;   // visuals.js: icons, charts and the node.visual renderer
const lsGet = (k) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

// ---------------------------------------------------------------- state
const defaultState = () => ({
  v: 1, updatedAt: 0,
  cards: {},                   // id -> {ef, iv, due, reps, lapses, lg, days:[], hist:[]}
  xp: 0,
  days: {},                    // date -> {answered, correct, newSeen, reviews, scenario, story, cleanHits, ms, min, tiers:{tier:{a,c,ms}}}
  recent: {},                  // tier -> [0/1 ...] last RECENT_WINDOW outcomes
  rt: {},                      // tier -> [ms...] last 20 response times (correct answers)
  bosses: {},                  // tier -> {attempts:[{date,score,pass}], lockedUntil, beaten, beatenAt}
  learning: null,              // tier -> date picked in the Library; null until normalize() seeds it
  lessons: {},                 // nodeId -> first read date
  primers: {},                 // nodeId -> date the primer was first read
  settings: {},                // mode: undefined (auto) | 'rolling'; newPerDay
});
// State saved by older versions has no `learning`: everything already started counts as picked.
function normalize() {
  S.settings = S.settings || {};
  if (!C || (S.learning && typeof S.learning === 'object')) return;
  S.learning = {};
  for (const t of C.tierList) if (t.nodes.some(n => [...C.nodeById[n].cards, ...C.nodeById[n].explain, ...C.nodeById[n].scenarios].some(seen))) S.learning[t.id] = todayStr();
  lsSet(LS.state, S);   // updatedAt untouched: a newer copy from another device still wins the sync, and is seeded the same way
}
const defaultStories = () => ({ updatedAt: 0, items: {} }); // storyId -> {situation, decision, result, hook, iv, due, ratings:[]}
const defaultTele = (date) => ({ date, opens: 0, sessions: [], skips: {}, hours: {}, tiersPicked: {}, lessonsRead: [], timeOnPage: 0, updatedAt: 0 });

let S = defaultState();
let ST = defaultStories();
let T = defaultTele(todayStr());
let C = null;                  // content index
let uid = null, db = null, userCap = null, dbReady = false, dbStatus = 'local';
let route = { screen: 'home' };
let session = null, lastSession = null;
let currentRec = null;
let activeTimer = null;
let toastTimer = null;
let pageShownAt = Date.now();

// ---------------------------------------------------------------- persistence
const saveQueue = {};
function persist(kind) {
  const now = Date.now();
  if (kind === 'state') { S.updatedAt = now; lsSet(LS.state, S); }
  if (kind === 'stories') { ST.updatedAt = now; lsSet(LS.stories, ST); }
  if (kind === 'tele') { T.updatedAt = now; lsSet(LS.tele + T.date, T); }
  if (!dbReady) return;
  clearTimeout(saveQueue[kind]?.timer);
  saveQueue[kind] = saveQueue[kind] || {};
  saveQueue[kind].timer = setTimeout(() => flush(kind), 1500);
}
async function flush(kind) {
  const q = saveQueue[kind]; if (!q || q.inflight) { if (q) q.again = true; return; }
  q.inflight = true;
  try {
    const ref = docRef(kind);
    const body = kind === 'state' ? S : kind === 'stories' ? ST : T;
    if (ref) await ref.set(JSON.parse(JSON.stringify(body)));
    dbStatus = 'synced';
  } catch (e) {
    dbStatus = 'local';
    if (e?.code === 'quota_exceeded') toast('Cloud storage full. Progress is saved in this browser only.');
  } finally {
    q.inflight = false;
    if (q.again) { q.again = false; flush(kind); }
  }
}
function docRef(kind) {
  if (!db || !uid) return null;
  if (kind === 'state') return db.doc('progress/' + uid);
  if (kind === 'stories') return db.doc('data/users/' + uid + '/profile');
  if (kind === 'tele') return db.doc('telemetry/' + uid).collection('days').doc(T.date);
  return null;
}
function loadLocal() {
  const s = lsGet(LS.state); if (s && s.v === 1) S = Object.assign(defaultState(), s);
  S.settings = Object.assign(defaultState().settings, S.settings || {});
  const st = lsGet(LS.stories); if (st) ST = Object.assign(defaultStories(), st);
  const t = lsGet(LS.tele + todayStr()); if (t) T = Object.assign(defaultTele(todayStr()), t);
}
async function connectDb() {
  try {
    const [d, u] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
    if (!d || !u) return;
    uid = await u.id(); if (!uid) return;
    db = d; userCap = u;
    const [ps, ss, ts] = await Promise.all([docRef('state').get(), docRef('stories').get(), docRef('tele').get()]);
    let changed = false;
    if (ps.exists) { const r = ps.data(); if ((r.updatedAt || 0) > (S.updatedAt || 0)) { S = Object.assign(defaultState(), r); S.settings = Object.assign(defaultState().settings, S.settings || {}); normalize(); lsSet(LS.state, S); changed = true; } }
    if (ss.exists) { const r = ss.data(); if ((r.updatedAt || 0) > (ST.updatedAt || 0)) { ST = Object.assign(defaultStories(), r); lsSet(LS.stories, ST); changed = true; } }
    if (ts.exists) { const r = ts.data(); if ((r.updatedAt || 0) > (T.updatedAt || 0)) { T = Object.assign(defaultTele(todayStr()), r); } }
    dbReady = true; dbStatus = 'synced';
    // push anything newer locally
    if (ps.exists ? (S.updatedAt > (ps.data().updatedAt || 0)) : true) persist('state');
    if (ss.exists ? (ST.updatedAt > (ss.data().updatedAt || 0)) : Object.keys(ST.items).length) persist('stories');
    persist('tele');
    if (changed && !session) render();
    else renderTop();
  } catch { /* stay local */ }
}

// ---------------------------------------------------------------- content
async function loadContent() {
  // content/packs.json is the one list of packs and the topic order; profile/learn.mjs appends to it.
  let manifest = { tiers: [], packs: [] };
  try { const r = await fetch('content/packs.json'); if (r.ok) manifest = await r.json(); } catch { /* offline, nothing cached */ }
  const packs = (await Promise.all((manifest.packs || []).map(f => fetch(f).then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean);
  const [stories, today, targets] = await Promise.all([
    fetch('content/stories.json').then(r => r.json()).catch(() => null),
    fetch('content/today.json').then(r => r.ok ? r.json() : null).catch(() => null),     // market backlog, from profile/gaps.mjs
    fetch('content/targets.json').then(r => r.ok ? r.json() : null).catch(() => null),   // applications + committed skills, from profile/tailor.mjs
  ]);
  const tiers = {}; const nodes = []; const items = {}; const bossQ = {};
  for (const p of packs) {
    const tid = p.tier.id;
    tiers[tid] = tiers[tid] || { id: tid, name: p.tier.name, tease: p.tier.tease, nodes: [] };
    for (const n of p.nodes) {
      const node = { id: n.id, tier: tid, title: n.title, tease: n.tease, primer: n.primer, lesson: n.lesson, visual: n.visual, cards: [], explain: [], scenarios: [] };
      for (const c of n.cards || []) { items[c.id] = { ...c, kind: 'recall', node: n.id, tier: tid }; node.cards.push(c.id); }
      for (const e of n.explain || []) { items[e.id] = { ...e, kind: 'explain', node: n.id, tier: tid }; node.explain.push(e.id); }
      for (const s of n.scenarios || []) { items[s.id] = { ...s, kind: 'scenario', node: n.id, tier: tid }; node.scenarios.push(s.id); }
      nodes.push(node); tiers[tid].nodes.push(node.id);
    }
    for (const b of p.boss?.questions || []) (bossQ[tid] = bossQ[tid] || []).push({ ...b, tier: tid });
  }
  const nodeById = Object.fromEntries(nodes.map(n => [n.id, n]));
  // Ordered tiers first, then any tier the manifest did not order.
  const ordered = (manifest.tiers || []).filter(t => tiers[t]); for (const t of Object.keys(tiers)) if (!ordered.includes(t)) ordered.push(t);
  C = { tiers, tierList: ordered.map(t => tiers[t]), nodes, nodeById, items, bossQ, stories, today, targets };
}

// ---------------------------------------------------------------- derived
const rec = (id) => S.cards[id] || (S.cards[id] = { ef: 2.5, iv: 0, due: 0, reps: 0, lapses: 0, lg: -1, days: [], hist: [] });
const seen = (id) => (S.cards[id]?.reps || 0) > 0;
const stable = (id) => { const r = S.cards[id]; return !!r && r.lg >= GOOD && (r.days?.length || 0) >= 2; };
const isDue = (id) => { const r = S.cards[id]; return !!r && r.reps > 0 && r.due <= endOfToday(); };
// The date that matters: the nearest upcoming interview among open applications (targets.json, from
// the desk). With one ahead the game sprints (intervals capped so cards resurface before it); with none,
// or with rolling forced in Settings, it is a daily practice loop.
const nextTarget = () => { const t = todayStr(); return (C?.targets?.applications || []).filter(a => a.interview && a.interview >= t).sort((a, b) => a.interview < b.interview ? -1 : 1)[0] || null; };
// "Before the interview": a committed skill the game cannot teach yet is the gap that needs action first, so
// applications holding one come first and, within each, its pack-less skills lead. Both sorts are stable.
const packless = (s) => !(s.tier && C.tiers[s.tier]);
const beforeInterview = () => (C?.targets?.applications || []).filter(a => a.skills.length)
  .map(a => ({ ...a, skills: [...a.skills].sort((x, y) => packless(y) - packless(x)) }))
  .sort((a, b) => b.skills.some(packless) - a.skills.some(packless));
// Whole days from today to a YYYY-MM-DD interview date (0 on the day), and how Home says it.
const daysTo = (iso) => Math.round((parseDate(iso).getTime() - parseDate(todayStr()).getTime()) / DAY);
const inDays = (iso) => { const n = daysTo(iso); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`; };
const rolling = () => S.settings.mode === 'rolling' || !nextTarget();
const daysLeft = () => rolling() ? ROLLING_HORIZON_DAYS : Math.max(0, daysTo(nextTarget().interview));
const today = () => S.days[todayStr()] || (S.days[todayStr()] = { answered: 0, correct: 0, newSeen: 0, reviews: 0, scenario: 0, story: 0, cleanHits: 0, ms: 0, min: false, tiers: {} });
const newPerDay = () => Number.isFinite(S.settings.newPerDay) ? S.settings.newPerDay : DEFAULT_NEW_PER_DAY;

// ---- topics: what you are learning, and why
// Committed: a skill an open application put on its CV before you had it, with a pack to learn it from.
// Those are always on. Chosen: a topic you started in the Library. Everything else waits there.
function committedBy() {   // tier -> [applications that commit you to it]
  const m = {};
  for (const a of C?.targets?.applications || []) for (const s of a.skills || []) if (s.tier && C.tiers[s.tier]) (m[s.tier] = m[s.tier] || []).push(a);
  return m;
}
const isCommitted = (tid) => !!committedBy()[tid];
const isChosen = (tid) => !!S.learning?.[tid];
const isActive = (tid) => isCommitted(tid) || isChosen(tid);
const activeTiers = () => C.tierList.filter(t => isActive(t.id));
const marketTiers = () => new Set((C?.today?.focus || []).map(f => f.tier).filter(t => t && C.tiers[t]));
// Library sections, in order. A topic shows once, in the first section it belongs to.
function librarySections() {
  const by = committedBy(); const market = marketTiers(); const placed = new Set();
  const take = (pred) => C.tierList.filter(t => !placed.has(t.id) && pred(t)).map(t => (placed.add(t.id), t));
  return [
    { id: 'apps', title: 'For your applications', note: 'Skills an application CV lists before you have them. Always on until the hearing is beaten and the desk promotes them.', tiers: take(t => by[t.id]) },
    { id: 'now', title: 'Learning now', note: 'Topics you started here.', tiers: take(t => isChosen(t.id)) },
    { id: 'market', title: 'What the market asks', note: 'Skills the last job scan asked for that are not on your CV yet.', tiers: take(t => market.has(t.id)) },
    { id: 'cv', title: 'Your CV, line by line', note: 'Defend any line an interviewer points at.', tiers: take(t => t.id === 'cv') },
    { id: 'more', title: 'Everything else', note: 'Start any of these to try it out.', tiers: take(() => true) },
  ].filter(s => s.tiers.length);
}
function startLearning(tid) { if (!S.learning[tid]) { S.learning[tid] = todayStr(); persist('state'); } }
function stopLearning(tid) { if (S.learning[tid]) { delete S.learning[tid]; persist('state'); } }

function nodeUnlocked(node) {
  const tier = C.tiers[node.tier]; const idx = tier.nodes.indexOf(node.id);
  if (idx === 0) return true;
  const prev = C.nodeById[tier.nodes[idx - 1]];
  const cards = prev.cards; const seenN = cards.filter(seen).length;
  return seenN >= Math.ceil(cards.length * 0.7);
}
function nodeProgress(node) {
  const all = [...node.cards, ...node.scenarios, ...node.explain];
  const sn = all.filter(seen).length, st = all.filter(stable).length;
  return { total: all.length, seen: sn, stable: st, seenF: all.length ? sn / all.length : 0, stableF: all.length ? st / all.length : 0 };
}
function tierStable(tid) {
  const cards = C.tiers[tid].nodes.flatMap(n => C.nodeById[n].cards);
  const st = cards.filter(stable).length;
  return { total: cards.length, stable: st, f: cards.length ? st / cards.length : 0 };
}
function recentAcc(tid) { const a = S.recent[tid] || []; return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
// Reviews, new material and pace only count topics you are learning. A topic you stop keeps its
// progress and picks up where it was when you start it again.
const activeItems = () => Object.keys(C.items).filter(id => isActive(C.items[id].tier));
function dueItems() { return activeItems().filter(isDue); }
function dueStories() {
  return Object.values(C.stories?.stories || []).filter(s => { const st = ST.items[s.id]; return st && st.situation && (!st.due || st.due <= endOfToday()); });
}
function unseenScenarios() { return C.nodes.filter(n => isActive(n.tier) && nodeUnlocked(n)).flatMap(n => n.scenarios).filter(id => !seen(id)); }
function nextLockedNode() {
  for (const t of activeTiers()) for (const nid of t.nodes) { const n = C.nodeById[nid]; if (!nodeUnlocked(n)) return n; }
  return null;
}
function allItemsCount() { return activeItems().length; }
function seenCount() { return activeItems().filter(seen).length; }
function pace() {
  const total = allItemsCount(), sn = seenCount(), left = daysLeft();
  const dates = Object.keys(S.days).sort().slice(-4, -1);
  const recentNew = dates.length ? dates.reduce((a, d) => a + (S.days[d].newSeen || 0), 0) / dates.length : null;
  const needPerDay = left > 0 ? Math.ceil((total - sn) / left) : total - sn;
  const projected = recentNew == null ? null : clamp(sn + recentNew * left, 0, total);
  return { total, seen: sn, left, recentNew, needPerDay, projected };
}
function streak() {
  let n = 0; const d = new Date(); let t = todayStr(d);
  if (!S.days[t]?.min) d.setDate(d.getDate() - 1);
  for (;;) { t = todayStr(d); if (S.days[t]?.min) { n++; d.setDate(d.getDate() - 1); } else break; }
  return n;
}
function minimumStatus() {
  const d = today(); const due = dueItems().length;
  const scenarioPossible = unseenScenarios().length > 0 || dueItems().some(id => C.items[id].kind === 'scenario') || d.scenario > 0;
  const storyDue = dueStories().length > 0 || d.story > 0;
  return {
    reviews: { done: due === 0 && d.answered > 0, count: due },
    scenario: { done: d.scenario > 0, needed: scenarioPossible },
    story: { done: d.story > 0, needed: storyDue },
    all: due === 0 && d.answered > 0 && (d.scenario > 0 || !scenarioPossible) && (d.story > 0 || !storyDue),
  };
}
function checkMinimum() {
  const d = today(); if (d.min) return;
  if (minimumStatus().all) { d.min = true; addXp(XP.dailyMin); if (!session) toast(`Docket cleared. +${XP.dailyMin} XP. Streak ${streak()}.`); }
}
function addXp(n) { S.xp += n; renderTop(); }

// ---------------------------------------------------------------- scheduling (SM-2 variant, capped before an interview)
function schedule(id, grade, ms) {
  const r = rec(id); const now = Date.now(); const t = todayStr();
  const first = r.reps === 0;
  if (grade === AGAIN) { r.lapses++; r.iv = 0; r.ef = Math.max(1.3, r.ef - 0.2); r.due = now + 10 * 60000; }
  else {
    if (r.iv === 0) r.iv = grade === HARD ? 0.5 : grade === GOOD ? 1 : 3;
    else if (grade === HARD) r.iv = Math.max(1, r.iv * 1.2);
    else if (grade === GOOD) r.iv = r.iv * r.ef;
    else r.iv = r.iv * r.ef * 1.3;
    if (C.items[id]?.kind !== 'recall') r.iv = Math.max(r.iv, 2);
    r.ef = clamp(r.ef + (0.1 - (3 - grade) * (0.08 + (3 - grade) * 0.02)), 1.3, 2.8);
    const cap = rolling() ? ROLLING_MAX_IV : clamp(daysLeft() - 1, 1, SPRINT_MAX_IV);
    r.iv = Math.min(r.iv, cap);
    r.due = now + r.iv * DAY;
    if (grade >= GOOD && !r.days.includes(t)) r.days.push(t);
  }
  r.reps++; r.lg = grade;
  r.hist.push([t, grade, Math.round(ms || 0)]); if (r.hist.length > 8) r.hist.shift();
  return first;
}
function recordOutcome(item, correct, ms, grade) {
  const d = today(); const tid = item.tier;
  d.answered++; if (correct) d.correct++; d.ms += ms;
  d.tiers[tid] = d.tiers[tid] || { a: 0, c: 0, ms: 0 }; d.tiers[tid].a++; if (correct) d.tiers[tid].c++; d.tiers[tid].ms += ms;
  const before = recentAcc(tid);
  const arr = S.recent[tid] = S.recent[tid] || []; arr.push(correct ? 1 : 0); if (arr.length > RECENT_WINDOW) arr.shift();
  const after = recentAcc(tid);
  const wasNew = !seen(item.id);
  if (wasNew) d.newSeen++; else d.reviews++;
  let clean = false;
  if (item.kind === 'recall' && correct && ms < CLEAN_HIT_MS) { clean = true; d.cleanHits++; }
  if (correct) { const rt = S.rt[tid] = S.rt[tid] || []; rt.push(ms); if (rt.length > 20) rt.shift(); }
  if (item.kind === 'scenario') d.scenario++;
  schedule(item.id, grade, ms);
  let xp = 0;
  if (item.kind === 'recall') xp = correct ? XP.recall + (clean ? XP.cleanHit : 0) : 0;
  if (item.kind === 'scenario') xp = grade >= GOOD ? XP.scenarioBest : grade === HARD ? XP.scenarioOk : 0;
  if (item.kind === 'explain') xp = grade >= GOOD ? XP.explainGood : grade === HARD ? XP.explainHard : 0;
  if (xp) S.xp += xp;
  persist('state');
  return { before, after, clean, xp, wasNew };
}

// ---------------------------------------------------------------- telemetry
function tele(fn) { fn(T); persist('tele'); }
function teleHour() { const h = new Date().getHours(); T.hours[h] = (T.hours[h] || 0) + 1; }

// ---------------------------------------------------------------- session queue
function buildQueue(mode, tierPick) {
  const d = today();
  let q = [];
  const due = shuffle(dueItems().filter(id => !tierPick || C.items[id].tier === tierPick));
  q.push(...due);
  if (!tierPick && d.scenario === 0 && !due.some(id => C.items[id].kind === 'scenario')) { const u = unseenScenarios(); if (u.length) q.push(pick(u)); }
  const storyQ = dueStories();
  if (!tierPick && d.story === 0 && storyQ.length) q.splice(Math.min(q.length, 3), 0, 'story:' + pick(storyQ).id);
  const budget = mode === 'deep' ? 15 : Math.max(0, newPerDay() - d.newSeen);
  q.push(...pickNew(budget, tierPick));
  if (mode === 'daily' && q.length === 0) return [];
  return q;
}
function pickNew(n, tierPick) {
  if (n <= 0) return [];
  const out = []; let explains = 0;
  // One topic when one was picked (Learn, Drill); otherwise the docket mixes every topic that is on.
  const pools = (tierPick ? C.tierList.filter(t => t.id === tierPick) : activeTiers()).map(t => ({
    w: isCommitted(t.id) ? WEIGHT.committed : WEIGHT.chosen, ids: t.nodes.map(id => C.nodeById[id]).filter(nodeUnlocked).flatMap(nd => [...nd.cards, ...nd.explain.slice(0, 1)]).filter(id => !seen(id)),
  })).filter(p => p.ids.length);
  let guard = 0;
  while (out.length < n && pools.some(p => p.ids.length) && guard++ < 500) {
    const total = pools.reduce((a, p) => a + (p.ids.length ? p.w : 0), 0);
    let r = Math.random() * total; let chosen = pools.find(p => p.ids.length);
    for (const p of pools) { if (!p.ids.length) continue; r -= p.w; if (r <= 0) { chosen = p; break; } }
    const id = chosen.ids.shift();
    if (C.items[id].kind === 'explain') { if (explains >= 2) continue; explains++; }
    out.push(id);
  }
  return out;
}
function startSession(mode, tierPick) {
  if (tierPick && C.tiers[tierPick] && !isActive(tierPick)) startLearning(tierPick);   // drilling a topic starts learning it
  if (!tierPick && !activeTiers().length && !dueStories().length) { toast('Pick a topic to learn first.'); go('library'); return; }
  const queue = buildQueue(mode, tierPick).filter(id => id.startsWith('story:') || C.items[id]);
  if (!queue.length) { toast(mode === 'daily' ? 'Nothing due. Learn more for new material.' : 'Everything unlocked here has been seen. Review what is due.'); return; }
  session = { mode, tier: tierPick || null, queue, idx: 0, started: Date.now(), answered: 0, correct: 0, clean: 0, xp: 0, combo: 0, bestCombo: 0, again: [], done: false, startedAt: Date.now() };
  tele(t => { t.sessions.push({ start: Date.now(), mode, tier: tierPick || null, items: queue.length, completed: false, answered: 0 }); if (tierPick) t.tiersPicked[tierPick] = (t.tiersPicked[tierPick] || 0) + 1; });
  route = { screen: 'session' }; render();
}
function sessionTele(patch) { const s = T.sessions[T.sessions.length - 1]; if (s) Object.assign(s, patch); persist('tele'); }
function nextItem() {
  if (!session) return;
  session.idx++;
  if (session.idx >= session.queue.length) {
    if (session.again.length) { session.queue.push(...session.again); session.again = []; }
    else if (session.mode === 'deep') { const more = pickNew(15, session.tier); if (more.length) session.queue.push(...more); }
  }
  if (session.idx >= session.queue.length) { endSession(true); return; }
  render();
}
function finishSession(completed) {
  if (!session) return;
  session.done = true; session.ended = Date.now();
  sessionTele({ end: Date.now(), completed, answered: session.answered, quitAt: completed ? null : session.idx });
  checkMinimum(); persist('state');
  lastSession = session; session = null; stopRec(); stopTimer();
  route = { screen: 'summary' };
}
function endSession(completed) { finishSession(completed); render(); window.scrollTo({ top: 0 }); }
function stopRec() { try { if (currentRec && currentRec.state !== 'inactive') currentRec.stop(); } catch { /* ignore */ } currentRec = null; }
function skipItem(id) {
  const kind = id.startsWith('story:') ? 'story' : C.items[id].kind;
  tele(t => { t.skips[kind] = (t.skips[kind] || 0) + 1; });
  session.again.push(id); nextItem();
}

// ---------------------------------------------------------------- rendering helpers
const tierColor = (tid) => V.hue(Math.max(0, C.tierList.findIndex(t => t.id === tid)));
function ring(f, stableF, size = 36, tid = null) {
  const r = (size - 4) / 2, c = 2 * Math.PI * r;
  return `<svg class="ring-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true" ${tid ? `style="--tc:${tierColor(tid)}"` : ''}>
    <circle class="bg" cx="${size / 2}" cy="${size / 2}" r="${r}"/>
    <circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" style="--c:${c.toFixed(1)}" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}"/>
    ${stableF > 0 ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r - 6}" fill="none" stroke="var(--good)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * (r - 6) * stableF).toFixed(1)} ${(2 * Math.PI * (r - 6)).toFixed(1)}"/>` : ''}
  </svg>`;
}
function toast(msg) {
  let el = $('.toast'); if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}
function stopTimer() { if (activeTimer) { clearInterval(activeTimer); activeTimer = null; } }
function runTimer(seconds, onTick, onDone) {
  stopTimer(); const start = Date.now();
  const tick = () => { const el = Date.now() - start; onTick(el, seconds * 1000 - el); if (el >= seconds * 1000 && onDone) { onDone(); } };
  tick(); activeTimer = setInterval(tick, 500);
}
// Why a topic is on: the pill on cards, lessons and topic pages.
function topicPill(tid) {
  const apps = committedBy()[tid];
  if (apps) return `<span class="pill why-apps" title="${esc(apps.map(a => a.company).join(', '))}">For ${esc(apps[0].company)}${apps.length > 1 ? ` +${apps.length - 1}` : ''}</span>`;
  if (isChosen(tid)) return '<span class="pill why-chosen">Learning</span>';
  return '';
}
const hearingOf = (tid) => S.bosses[tid] || {};

// ---------------------------------------------------------------- screens
const TABS = [
  { id: 'home', label: 'Today', icon: V.icon('today') },
  { id: 'library', label: 'Library', icon: V.icon('library') },
  { id: 'stories', label: 'Stories', icon: V.icon('mic') },
  { id: 'stats', label: 'Trends', icon: V.icon('trends') },
];
const TAB_ALIAS = { tree: 'library', quests: 'home' };   // hashes from before the Library

function renderTop() {
  const n = streak(); const el = $('#top-streak'); el.classList.toggle('hot', n > 0);
  $('#top-streak-n').textContent = n; $('#top-xp').textContent = `${S.xp.toLocaleString()} XP`;
}
function renderTabs() {
  const due = C ? dueItems().length : 0;
  const tab = { topic: 'library', lesson: 'library', boss: 'library', storyEdit: 'stories', storyDrill: 'stories', settings: 'home', summary: 'home', session: 'home' }[route.screen] || route.screen;
  $('#tabs').innerHTML = TABS.map(t => `<div class="tab-wrap"><button class="tab${tab === t.id ? ' active' : ''}" data-tab="${t.id}" aria-label="${t.label}"${tab === t.id ? ' aria-current="page"' : ''}>${t.icon}<span>${t.label}</span></button>${t.id === 'home' && due ? `<span class="tab-badge num">${due}</span>` : ''}</div>`).join('');
  $('#tabs').querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
}
function go(screen, extra = {}) {
  if (session && !session.done && screen !== 'session') { sessionTele({ end: Date.now(), completed: false, answered: session.answered, quitAt: session.idx }); session = null; }
  stopTimer(); stopRec(); route = { screen, ...extra };
  if (TABS.some(t => t.id === screen)) { try { history.replaceState(null, '', '#' + screen); } catch { /* ignore */ } }
  render(); window.scrollTo({ top: 0 });
}
function render() {
  if (!C) return;
  renderTop(); renderTabs();
  const main = $('#main');
  const fn = { home: renderHome, library: renderLibrary, topic: renderTopic, lesson: renderLesson, session: renderSession, summary: renderSummary, boss: renderBoss, stories: renderStories, storyEdit: renderStoryEdit, storyDrill: renderStoryDrill, stats: renderStats, settings: renderSettings }[route.screen] || renderHome;
  const wide = route.screen === 'home' || route.screen === 'stats';
  main.innerHTML = `<div class="${wide ? 'shell-in' : 'page-narrow'}">${fn()}</div>`; main.setAttribute('aria-busy', 'false');
  bind(main);
}

// ---- chart data: everything below is computed from what the app already stores
const lastDays = (n) => { const out = []; const d = new Date(); for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setDate(d.getDate() - i); out.push(todayStr(x)); } return out; };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Reviews due per day, today first (today also holds anything overdue). Only topics that are on.
function forecast(n) {
  const t0 = endOfToday(); const out = Array(n).fill(0);
  for (const id of activeItems()) { const r = S.cards[id]; if (!r || !r.reps) continue; const k = r.due <= t0 ? 0 : Math.floor((r.due - t0 - 1) / DAY) + 1; if (k < n) out[k]++; }
  return out;
}
function forecastChart(n) {
  const f = forecast(n); const total = f.reduce((a, b) => a + b, 0); const d0 = new Date();
  const items = f.map((v, i) => { const d = new Date(d0); d.setDate(d0.getDate() + i); return { label: i === 0 ? 'Now' : n > 8 ? String(d.getDate()) : WD[d.getDay()], value: v, hl: i === 0 }; });
  return { total, html: V.columns(items, { ghost: total === 0 }) };
}
function weekStrip() {
  const now = new Date(); const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7)); const t = todayStr();
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); const k = todayStr(d); const day = S.days[k];
    return { label: 'MTWTFSS'[i], today: k === t, full: !!day?.min, part: !day?.min && (day?.answered || 0) > 0 }; });
}
function tierMastery(t) {
  const all = t.nodes.flatMap(n => { const nd = C.nodeById[n]; return [...nd.cards, ...nd.explain, ...nd.scenarios]; });
  const sn = all.filter(seen).length, st = all.filter(stable).length;
  return { total: all.length, seenF: all.length ? sn / all.length : 0, stableF: all.length ? st / all.length : 0 };
}
function seenSeries(n) { const days = lastDays(n); let cur = seenCount(); const out = Array(n); for (let i = n - 1; i >= 0; i--) { out[i] = Math.max(0, cur); cur -= S.days[days[i]]?.newSeen || 0; } return out; }
function masteryPanel(tiers) {
  const rows = tiers.map(t => { const m = tierMastery(t); return V.masteryRow({ name: t.name, seen: m.seenF, stable: m.stableF, color: tierColor(t.id), attrs: `data-topic="${esc(t.id)}"` }); }).join('');
  return `<section class="panel"><div class="panel-head"><h2>Mastery by topic</h2><span class="small muted num">${tiers.length} on</span></div>
    ${tiers.length ? `<div class="stack" style="gap:2px">${rows}</div>
    <div class="legend"><span><i style="background:var(--good)"></i>stable: right on two days</span><span><i style="background:var(--c1);opacity:.7"></i>seen once</span><span><i style="background:var(--surface-2)"></i>not yet</span></div>`
    : `<div class="stack" style="gap:2px" aria-hidden="true">${['', '', ''].map(() => V.masteryRow({ name: '—', seen: 0, stable: 0, tag: 'div' })).join('')}</div><p class="small muted" style="margin-top:10px">Each topic you start gets a bar here. It fills as cards become stable.</p>`}
  </section>`;
}
function interviewTimeline() {
  const apps = (C.targets?.applications || []).filter(a => a.interview && daysTo(a.interview) >= 0).sort((a, b) => a.interview < b.interview ? -1 : 1);
  if (!apps.length) return '';
  const span = Math.max(ROLLING_HORIZON_DAYS, ...apps.map(a => daysTo(a.interview)));
  return `<div class="timeline" style="margin-bottom:12px">${apps.map(a => { const n = daysTo(a.interview); const x = clamp(n / span, 0, 1) * 100;
    return `<div class="tl"><b>${esc(a.company)}</b><span class="when num">${n === 0 ? 'today' : n + ' d'} · ${esc(a.interview)}</span><div class="tt" role="img" aria-label="${esc(a.company)} interview ${inDays(a.interview)}"><i style="width:${x}%"></i><b style="left:${x}%"></b></div></div>`; }).join('')}</div>`;
}

// ---- Home
// What to do today: the countdown, the docket, what is coming due, how each topic stands.
function topicRow(t, { action = true } = {}) {
  const s = tierStable(t.id); const m = tierMastery(t); const seenF = m.seenF; const b = hearingOf(t.id);
  const ready = !b.beaten && s.f >= BOSS_UNLOCK_STABLE && !(b.lockedUntil > Date.now());
  const state = b.beaten ? `<span class="chip up">${V.icon('check', 'sm')} hearing beaten</span>` : ready ? `<span class="chip hot">hearing ready</span>` : seenF === 0 ? `<span class="small muted">not started</span>` : `<span class="small muted num">${pct(seenF)}% seen · ${pct(s.f)}% stable</span>`;
  return `<div class="topic-row">
    <button class="topic-open" data-topic="${esc(t.id)}"><div class="ring">${ring(seenF, s.f, 40, t.id)}</div><div class="body"><div class="t">${esc(t.name)} ${topicPill(t.id)}</div><div class="d">${state}</div></div></button>
    ${action ? `<button class="btn small${seenF === 0 ? ' primary' : ''}" data-learn="${esc(t.id)}">${seenF === 0 ? 'Start' : 'Continue'}</button>` : ''}
  </div>`;
}
function renderHome() {
  const d = today(); const ms = minimumStatus(); const p = pace(); const sk = streak();
  const locked = nextLockedNode(); const active = activeTiers(); const nt = nextTarget();
  const bossReady = active.map(t => ({ t, s: tierStable(t.id), b: hearingOf(t.id) })).filter(x => x.s.f >= BOSS_UNLOCK_STABLE && !x.b.beaten && !(x.b.lockedUntil > Date.now()) && (C.bossQ[x.t.id] || []).length);
  const nearBoss = active.map(t => ({ t, s: tierStable(t.id), b: hearingOf(t.id) })).filter(x => !x.b.beaten && x.s.f < BOSS_UNLOCK_STABLE && x.s.f > 0).sort((a, b) => b.s.f - a.s.f)[0];
  const tomorrowDue = dueTomorrow();
  const focus = C.today?.focus || [];
  const committed = beforeInterview(); const noPack = new Set(committed.flatMap(a => a.skills.filter(packless).map(s => s.id))).size;
  const sprint = !rolling(); const left = daysLeft();
  const fc = forecastChart(7);
  const week = weekStrip();
  const ringHtml = sprint
    ? V.ring({ value: left / Math.max(ROLLING_HORIZON_DAYS, left), size: 132, stroke: 12, color: 'var(--accent)', label: left === 0 ? 'Today' : String(left), sub: left === 0 ? 'interview' : left === 1 ? 'day left' : 'days left', title: `${left} days until the interview` })
    : V.ring({ value: Math.min(sk, 7) / 7, size: 132, stroke: 12, color: 'var(--flame)', label: String(sk), sub: sk === 1 ? 'day streak' : 'day streak', title: `${sk} day streak` });
  const heroCopy = sprint
    ? `<div class="eyebrow">${left === 0 ? 'Interview day' : 'Until the interview'}</div><h1>${esc(nt.company)}</h1>
        <div class="sub">${esc(nt.title || '')}${nt.title ? ' · ' : ''}${esc(nt.interview)}. Reviews are planned so every card comes back before then.</div>`
    : `<div class="eyebrow">Daily practice</div><h1>${sk ? 'Keep the streak going' : 'Start your streak today'}</h1>
        <div class="sub">${nt ? `<b>Interview with ${esc(nt.company)} ${inDays(nt.interview)}</b> (${esc(nt.interview)}). Rolling mode is on in settings, so the plan does not sprint toward it.` : 'No interview on the calendar. Learn whatever you like; the desk adds interview dates.'}</div>`;
  const nothingOn = !active.length;
  const docketRows = [
    { done: ms.reviews.done, label: 'Clear due reviews', count: `${ms.reviews.count} due` },
    ...(ms.scenario.needed ? [{ done: ms.scenario.done, label: 'Decide one scenario', count: `${Math.min(d.scenario, 1)}/1` }] : []),
    ...(ms.story.needed ? [{ done: ms.story.done, label: 'Drill one story', count: `${Math.min(d.story, 1)}/1` }] : []),
    { done: d.newSeen >= newPerDay() && newPerDay() > 0, label: 'New material', count: `${d.newSeen}/${newPerDay()}` },
  ];
  const left1 = `
  ${!C.tierList.length ? `<section class="panel"><div class="notice">${V.icon('alert')}<div><b>No topics loaded.</b><br>content/packs.json did not load. Reload once you are online.</div></div><div class="row" style="margin-top:12px"><button class="btn" data-reload="1">Try again</button></div></section>` : ''}
  ${nothingOn ? `<section class="panel welcome">
    <div class="eyebrow">First run</div>
    <h1>Learn it before the interview asks.</h1>
    <div class="steps3">
      <div><span class="n">1</span><p><b>Pick a topic</b><span>Each has a short primer with a picture, then cards, scenarios and out-loud questions.</span></p></div>
      <div><span class="n">2</span><p><b>Clear a small docket daily</b><span>Due reviews, one scenario, a few new cards. The charts on this page fill in as you go.</span></p></div>
      <div><span class="n">3</span><p><b>Beat the hearing</b><span>Answer out loud against a timer. Pass, and the skill can go on your CV.</span></p></div>
    </div>
    <button class="btn primary big block" data-go="library">Open the Library</button>
  </section>` : `<section class="panel">
    <div class="panel-head"><h2>Today's docket</h2><span class="small ${d.min ? 'up' : 'muted'}">${d.min ? 'Cleared' : 'Not yet cleared'}</span></div>
    <div class="docket">${docketRows.map(r => `<div class="docket-item ${r.done ? 'done' : ''}"><span class="check">${V.icon('check')}</span><span class="label">${r.label}</span><span class="count num">${r.count}</span></div>`).join('')}</div>
    <div class="seg" aria-hidden="true">${docketRows.map(r => `<i class="${r.done ? 'on' : ''}"></i>`).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn primary big" data-start="daily" style="flex:1">${d.min ? 'Keep going' : 'Start the docket'}</button></div>
    ${d.answered ? `<div class="hint" style="margin-top:8px">Today: ${d.answered} answered, ${pct(d.correct / d.answered)}% right, ${d.cleanHits} clean hits, ${fmtMs(d.ms)} on task.</div>` : ''}
  </section>`}

  ${bossReady.length ? `<section class="panel"><div class="boss-card"><div><div class="eyebrow">Hearing unlocked</div><h3>${esc(bossReady[0].t.name)}</h3><div class="small muted">${hearingLine(bossReady[0].t.id)}</div></div><button class="btn primary" data-boss="${bossReady[0].t.id}">Enter the hearing</button></div></section>` : ''}

  ${active.length ? `<section class="panel">
    <div class="panel-head"><h2>On the go</h2><span class="small muted num">${active.length} ${active.length === 1 ? 'topic' : 'topics'}</span></div>
    <div>${active.map(t => topicRow(t)).join('')}</div>
    <div class="row" style="margin-top:12px"><button class="btn block" data-go="library">Learn something new</button></div>
  </section>` : ''}

  ${committed.length ? `<section class="panel">
    <div class="panel-head"><h2>Before the interview</h2><span class="small muted num">${C.targets.applications.length} open</span></div>
    ${interviewTimeline()}
    <p class="small muted" style="margin-bottom:10px">Skills you put on an application CV before having them. Beat each hearing before that interview; the desk then lets you promote the skill.</p>
    ${noPack ? `<p class="small" style="margin-bottom:10px"><b class="num">${noPack}</b> committed ${noPack === 1 ? 'skill has' : 'skills have'} no pack yet, listed first. Nothing to learn from until one is written.</p>` : ''}
    <div class="stack">${committed.map(a => `<div class="docket-item" style="flex-wrap:wrap;gap:6px"><span class="label" style="flex:1 1 100%"><b>${esc(a.company)}</b> <span class="small muted">· ${esc(a.title)}${a.interview ? ` · interview ${esc(a.interview)}${daysTo(a.interview) >= 0 ? `, <b class="num">${inDays(a.interview)}</b>` : ''}` : ' · no date yet'}</span></span>${a.skills.map(s => { const t = s.tier && C.tiers[s.tier]; const beaten = t && hearingOf(t.id).beaten; return t ? `<button class="btn small${beaten ? '' : ' primary'}" data-topic="${esc(t.id)}">${esc(s.name)}${beaten ? ' ' + V.icon('check', 'sm') : ''}</button>` : `<span class="chip">${esc(s.name)} · no pack yet</span>`; }).join('')}</div>`).join('')}</div>
  </section>` : ''}

  ${focus.length ? `<section class="panel">
    <div class="panel-head"><h2>What the market wants</h2><span class="small muted num">${C.today.postings} postings · ${esc(C.today.date)}</span></div>
    <p class="small muted" style="margin-bottom:10px">Skills the last scan asked for that are not on your CV yet, by share of postings.</p>
    <div class="stack">${focus.map(f => { const t = f.tier && C.tiers[f.tier]; return `<div class="docket-item"><span class="count num" style="min-width:3.2em">${f.share}%</span><span class="label">${esc(f.name)} <span class="small muted">· ${esc(f.state)}</span></span>${t ? `<button class="btn small" data-topic="${esc(f.tier)}">${isActive(t.id) ? 'Open' : 'Learn'}</button>` : `<span class="small muted">no pack yet</span>`}</div>`; }).join('')}</div>
  </section>` : ''}`;

  const right1 = `
  <section class="panel">
    <div class="panel-head"><h2>Reviews coming up</h2><span class="small muted num">${fc.total} in 7 days</span></div>
    ${fc.html}
    <p class="chart-cap">${fc.total ? 'Cards due each day. “Now” includes anything overdue.' : 'Nothing scheduled yet. Answer your first cards and their reviews appear here.'}</p>
  </section>

  ${masteryPanel(active)}

  ${active.length ? `<section class="panel">
    <div class="panel-head"><h2>Pace</h2><span class="small muted num">${p.seen}/${p.total} seen</span></div>
    ${V.area(seenSeries(14), { min: 0, max: Math.max(1, p.total), target: p.total, color: 'var(--c2)', ghost: new Set(seenSeries(14)).size < 2, xl: ['14 days ago', 'today'] })}
    <p class="small muted" style="margin-top:28px">
      ${p.total === p.seen ? 'Everything in your topics has been seen. Reviews keep it fresh; start another topic for more.'
        : sprint ? (p.left > 0 ? `To see everything in your topics before the interview: <b class="num">${p.needPerDay}</b> new items a day (you set <span class="num">${newPerDay()}</span>).` : 'The interview is today. Review only.')
        : `<b class="num">${newPerDay()}</b> new items a day sees the rest in <b class="num">${Math.max(1, Math.ceil((p.total - p.seen) / Math.max(1, newPerDay())))}</b> days.`}
      ${p.projected != null && p.left > 0 && sprint && p.total > p.seen ? ` At your recent pace (<span class="num">${Math.round(p.recentNew)}</span>/day) you will have seen <b class="num">${pct(p.projected / p.total)}%</b> by then.` : ''}
    </p>
  </section>` : ''}

  ${locked || nearBoss || tomorrowDue ? `<section class="tease">
    <div class="eyebrow">Next up</div>
    ${locked ? `<div class="q">${esc(locked.tease)}</div><div class="small muted" style="margin-top:4px">${esc(C.tiers[locked.tier].name)}: ${esc(locked.title)} unlocks after ${esc(prevNode(locked).title)}.</div>` : ''}
    <div class="row small muted" style="margin-top:10px;gap:16px">
      ${tomorrowDue ? `<span><b class="num">${tomorrowDue}</b> reviews come due tomorrow</span>` : ''}
      ${nearBoss ? `<span><b class="num">${Math.max(0, Math.ceil(nearBoss.s.total * BOSS_UNLOCK_STABLE) - nearBoss.s.stable)}</b> stable cards from the ${esc(nearBoss.t.name)} hearing</span>` : ''}
    </div>
  </section>` : ''}`;

  return `
  <section class="panel">
    <div class="hero">
      ${ringHtml}
      <div class="hero-copy">${heroCopy}</div>
      <div class="hero-side">
        <div class="week" style="flex:1 1 100%" role="img" aria-label="This week: ${week.filter(w => w.full).length} days cleared">${week.map(w => `<div class="week-day${w.full ? ' full' : w.part ? ' part' : ''}${w.today ? ' today' : ''}"><span class="dotc">${w.full ? V.icon('flame', 'fill') : w.part ? V.icon('check') : ''}</span>${w.label}</div>`).join('')}</div>
        <span class="small muted">${dbStatus === 'synced' ? 'Synced across devices' : 'Saved in this browser'}</span>
        <button class="btn ghost small" data-go="settings">${V.icon('gear', 'sm')} Settings</button>
      </div>
    </div>
  </section>
  <div class="dash"><div class="col">${left1}</div><div class="col">${right1}</div></div>`;
}
const prevNode = (n) => { const ids = C.tiers[n.tier].nodes; return C.nodeById[ids[ids.indexOf(n.id) - 1]]; };
const dueTomorrow = () => activeItems().filter(id => { const r = S.cards[id]; return r && r.reps > 0 && r.due > endOfToday() && r.due <= endOfToday() + DAY; }).length;
function hearingLine(tid) {
  const qs = C.bossQ[tid] || []; const n = Math.min(3, qs.length);
  return `${n} question${n === 1 ? '' : 's'}, out loud against a timer. Pass at ${pct(BOSS_PASS)}%; a fail locks it for 24 hours.`;
}

// ---- Library
// Every topic the game can teach, grouped by why you might want it. Start one and you are learning it.
function renderLibrary() {
  const sections = librarySections();
  const missing = [...new Map((C.targets?.applications || []).flatMap(a => a.skills).filter(packless).map(s => [s.id, s])).values()];
  const marketMissing = (C.today?.focus || []).filter(f => !(f.tier && C.tiers[f.tier]) && !missing.some(m => m.id === f.id));
  return `
  <section class="panel">
    <div class="panel-head"><h2>Library</h2><span class="small muted num">${C.tierList.length} topics · ${activeTiers().length} on</span></div>
    <p class="small muted">Open a topic to see what it covers, or press Start to learn it now. New material in the daily docket comes from the topics that are on.</p>
  </section>
  ${sections.map(s => `<section class="panel">
    <div class="panel-head"><h2>${esc(s.title)}</h2><span class="small muted num">${s.tiers.length}</span></div>
    <p class="small muted" style="margin-bottom:10px">${esc(s.note)}</p>
    <div class="stack">${s.tiers.map(t => topicRow(t)).join('')}</div>
  </section>`).join('')}
  ${missing.length || marketMissing.length ? `<section class="panel">
    <div class="panel-head"><h2>Not here yet</h2></div>
    <p class="small muted" style="margin-bottom:10px">Skills your applications or the market ask for that have no pack. A pack is written once, with <code>/learn &lt;skill&gt;</code> in Claude Code, and shows up here after the next deploy.</p>
    <div class="row" style="gap:6px">${missing.map(s => `<span class="chip">${esc(s.name)} · committed</span>`).join('')}${marketMissing.slice(0, 8).map(f => `<span class="chip">${esc(f.name)} · ${f.share}% of postings</span>`).join('')}</div>
  </section>` : ''}`;
}

// ---- Topic: its nodes, its hearing, and whether it is on
function renderTopic() {
  const t = C.tiers[route.tier]; if (!t) return renderLibrary();
  const s = tierStable(t.id); const b = hearingOf(t.id); const lockedOut = b.lockedUntil > Date.now();
  const canBoss = s.f >= BOSS_UNLOCK_STABLE && !lockedOut && !b.beaten && (C.bossQ[t.id] || []).length >= 1;
  const apps = committedBy()[t.id]; const started = t.nodes.some(n => nodeProgress(C.nodeById[n]).seen > 0);
  const counts = t.nodes.reduce((a, n) => { const nd = C.nodeById[n]; a.c += nd.cards.length; a.s += nd.scenarios.length; a.e += nd.explain.length; return a; }, { c: 0, s: 0, e: 0 });
  const tc = tierColor(t.id);
  return `
  <section class="panel">
    <div class="row" style="justify-content:space-between"><button class="btn ghost small" data-go="library">${V.icon('back', 'sm')} Library</button>${topicPill(t.id)}</div>
    <div class="row" style="margin-top:12px;gap:16px;flex-wrap:nowrap;align-items:center">
      ${V.ring({ value: s.f, size: 76, stroke: 8, color: 'var(--good)', label: pct(s.f) + '%', sub: 'stable', cls: 'sm', title: pct(s.f) + '% of cards stable' })}
      <div style="min-width:0"><h1>${esc(t.name)}</h1><p class="muted small" style="margin-top:4px">${esc(t.tease)}</p></div>
    </div>
    <div class="small muted num" style="margin-top:10px">${t.nodes.length} lessons · ${counts.c} cards · ${counts.s} scenarios · ${counts.e} out-loud questions · ${(C.bossQ[t.id] || []).length ? 'a hearing' : 'no hearing yet'}</div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary big" data-learn="${esc(t.id)}" style="flex:1">${started ? 'Continue' : 'Start learning'}</button>
      ${apps ? '' : isChosen(t.id) ? `<button class="btn" data-unlearn="${esc(t.id)}">Stop learning</button>` : ''}
    </div>
    <p class="hint" style="margin-top:8px">${apps ? `On because ${esc(apps.map(a => a.company).join(', '))} ${apps.length === 1 ? 'commits' : 'commit'} you to it.` : isChosen(t.id) ? `On since ${esc(S.learning[t.id])}. Stopping keeps your progress and takes it out of the docket.` : 'Starting puts it in the daily docket. You can stop any time and keep your progress.'}</p>
  </section>
  <section class="panel" style="--tc:${tc}">
    <div class="panel-head"><h2>Lessons</h2><span class="small muted num">${t.nodes.filter(n => S.lessons[n]).length}/${t.nodes.length} read</span></div>
    <div class="path nodes">
      ${(() => { let lk = 0; const nLocked = t.nodes.filter(nid => !nodeUnlocked(C.nodeById[nid])).length; return t.nodes.map(nid => { const n = C.nodeById[nid]; const u = nodeUnlocked(n); const p = nodeProgress(n); const done = p.total > 0 && p.seen === p.total;
        if (!u) { lk++; if (lk > 3) return lk === 4 ? `<div class="node-more small muted">${V.icon('lock', 'sm')} +${nLocked - 3} more locked</div>` : ''; return `<button class="node locked compact" data-node="${n.id}" aria-disabled="true">${V.icon('lock', 'sm')}<span class="t">${esc(n.tease)}</span></button>`; }
        return `<button class="node${u ? '' : ' locked'}${done ? ' done' : ''}" data-node="${n.id}" ${u ? '' : 'aria-disabled="true"'}>
          <div class="ring">${ring(p.seenF, p.stableF, 44, t.id)}${!u ? V.icon('lock') : done ? V.icon('check') : ''}</div>
          <div class="body"><div class="t">${u ? esc(n.title) : esc(n.tease)}</div>
          ${u ? `<div class="d num">${p.seen}/${p.total} seen · ${p.stable} stable${S.lessons[n.id] ? ' · lesson read' : ''}</div>` : `<div class="lock">${V.icon('lock', 'sm')} ${esc(n.title)} · opens after ${esc(prevNode(n).title)}</div>`}</div>
        </button>`; }).join(''); })()}
    </div>
    <div class="legend"><span><i style="background:var(--tc)"></i>seen</span><span><i style="background:var(--good)"></i>stable (right on two days)</span></div>
  </section>
  <section>
    <div class="boss-card${b.beaten ? ' beaten' : ''}${lockedOut ? ' locked-out' : ''}" style="margin-top:0">
      <div><div class="eyebrow">Hearing</div><div class="small">${b.beaten ? `Beaten on ${esc(b.beatenAt)} with ${pct(b.attempts[b.attempts.length - 1].score)}%${apps ? '. The desk can now promote the skill.' : ''}` : lockedOut ? `Locked until ${new Date(b.lockedUntil).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : `Unlocks at ${pct(BOSS_UNLOCK_STABLE)}% stable · now <span class="num">${pct(s.f)}%</span>`}</div></div>
      <button class="btn ${canBoss ? 'primary' : ''}" data-boss="${t.id}" ${canBoss ? '' : 'disabled'}>${b.beaten ? 'Beaten' : 'Enter'}</button>
    </div>
  </section>`;
}

// ---- Lesson
// The picture a node ships with (node.visual); '' when it has none or the kind is unknown.
const visualBlock = (n) => V.visual(n.visual);
function primerBlock(n, { visual = true } = {}) {
  const P = n.primer; if (!P) return '';
  return `<div class="primer">
    <div class="eyebrow">Primer</div>
    <div class="lesson">${paras(P.problem)}${paras(P.picture)}</div>
    ${visual ? visualBlock(n) : ''}
    ${P.sketch ? `<pre><code>${esc(P.sketch)}</code></pre>` : ''}
    <dl class="terms">${P.terms.map(t => `<div><dt>${inline(t.term)}</dt><dd>${inline(t.def)}</dd></div>`).join('')}</dl>
  </div>`;
}
function markPrimer(id) { if (!S.primers[id]) { S.primers[id] = todayStr(); persist('state'); } }
function renderLesson() {
  const n = C.nodeById[route.node]; if (!n) return renderLibrary();
  const p = nodeProgress(n); const L = n.lesson; const tier = C.tiers[n.tier];
  markPrimer(n.id);
  if (!S.lessons[n.id]) { S.lessons[n.id] = todayStr(); S.xp += XP.lesson; persist('state'); tele(t => t.lessonsRead.push(n.id)); }
  const idx = tier.nodes.indexOf(n.id); const next = tier.nodes[idx + 1] ? C.nodeById[tier.nodes[idx + 1]] : null;
  return `
  <section class="panel">
    <div class="row" style="justify-content:space-between"><button class="btn ghost small" data-topic="${esc(n.tier)}">${V.icon('back', 'sm')} ${esc(tier.name)}</button>${topicPill(n.tier)}</div>
    <h1 style="margin-top:12px">${esc(n.title)}</h1>
    <div class="small muted num" style="margin-top:4px">${p.seen}/${p.total} seen · ${p.stable} stable · ${n.cards.length} recall, ${n.scenarios.length} scenarios, ${n.explain.length} explain prompts</div>
    <hr>
    ${primerBlock(n, { visual: false })}
    ${visualBlock(n)}
    <div class="eyebrow" style="margin-top:18px">Lesson</div>
    <div class="lesson">${paras(L.body)}</div>
    ${L.snippet ? `<pre><code>${esc(L.snippet)}</code></pre>` : ''}
    <p class="small src" style="margin-top:8px">Source: <a href="${esc(L.source.url)}" target="_blank" rel="noopener">${esc(L.source.title)}</a></p>
    <hr>
    <div class="row"><button class="btn primary" data-drill="${n.id}">Drill this node</button>${next ? `<span class="small muted">Next: ${nodeUnlocked(next) ? esc(next.title) : V.icon('lock', 'sm') + ' ' + esc(next.tease)}</span>` : ''}</div>
  </section>`;
}
function startNodeDrill(nodeId) {
  const n = C.nodeById[nodeId];
  const ids = shuffle([...n.cards, ...n.scenarios, ...n.explain]);
  const due = ids.filter(id => isDue(id) || !seen(id));
  const queue = (due.length ? due : ids).slice(0, 20);
  session = { mode: 'node', tier: n.tier, node: n.id, queue, idx: 0, started: Date.now(), answered: 0, correct: 0, clean: 0, xp: 0, combo: 0, bestCombo: 0, again: [], done: false };
  tele(t => t.sessions.push({ start: Date.now(), mode: 'node', tier: n.tier, items: queue.length, completed: false, answered: 0 }));
  route = { screen: 'session' }; render();
}

// ---- Session
function renderSession() {
  if (!session) return renderHome();
  while (session.idx < session.queue.length) { const x = session.queue[session.idx]; if (x.startsWith('story:') || C.items[x]) break; session.idx++; }
  if (session.idx >= session.queue.length) { finishSession(true); return renderSummary(); }
  const id = session.queue[session.idx]; const total = session.queue.length;
  const head = `<div class="session-top"><button class="btn ghost" data-quit="1">Quit</button><div class="progress"><i style="width:${pct(session.idx / total)}%"></i></div><span class="combo${session.combo >= 3 ? ' hot' : ''}">${session.combo >= 2 ? `${session.combo >= 3 ? V.icon('flame', 'sm fill') : ''}×${session.combo} combo · ` : ''}<span class="num">${session.idx + 1}/${total}</span></span></div>`;
  if (id.startsWith('story:')) return head + renderStoryDrillCard(id.slice(6), true);
  const it = C.items[id];
  const node = C.nodeById[it.node]; const first = !seen(id);
  if (first && node.primer && !S.primers[node.id]) return head + `<section class="card">
    <div class="kind"><span class="eyebrow">New · ${esc(C.tiers[it.tier].name)} · ${esc(node.title)}</span>${topicPill(it.tier)}</div>
    ${primerBlock(node)}
    <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn ghost small" data-lesson="${node.id}">Read the full lesson</button><button class="btn primary" data-primer-ok="${node.id}">Got it → first card</button></div>
  </section>`;
  const kindLabel = { recall: first ? 'New card' : 'Review', explain: 'Explain out loud', scenario: 'Scenario' }[it.kind];
  let body = '';
  if (it.kind === 'recall') {
    if (it.type === 'mc') body = `<div class="prompt">${inline(it.prompt)}</div><div class="opts">${mcOrder(it).map((o, k) => `<button class="opt" data-mc="${o.i}"><span class="key">${'ABCDE'[k]}</span><span class="txt">${inline(o.text)}</span></button>`).join('')}</div>`;
    if (it.type === 'tf') body = `<div class="prompt">${inline(it.prompt)}</div><div class="opts"><button class="opt" data-tf="true"><span class="key">T</span><span class="txt">True</span></button><button class="opt" data-tf="false"><span class="key">F</span><span class="txt">False</span></button></div>`;
    if (it.type === 'cloze') body = `<div class="prompt">${inline(it.prompt).replace('___', '<span class="gap">&nbsp;</span>')}</div><div class="row" style="margin-top:16px"><button class="btn primary block" data-reveal="1">Reveal</button></div>`;
  } else if (it.kind === 'scenario') {
    body = `<div class="situation">${inline(it.situation)}</div><div class="prompt">${inline(it.question)}</div><div class="opts">${shuffleStable(it).map((o, i) => `<button class="opt" data-sc="${o._i}"><span class="key">${'ABCD'[i]}</span><span class="txt">${inline(o.text)}</span></button>`).join('')}</div>`;
  } else if (it.kind === 'explain') {
    body = `<div class="prompt">${inline(it.prompt)}</div>
      <div class="timer num" id="timer">${fmtMs(it.seconds * 1000)}</div><div class="timer-bar"><i id="timer-bar"></i></div>
      <div class="hint" style="text-align:center;margin-top:6px">Speak as if the interviewer just asked. Timer starts when you press Start.</div>
      <div id="rec-area" class="row" style="justify-content:center;margin-top:12px"><button class="btn primary big" data-timer-start="${it.seconds}">Start speaking</button></div>
      <div style="margin-top:12px"><label for="keypoints">Key points you hit (optional)</label><textarea id="keypoints" rows="2" placeholder="Short notes while you talk"></textarea></div>
      <div class="row" style="margin-top:12px"><button class="btn block" data-reveal="1" id="done-speaking">Done speaking → show the model answer</button></div>`;
  }
  return head + `<section class="card" data-item="${id}">
    <div class="kind"><span class="eyebrow">${kindLabel} · ${esc(C.tiers[it.tier].name)} · ${esc(node.title)}</span>${topicPill(it.tier)}</div>
    ${body}
    <div id="feedback"></div>
    <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn ghost small" data-skip="${id}">Skip for now</button><button class="btn ghost small" data-lesson="${node.id}">Read the lesson</button></div>
  </section>`;
}
function mcOrder(it) {
  if (!it._mc) it._mc = shuffle(it.options.map((text, i) => ({ text, i })));
  return it._mc;
}
function shuffleStable(it) {
  if (!it._order) it._order = shuffle(it.options.map((o, i) => ({ ...o, _i: i })));
  return it._order;
}
function feedbackHtml(verdictText, ok, why, res, extra = '') {
  const deltas = [];
  if (res.before != null && res.after != null && res.before !== res.after) deltas.push(`<span class="chip ${res.after > res.before ? 'up' : 'down'}">${C.tiers[res.tier].name} ${pct(res.before)}% → ${pct(res.after)}%</span>`);
  else if (res.after != null) deltas.push(`<span class="chip">${C.tiers[res.tier].name} ${pct(res.after)}%</span>`);
  if (res.clean) deltas.push(`<span class="chip hot">clean hit · ${fmtMs(res.ms)}</span>`);
  if (res.xp) deltas.push(`<span class="chip up">+${res.xp} XP</span>`);
  if (session.combo >= 3) deltas.push(`<span class="chip hot">×${session.combo} combo</span>`);
  if (res.nextIn) deltas.push(`<span class="chip">next in ${res.nextIn}</span>`);
  return `<div class="feedback"><div class="verdict" style="color:${ok === true ? 'var(--good)' : ok === false ? 'var(--bad)' : 'var(--warn)'}">${verdictText}</div><div class="why">${inline(why)}</div>${extra}<div class="deltas">${deltas.join('')}</div><div class="row" style="margin-top:12px"><button class="btn primary block" data-next="1">Continue</button></div></div>`;
}
function nextInText(id) { const r = S.cards[id]; if (!r) return ''; if (r.due - Date.now() < 3600000) return 'this session'; const d = Math.round((r.due - Date.now()) / DAY); return d <= 1 ? 'tomorrow' : d + ' days'; }
function answerStatic(it, correct, grade, ms, verdictText, why, extra) {
  const res = recordOutcome(it, correct, ms, grade); res.tier = it.tier; res.ms = ms; res.nextIn = nextInText(it.id);
  session.answered++; if (correct) { session.correct++; session.combo++; session.bestCombo = Math.max(session.bestCombo, session.combo); } else { session.combo = 0; session.retries = session.retries || {}; if ((session.retries[it.id] = (session.retries[it.id] || 0) + 1) <= 2) session.again.push(it.id); }
  if (res.clean) session.clean++; session.xp += res.xp;
  sessionTele({ answered: session.answered }); checkMinimum();
  $('#feedback').innerHTML = feedbackHtml(verdictText, correct ? true : grade === HARD ? null : false, why, res, extra);
  $('[data-next]').focus();
}

// ---- Summary
function renderSummary() {
  const s = lastSession; if (!s) return renderHome();
  const acc = s.answered ? pct(s.correct / s.answered) : 0; const dur = fmtMs((s.ended || Date.now()) - s.started);
  const locked = nextLockedNode(); const d = today(); const ms = minimumStatus();
  const tomorrowDue = dueTomorrow();
  const nextScenario = unseenScenarios()[0] ? C.items[unseenScenarios()[0]] : null;
  const bossNear = activeTiers().map(t => ({ t, s: tierStable(t.id), b: hearingOf(t.id) })).filter(x => !x.b.beaten).sort((a, b) => b.s.f - a.s.f)[0];
  return `
  <section class="panel">
    <div class="eyebrow">Session over · ${dur}</div>
    <div class="summary-big">${acc}%</div>
    <div class="kpis" style="margin-top:14px">
      <div class="kpi"><div class="v num">${s.answered}</div><div class="k">answered</div></div>
      <div class="kpi"><div class="v num">${s.clean}</div><div class="k">clean hits</div></div>
      <div class="kpi"><div class="v num">×${s.bestCombo}</div><div class="k">best combo</div></div>
      <div class="kpi"><div class="v num">+${s.xp}</div><div class="k">XP</div></div>
    </div>
    <p class="small muted" style="margin-top:12px">${d.min ? `Docket cleared. Streak ${streak()}.` : ms.reviews.count ? `${ms.reviews.count} reviews still due today.` : !ms.scenario.done && ms.scenario.needed ? 'One scenario left to clear the docket.' : !ms.story.done && ms.story.needed ? 'One story drill left to clear the docket.' : 'Almost there.'}</p>
    <div class="row" style="margin-top:14px"><button class="btn primary" data-start="${d.min ? 'deep' : 'daily'}">${d.min ? 'One more run' : 'Finish the docket'}</button><button class="btn" data-go="home">Back to today</button>${s.tier ? `<button class="btn" data-topic="${esc(s.tier)}">${esc(C.tiers[s.tier]?.name || '')}</button>` : ''}</div>
  </section>
  <section class="tease">
    <div class="eyebrow">Tomorrow</div>
    ${locked ? `<div class="q">${esc(locked.tease)}</div><div class="small muted" style="margin-top:4px">${esc(C.tiers[locked.tier].name)}: ${esc(locked.title)} is the next locked lesson.</div><div class="lesson blur small" style="margin-top:8px;max-height:60px;overflow:hidden">${paras(locked.lesson.body.slice(0, 260))}</div>` : ''}
    <div class="stack small muted" style="margin-top:10px">
      ${tomorrowDue ? `<span><b class="num">${tomorrowDue}</b> reviews come due tomorrow.</span>` : ''}
      ${nextScenario ? `<span>Next scenario: “${esc(nextScenario.situation.split(/(?<=\.)\s/)[0])}”</span>` : ''}
      ${bossNear ? `<span>${esc(bossNear.t.name)} hearing: <b class="num">${pct(bossNear.s.f)}%</b> stable, unlocks at ${pct(BOSS_UNLOCK_STABLE)}%.</span>` : ''}
    </div>
  </section>`;
}

// ---- Boss
let boss = null;
function startBoss(tid) {
  const pool = shuffle([...(C.bossQ[tid] || [])]);
  if (!pool.length) { toast('No hearing questions loaded for this topic.'); return; }
  boss = { tier: tid, qs: pool.slice(0, 3), idx: 0, ticks: [], phase: 'intro' };
  route = { screen: 'boss' }; render();
}
function renderBoss() {
  if (!boss) return renderLibrary();
  const name = C.tiers[boss.tier].name + ' hearing';
  const totalS = boss.qs.reduce((a, q) => a + q.seconds, 0);
  if (boss.phase === 'intro') return `<section class="panel"><div class="eyebrow">Hearing</div><h1>${esc(name)}</h1><p class="muted" style="margin-top:8px">${boss.qs.length} question${boss.qs.length > 1 ? 's' : ''}, about ${Math.round(totalS / 60)} minutes in all. Answer out loud as in the interview, then score yourself honestly against the rubric. Pass at ${pct(BOSS_PASS)}%. A fail locks this hearing for 24 hours.</p><div class="row" style="margin-top:16px"><button class="btn primary big" data-boss-begin="1">Begin</button><button class="btn" data-topic="${esc(boss.tier)}">Not yet</button></div></section>`;
  if (boss.phase === 'result') {
    const total = boss.ticks.reduce((a, t) => a + t.total, 0), hit = boss.ticks.reduce((a, t) => a + t.hit, 0); const score = total ? hit / total : 0; const pass = score >= BOSS_PASS;
    return `<section class="panel"><div class="eyebrow">${esc(name)}</div><div class="summary-big" style="color:${pass ? 'var(--good)' : 'var(--bad)'}">${pct(score)}%</div><h2 style="margin-top:8px">${pass ? 'Passed. Badge earned.' : 'Not this time.'}</h2><p class="muted" style="margin-top:6px">${pass ? `+${XP.boss} XP.${committedBy()[boss.tier] ? ' The desk can now promote this skill to the CV.' : ''}` : 'Locked for 24 hours. Drill the rubric points you missed and come back.'}</p>
      <div class="stack" style="margin-top:12px">${boss.ticks.map((t, i) => `<div class="small"><b>Q${i + 1}</b> ${esc(boss.qs[i].prompt)} <span class="num muted">${t.hit}/${t.total}</span>${t.missed.length ? `<div class="hint">Missed: ${t.missed.map(esc).join(' · ')}</div>` : ''}</div>`).join('')}</div>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-topic="${esc(boss.tier)}">Back to ${esc(C.tiers[boss.tier].name)}</button></div></section>`;
  }
  const q = boss.qs[boss.idx];
  return `<section class="card">
    <div class="kind"><span class="eyebrow">${esc(name)} · question ${boss.idx + 1}/${boss.qs.length}</span></div>
    <div class="prompt">${esc(q.prompt)}</div>
    <div class="timer num" id="timer">${fmtMs(q.seconds * 1000)}</div><div class="timer-bar"><i id="timer-bar"></i></div>
    <div id="rec-area" class="row" style="justify-content:center;margin-top:12px"><button class="btn primary big" data-timer-start="${q.seconds}">Start speaking</button></div>
    <div style="margin-top:12px"><label for="keypoints">Outline while you talk (optional)</label><textarea id="keypoints" rows="3"></textarea></div>
    <div class="row" style="margin-top:12px"><button class="btn block" data-boss-reveal="1" id="done-speaking">Done speaking → rubric</button></div>
    <div id="feedback"></div>
  </section>`;
}
function bossReveal() {
  stopTimer(); stopRec(); const q = boss.qs[boss.idx];
  $('#feedback').innerHTML = `<div class="model-answer"><b>Strong answer outline.</b> ${inline(q.modelOutline)}</div>
    <div class="rubric">${q.rubric.map((r, i) => `<label><input type="checkbox" data-rub="${i}"> <span>${esc(r)}</span></label>`).join('')}</div>
    <div class="row" style="margin-top:12px"><button class="btn primary block" data-boss-next="1">${boss.idx + 1 < boss.qs.length ? 'Next question' : 'See the verdict'}</button></div>`;
  $('#done-speaking').hidden = true;
}
function bossNext() {
  const q = boss.qs[boss.idx]; const boxes = [...document.querySelectorAll('[data-rub]')];
  const hit = boxes.filter(b => b.checked).length; const missed = boxes.filter(b => !b.checked).map(b => q.rubric[+b.dataset.rub]);
  boss.ticks.push({ hit, total: q.rubric.length, missed });
  boss.idx++;
  if (boss.idx >= boss.qs.length) {
    const total = boss.ticks.reduce((a, t) => a + t.total, 0), h = boss.ticks.reduce((a, t) => a + t.hit, 0); const score = total ? h / total : 0; const pass = score >= BOSS_PASS;
    { const b = S.bosses[boss.tier] = S.bosses[boss.tier] || { attempts: [] }; b.attempts.push({ date: todayStr(), score, pass }); if (pass) { b.beaten = true; b.beatenAt = todayStr(); S.xp += XP.boss; } else b.lockedUntil = Date.now() + BOSS_LOCKOUT_MS; }
    persist('state'); boss.phase = 'result';
  }
  render(); window.scrollTo({ top: 0 });
}

// ---- Stories
function storyStatus(id) { const st = ST.items[id]; if (!st || !st.situation) return { cls: '', label: 'Not written' }; const last = st.ratings?.[st.ratings.length - 1]; if (last == null) return { cls: 'mid', label: 'Written, not drilled' }; return last >= GOOD ? { cls: 'ok', label: 'Solid' } : { cls: 'low', label: 'Needs work' }; }
function renderStories() {
  const stories = C.stories?.stories || [];
  return `
  <section class="panel">
    <div class="panel-head"><h2>Your stories</h2><span class="small muted">${stories.filter(s => ST.items[s.id]?.situation).length}/${stories.length} written</span></div>
    <p class="small muted">${esc(C.stories?.format || '')}</p>
    <p class="hint" style="margin-top:6px">Stories are stored in your private area of the page's database. Nobody else, Claude included, can read them.</p>
  </section>
  <section class="panel"><div class="stack">
    ${stories.map(s => { const st = storyStatus(s.id); const d = ST.items[s.id]; const due = d?.situation && (!d.due || d.due <= endOfToday());
      return `<div class="story"><div class="st"><div class="row" style="gap:8px"><b>${esc(s.title)}</b>${due ? '<span class="pill">due</span>' : ''}</div><div class="b">${esc(s.brief)}</div><div class="hint">${st.label}${d?.ratings?.length ? ` · drilled ${d.ratings.length}×` : ''}</div></div>
        <div class="row" style="gap:6px">${d?.situation ? '' : '<span class="pill st-pill">Not written</span>'}<button class="btn small" data-story-edit="${s.id}">${d?.situation ? 'Edit' : 'Write'}</button>${d?.situation ? `<button class="btn primary small" data-story-drill="${s.id}">Drill</button>` : ''}</div></div>`; }).join('')}
  </div></section>
  ${C.stories?.extra ? `<section class="panel"><div class="eyebrow">Also ready</div><h3>${esc(C.stories.extra.title)}</h3><p class="small muted" style="margin-top:4px">${esc(C.stories.extra.note)}</p></section>` : ''}`;
}
function renderStoryEdit() {
  const s = (C.stories?.stories || []).find(x => x.id === route.story); if (!s) return renderStories();
  const d = ST.items[s.id] || {};
  return `<section class="panel">
    <button class="btn ghost small" data-go="stories">${V.icon('back', 'sm')} Stories</button>
    <h1 style="margin-top:12px">${esc(s.title)}</h1>
    <p class="muted small" style="margin-top:4px">${esc(s.brief)}</p>
    <p class="small" style="margin-top:6px">Answers: ${esc(s.answers)}</p>
    <div class="stack" style="margin-top:14px">
      <div><label for="st-sit">Situation (under 20 seconds: scale, stakes, your role)</label><textarea id="st-sit" rows="3">${esc(d.situation || '')}</textarea></div>
      <div><label for="st-dec">What you decided, and what you rejected</label><textarea id="st-dec" rows="3">${esc(d.decision || '')}</textarea></div>
      <div><label for="st-res">Result with a number</label><textarea id="st-res" rows="2">${esc(d.result || '')}</textarea></div>
      <div><label for="st-hook">One line on why it matters for this role</label><input type="text" id="st-hook" value="${esc(d.hook || '')}"></div>
    </div>
    <div class="panel" style="margin-top:14px;background:var(--bg-2)"><div class="eyebrow">Prompts to mine</div><ul class="small muted" style="margin:6px 0 0;padding-left:18px">${s.prompts.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>
    <div class="row" style="margin-top:14px"><button class="btn primary" data-story-save="${s.id}">Save</button>${d.situation ? `<button class="btn" data-story-drill="${s.id}">Drill it</button>` : ''}</div>
  </section>`;
}
function renderStoryDrill() { return renderStoryDrillCard(route.story, false); }
function renderStoryDrillCard(id, inSession) {
  const s = (C.stories?.stories || []).find(x => x.id === id); if (!s) return renderStories();
  const d = ST.items[id] || {};
  return `<section class="card" data-story="${id}">
    <div class="kind"><span class="eyebrow">Story drill</span><span class="pill">2:00</span></div>
    <div class="prompt">“Tell me about ${esc(s.title.charAt(0).toLowerCase() + s.title.slice(1))}.”</div>
    ${d.hook ? `<p class="small muted" style="margin-top:6px">Land on: ${esc(d.hook)}</p>` : ''}
    <div class="timer num" id="timer">2:00</div><div class="timer-bar"><i id="timer-bar"></i></div>
    <div id="rec-area" class="row" style="justify-content:center;margin-top:12px"><button class="btn primary big" data-timer-start="120">Start speaking</button></div>
    <div class="row" style="margin-top:12px"><button class="btn block" data-story-reveal="${id}" id="done-speaking">Done speaking → compare</button></div>
    <div id="feedback"></div>
    ${inSession ? `<div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn ghost small" data-skip="story:${id}">Skip for now</button></div>` : `<div class="row" style="margin-top:14px"><button class="btn ghost" data-go="stories">Cancel</button></div>`}
  </section>`;
}
function storyReveal(id) {
  stopTimer(); stopRec(); const d = ST.items[id] || {}; const rub = C.stories?.rubric || [];
  const elapsed = window.__lastElapsed || 0;
  $('#feedback').innerHTML = `<div class="model-answer"><b>Your written version.</b><br>${esc(d.situation || '')}<br><br>${esc(d.decision || '')}<br><br>${esc(d.result || '')}</div>
    <div class="rubric">${rub.map((r, i) => `<label><input type="checkbox" data-rub="${i}" ${i === 4 && elapsed > 0 && elapsed <= 125000 ? 'checked' : ''}> <span>${esc(r)}</span></label>`).join('')}</div>
    <div class="hint" style="margin-top:8px">You spoke for ${fmtMs(elapsed)}. Rate the whole thing:</div>
    <div class="rate">${GRADE_LABEL.map((g, i) => `<button class="btn ${['bad', 'warn', 'good', 'info'][i]}" data-story-rate="${i}">${g}<small>${['again tomorrow', '2 days', '3 days', 'before the interview'][i]}</small></button>`).join('')}</div>`;
  $('#done-speaking').hidden = true;
}
function storyRate(id, grade) {
  const d = ST.items[id] = ST.items[id] || {}; d.ratings = d.ratings || []; d.ratings.push(grade);
  const iv = [1, 2, 3, Math.max(3, Math.min(6, daysLeft() - 1))][grade]; d.due = Date.now() + iv * DAY; d.lastDrill = todayStr();
  persist('stories');
  const t = today(); t.story++; S.xp += XP.story; checkMinimum(); persist('state');
  if (session) { session.answered++; session.xp += XP.story; if (grade >= GOOD) { session.correct++; session.combo++; } else session.combo = 0; nextItem(); }
  else { toast(`Story drilled. +${XP.story} XP. Next in ${iv} day${iv > 1 ? 's' : ''}.`); go('stories'); }
}

// ---- Stats
// Topics you have answered anything in, or have on.
const playedTiers = () => C.tierList.filter(t => isActive(t.id) || (S.recent[t.id] || []).length);
function bestStreak() {
  const ds = Object.keys(S.days).filter(k => S.days[k].min).sort(); let best = 0, run = 0, prev = null;
  for (const k of ds) { run = prev && Math.round((parseDate(k) - parseDate(prev)) / DAY) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = k; }
  return best;
}
function renderStats() {
  const vals = Object.values(S.days);
  const totalMs = vals.reduce((a, x) => a + (x.ms || 0), 0);
  const totalAns = vals.reduce((a, x) => a + (x.answered || 0), 0);
  const totalClean = vals.reduce((a, x) => a + (x.cleanHits || 0), 0);
  const activeDays = vals.filter(x => x.answered > 0).length;
  const hours = T.hours || {}; const hmax = Math.max(1, ...Object.values(hours));
  const t = todayStr();
  const heat = lastDays(119).map(k => ({ date: k, n: S.days[k]?.answered || 0, today: k === t, label: parseDate(k).toLocaleDateString([], { month: 'short', day: 'numeric' }) }));
  const items = activeItems(); const nNew = items.filter(id => !seen(id)).length, nStable = items.filter(stable).length, nLearn = items.length - nNew - nStable;
  const fc = forecastChart(14); const p = pace(); const tiers = playedTiers(); const days14 = lastDays(14);
  const row = (name, tid, pts, val, o, need) => { const n = pts.filter(v => v != null).length; const [need0, ...needU] = need.split(' '); const more = Math.max(1, +need0 - n); return `<div class="stat-row"><div class="sn">${esc(name)}</div>${n < 3 ? `<div class="trend-one"><span class="num big">${val}</span><span class="hint">${more} more ${needU.join(' ').replace(/s$/, more === 1 ? '' : 's')} to show a trend</span></div>` : `<div class="trend-line">${V.spark(pts, { ...o, color: tierColor(tid) })}<span class="num small">${val}</span></div>`}</div>`; };
  return `
  <section class="panel">
    <div class="panel-head"><h2>Trends</h2><span class="small muted">all time</span></div>
    <div class="kpis">
      <div class="kpi"><div class="v num">${totalAns}</div><div class="k">answers</div></div>
      <div class="kpi"><div class="v num">${totalClean}</div><div class="k">clean hits</div></div>
      <div class="kpi"><div class="v num">${fmtMs(totalMs)}</div><div class="k">on task</div></div>
      <div class="kpi"><div class="v num">${activeDays}</div><div class="k">active days</div></div>
      <div class="kpi"><div class="v num">${streak()} / ${bestStreak()}</div><div class="k">streak / best</div></div>
    </div>
  </section>
  <section class="panel">
    <div class="panel-head"><h2>Activity</h2><span class="small muted">last 17 weeks</span></div>
    ${V.heatmap(heat)}
    ${activeDays ? '' : '<p class="chart-cap">Every square is a day. Answer a card and today lights up.</p>'}
  </section>
  <div class="dash even">
    <section class="panel">
      <div class="panel-head"><h2>Reviews coming up</h2><span class="small muted num">${fc.total} in 14 days</span></div>
      ${fc.html}
      <p class="chart-cap">${fc.total ? 'Cards due each day. “Now” includes anything overdue.' : 'Nothing scheduled yet. Reviews appear here after your first cards.'}</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Card maturity</h2><span class="small muted num">${items.length} cards on</span></div>
      ${V.donut([{ label: 'Stable', value: nStable, color: 'var(--good)' }, { label: 'Learning', value: nLearn, color: 'var(--c1)' }, { label: 'Not seen', value: nNew, color: 'var(--surface-2)' }], { center: items.length ? `<span class="num">${pct(nStable / items.length)}%</span>` : '' })}
      <p class="chart-cap">${items.length ? 'Stable means right on two different days.' : 'Start a topic and its cards are counted here.'}</p>
    </section>
    <section class="panel span-2">
      <div class="panel-head"><h2>Cards seen</h2><span class="small muted num">${p.seen}/${p.total}</span></div>
      ${(() => { const sr = seenSeries(30); const flat = new Set(sr).size < 2; return `${flat ? `<div class="trend-one"><span class="num big">${p.seen}</span><span class="hint">cards seen so far. Needs a few days of activity for a trend</span></div>` : ''}${V.area(sr, { min: 0, max: Math.max(1, p.total), target: p.total, color: 'var(--c2)', ghost: flat, xl: ['30 days ago', 'today'] })}`; })()}
      <p class="chart-cap" style="margin-top:28px">Dashed line: everything in the topics you have on.</p>
    </section>
    <section class="panel">
      <div class="eyebrow" style="margin-bottom:10px">Accuracy by topic · 14 days</div>
      <div class="stack">${tiers.length ? tiers.map(tt => { const a = recentAcc(tt.id); const pts = days14.map(dt => { const x = S.days[dt]?.tiers?.[tt.id]; return x && x.a ? x.c / x.a : null; }); return row(tt.name, tt.id, pts, a == null ? '—' : pct(a) + '%', { min: 0, max: 1 }, '3 days'); }).join('') : '<p class="small muted">No topics yet. Accuracy lines show up after your first answers.</p>'}</div>
      <p class="hint" style="margin-top:8px">One point per day. The number is your last ${RECENT_WINDOW} answers.</p>
    </section>
    <section class="panel">
      <div class="eyebrow" style="margin-bottom:10px">Speed on correct recall</div>
      <div class="stack">${tiers.length ? tiers.map(tt => { const rt = (S.rt[tt.id] || []).map(x => x / 1000); const med = rt.length ? [...rt].sort((a, b) => a - b)[Math.floor(rt.length / 2)] : null; return row(tt.name, tt.id, rt, med == null ? '—' : med.toFixed(1) + 's', { min: 0, max: Math.max(10, ...rt) }, '3 answers'); }).join('') : '<p class="small muted">Nothing timed yet.</p>'}</div>
      <p class="hint" style="margin-top:8px">Last 20 correct answers per topic. Under ${CLEAN_HIT_MS / 1000}s is a clean hit.</p>
    </section>
    <section class="panel span-2">
      <div class="eyebrow" style="margin-bottom:10px">When you played today</div>
      <div class="hours" role="img" aria-label="Answers by hour today">${Array.from({ length: 24 }, (_, h) => { const v = hours[h] || 0; return `<i class="${v ? 'on' : ''}" title="${h}:00 · ${v}" style="height:${Math.max(6, v / hmax * 100)}%"></i>`; }).join('')}</div>
      <div class="row small muted" style="justify-content:space-between;gap:0;margin-top:4px"><span>0h</span><span>12h</span><span>23h</span></div>
    </section>
  </div>`;
}

// ---- Settings
function renderSettings() {
  const nt = nextTarget();
  return `<section class="panel"><button class="btn ghost small" data-go="home">${V.icon('back', 'sm')} Today</button><h2 style="margin-top:12px">Pace</h2>
    <div class="grid-2" style="margin-top:12px"><div><label for="set-mode">Mode</label><select id="set-mode"><option value="auto" ${!S.settings.mode ? 'selected' : ''}>Auto: sprint toward the next interview, else rolling</option><option value="rolling" ${S.settings.mode === 'rolling' ? 'selected' : ''}>Always rolling</option></select></div><div><label for="set-new">New items per day</label><input type="number" id="set-new" min="0" max="60" value="${esc(newPerDay())}"></div></div>
    <p class="hint" style="margin-top:8px">Now: <b>${rolling() ? 'rolling' : 'sprint'}</b>. ${nt ? `Next interview: ${esc(nt.company)}, ${esc(nt.interview)}.` : 'No interview date on any open application.'} Interview dates come from the desk. Sprinting caps review intervals so every card comes back before the interview; rolling lets them grow to ${ROLLING_MAX_IV} days.</p>
    <div class="row" style="margin-top:14px"><button class="btn primary" data-save-settings="1">Save</button><button class="btn" data-export="1">Export progress</button></div>
    <p class="hint" style="margin-top:8px">The desk reads beaten hearings from this game directly. Export writes the same record, plus every card, to a JSON file.</p>
    <hr><div class="small muted">Storage: ${dbStatus === 'synced' ? 'synced to the server and this browser' : 'this browser only'}. XP ${S.xp}. ${Object.keys(S.cards).length} cards touched. ${activeTiers().length} topics on.</div></section>`;
}

// ---------------------------------------------------------------- recording
async function startRecording(area) {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream); const chunks = [];
    mr.ondataavailable = e => chunks.push(e.data);
    mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); const url = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType })); const a = document.createElement('audio'); a.controls = true; a.src = url; a.style.width = '100%'; area.appendChild(a); };
    mr.start(); return mr;
  } catch { return null; }
}

// ---------------------------------------------------------------- event binding
function bind(root) {
  root.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  root.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => startSession(b.dataset.start, b.dataset.tier)));
  root.querySelectorAll('[data-node]').forEach(b => b.addEventListener('click', () => { const n = C.nodeById[b.dataset.node]; if (nodeUnlocked(n)) go('lesson', { node: n.id }); else toast(`Locked. Finish ${prevNode(n).title} first.`); }));
  root.querySelectorAll('[data-topic]').forEach(b => b.addEventListener('click', () => go('topic', { tier: b.dataset.topic })));
  root.querySelectorAll('[data-learn]').forEach(b => b.addEventListener('click', () => startSession('deep', b.dataset.learn)));
  root.querySelectorAll('[data-unlearn]').forEach(b => b.addEventListener('click', () => { stopLearning(b.dataset.unlearn); toast('Stopped. Your progress stays.'); render(); }));
  root.querySelectorAll('[data-drill]').forEach(b => b.addEventListener('click', () => startNodeDrill(b.dataset.drill)));
  root.querySelectorAll('[data-primer-ok]').forEach(b => b.addEventListener('click', () => { markPrimer(b.dataset.primerOk); render(); window.scrollTo({ top: 0 }); }));
  root.querySelectorAll('[data-lesson]').forEach(b => b.addEventListener('click', () => { if (session) { sessionTele({ end: Date.now(), completed: false, answered: session.answered, quitAt: session.idx, toLesson: true }); session = null; } go('lesson', { node: b.dataset.lesson }); }));
  root.querySelectorAll('[data-boss]').forEach(b => b.addEventListener('click', () => startBoss(b.dataset.boss)));
  root.querySelectorAll('[data-boss-begin]').forEach(b => b.addEventListener('click', () => { boss.phase = 'q'; render(); }));
  root.querySelectorAll('[data-boss-reveal]').forEach(b => b.addEventListener('click', bossReveal));
  root.querySelectorAll('[data-quit]').forEach(b => b.addEventListener('click', () => endSession(false)));
  root.querySelectorAll('[data-skip]').forEach(b => b.addEventListener('click', () => skipItem(b.dataset.skip)));
  root.querySelectorAll('[data-story-edit]').forEach(b => b.addEventListener('click', () => go('storyEdit', { story: b.dataset.storyEdit })));
  root.querySelectorAll('[data-story-drill]').forEach(b => b.addEventListener('click', () => go('storyDrill', { story: b.dataset.storyDrill })));
  root.querySelectorAll('[data-story-save]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.storySave; const d = ST.items[id] = ST.items[id] || {};
    d.situation = $('#st-sit').value.trim(); d.decision = $('#st-dec').value.trim(); d.result = $('#st-res').value.trim(); d.hook = $('#st-hook').value.trim();
    if (!d.due && d.situation) d.due = Date.now();
    persist('stories'); toast('Saved.'); go('stories');
  }));
  root.querySelectorAll('[data-story-reveal]').forEach(b => b.addEventListener('click', () => storyReveal(b.dataset.storyReveal)));
  root.querySelectorAll('[data-save-settings]').forEach(b => b.addEventListener('click', () => {
    const m = $('#set-mode')?.value; S.settings.mode = m === 'auto' ? undefined : m;
    const n = parseInt($('#set-new')?.value, 10); S.settings.newPerDay = Number.isFinite(n) && n >= 0 ? n : undefined;
    persist('state'); toast('Settings saved.'); go('home');
  }));
  root.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', () => {
    const payload = { exportedAt: new Date().toISOString(), tiers: C.tierList.map(t => ({ id: t.id, name: t.name, beaten: !!S.bosses[t.id]?.beaten, beatenAt: S.bosses[t.id]?.beatenAt || null, stable: tierStable(t.id) })), state: S };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `brian-brennt-progress-${todayStr()}.json`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('Progress exported.');
  }));
  root.querySelectorAll('[data-timer-start]').forEach(b => b.addEventListener('click', async () => {
    const secs = +b.dataset.timerStart; const area = $('#rec-area');
    b.disabled = true; b.textContent = 'Speaking…';
    currentRec = await startRecording(area);
    if (!currentRec) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = 'Microphone is not available in this viewer. Use your phone\'s voice memo app if you want playback.'; area.appendChild(h); }
    window.__lastElapsed = 0;
    runTimer(secs, (el, left) => { window.__lastElapsed = el; const t = $('#timer'); if (!t) { stopTimer(); return; } t.textContent = fmtMs(Math.abs(left)); t.classList.toggle('over', left < 0); const bar = $('#timer-bar'); if (bar) bar.style.width = clamp(left / (secs * 1000), 0, 1) * 100 + '%'; });
  }));
  // in-session answers
  const card = root.querySelector('.card[data-item]');
  if (card) {
    const it = C.items[card.dataset.item]; const t0 = Date.now();
    card.querySelectorAll('[data-mc]').forEach(b => b.addEventListener('click', () => {
      const i = +b.dataset.mc; const ok = i === it.answer; const ms = Date.now() - t0;
      card.querySelectorAll('[data-mc]').forEach(x => { x.disabled = true; if (+x.dataset.mc === it.answer) x.classList.add('correct'); else if (+x.dataset.mc === i) x.classList.add('wrong'); });
      answerStatic(it, ok, ok ? (ms < CLEAN_HIT_MS ? EASY : GOOD) : AGAIN, ms, ok ? 'Correct' : 'Not quite', it.why);
    }));
    card.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.tf === 'true'; const ok = v === it.answer; const ms = Date.now() - t0;
      card.querySelectorAll('[data-tf]').forEach(x => { x.disabled = true; if ((x.dataset.tf === 'true') === it.answer) x.classList.add('correct'); else if (x.dataset.tf === b.dataset.tf) x.classList.add('wrong'); });
      answerStatic(it, ok, ok ? (ms < CLEAN_HIT_MS ? EASY : GOOD) : AGAIN, ms, ok ? 'Correct' : 'Not quite', it.why);
    }));
    card.querySelectorAll('[data-sc]').forEach(b => b.addEventListener('click', () => {
      const i = +b.dataset.sc; const o = it.options[i]; const ms = Date.now() - t0;
      card.querySelectorAll('[data-sc]').forEach(x => { x.disabled = true; const v = it.options[+x.dataset.sc].verdict; if (v === 'best') x.classList.add('correct'); else if (+x.dataset.sc === i) x.classList.add(v === 'ok' ? 'ok' : 'wrong'); });
      const grade = o.verdict === 'best' ? (ms < 20000 ? EASY : GOOD) : o.verdict === 'ok' ? HARD : AGAIN;
      const others = it.options.map((x, k) => k === i ? '' : `<div class="small" style="margin-top:6px"><b style="color:${x.verdict === 'best' ? 'var(--good)' : x.verdict === 'ok' ? 'var(--warn)' : 'var(--bad)'}">${x.verdict}</b> · ${inline(x.why)}</div>`).join('');
      answerStatic(it, o.verdict === 'best', grade, ms, o.verdict === 'best' ? 'Best call' : o.verdict === 'ok' ? 'Defensible, not best' : 'That would hurt', o.why, `<div style="margin-top:8px">${others}</div>`);
    }));
    card.querySelectorAll('[data-reveal]').forEach(b => b.addEventListener('click', () => {
      stopTimer(); stopRec(); const ms = Date.now() - t0; b.closest('.row').hidden = true;
      if (it.kind === 'recall') {
        const gap = card.querySelector('.gap'); if (gap) { gap.textContent = it.answer; gap.style.color = 'var(--accent-2)'; }
        $('#feedback').innerHTML = `<div class="feedback"><div class="why">${inline(it.why)}</div><div class="hint" style="margin-top:8px">Did you have it?</div><div class="rate">${GRADE_LABEL.map((g, i) => `<button class="btn ${['bad', 'warn', 'good', 'info'][i]}" data-rate="${i}">${g}</button>`).join('')}</div></div>`;
      } else {
        $('#feedback').innerHTML = `<div class="model-answer"><b>Model answer.</b> ${inline(it.modelAnswer)}</div><div class="rubric">${it.rubric.map((r, i) => `<label><input type="checkbox" data-rub="${i}"> <span>${esc(r)}</span></label>`).join('')}</div><div class="hint" style="margin-top:8px">Spoke for ${fmtMs(window.__lastElapsed || 0)}. Rate it:</div><div class="rate">${GRADE_LABEL.map((g, i) => `<button class="btn ${['bad', 'warn', 'good', 'info'][i]}" data-rate="${i}">${g}<small>${['again soon', 'in a day', 'a few days', 'before the interview'][i]}</small></button>`).join('')}</div>`;
      }
      $('#feedback').querySelectorAll('[data-rate]').forEach(rb => rb.addEventListener('click', () => {
        const g = +rb.dataset.rate; const ticked = [...$('#feedback').querySelectorAll('[data-rub]')].filter(x => x.checked).length;
        const label = g === AGAIN ? 'Again' : g === HARD ? 'Hard' : g === GOOD ? 'Good' : 'Easy';
        const why = it.kind === 'recall' ? it.why : `${ticked}/${it.rubric.length} rubric points. ${g >= GOOD ? 'Keep the structure; tighten the example.' : 'Reread the lesson, then try the prompt again tomorrow.'}`;
        $('#feedback').innerHTML = ''; answerStatic(it, g >= GOOD, g, ms, label, why);
      }));
    }));
  }
  root.querySelectorAll('[data-reload]').forEach(b => b.addEventListener('click', () => location.reload()));
}
// Delegated handlers for controls inserted after render (feedback panels). Bound once.
function bindDelegated(main) {
  main.addEventListener('click', (e) => {
    if (e.target.closest('[data-next]')) { nextItem(); return; }
    if (e.target.closest('[data-boss-next]')) { bossNext(); return; }
    const sr = e.target.closest('[data-story-rate]'); if (sr) { storyRate(sr.closest('[data-story]').dataset.story, +sr.dataset.storyRate); }
  });
}

// ---------------------------------------------------------------- boot
function tabFromHash() { const h = (location.hash || '').replace('#', ''); const x = TAB_ALIAS[h] || h; return TABS.some(t => t.id === x) ? x : null; }
async function boot(hot) {
  loadLocal();
  if (T.date !== todayStr()) T = defaultTele(todayStr());
  T.opens++; teleHour(); persist('tele');
  await loadContent();
  normalize();
  const h = tabFromHash(); if (h) route = { screen: h };
  if (hot?.route && !hot.session) route = TAB_ALIAS[hot.route.screen] ? { screen: TAB_ALIAS[hot.route.screen] } : hot.route;
  bindDelegated($('#main'));
  render();
  connectDb();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { T.timeOnPage += Date.now() - pageShownAt; if (session && !session.done) sessionTele({ hiddenAt: session.idx }); persist('tele'); }
    else { pageShownAt = Date.now(); teleHour(); if (T.date !== todayStr()) { T = defaultTele(todayStr()); T.opens++; persist('tele'); render(); } }
  });
  const net = () => document.body.classList.toggle('offline', navigator.onLine === false); net(); addEventListener('online', net); addEventListener('offline', net);
  window.addEventListener('hashchange', () => { const x = tabFromHash(); if (x && x !== route.screen) go(x); });
  if (window.claude?.hot?.snapshot) window.claude.hot.snapshot(() => ({ route: TABS.some(t => t.id === route.screen) ? route : { screen: 'home' } }));
}
const start = (data) => boot(data || {});
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
})();
