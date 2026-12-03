/* visuals.js — inline SVG/CSS charts and the node.visual showcase renderer for the game. No libraries.
   Everything returns HTML strings; app.js drops them into the page. Animations live in styles.css and are
   switched off under prefers-reduced-motion. Exposes window.BBViz. */
(() => {
'use strict';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const num = (n, d = 0) => (Number.isFinite(+n) ? +n : d);
const TIER = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'];
const hue = (i) => TIER[((i % 6) + 6) % 6];

// ------------------------------------------------------------ icons (24px stroke set, no emoji)
const P = {
  flame: '<path d="M12 2.5c.6 3.2 4.5 5 4.5 9.7a4.5 4.5 0 0 1-9 0c0-1.7.7-3 1.7-4.1.2 1.5 1 2.4 2.1 2.4 1.3 0 1.8-1.7.7-3.8-.6-1.4-.7-3.1 0-4.2Z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  today: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>',
  library: '<path d="M5 4h4v16H5zM10 4h4v16h-4z"/><path d="m15.5 5.5 3.5-1 3 15-3.5 1z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  trends: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  wifioff: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 4-2.4M16 10.3a10 10 0 0 1 3 2.2M12 20h.01"/>',
  bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  logo: '<path d="M7 4h6.5a4 4 0 0 1 1.6 7.6A4.2 4.2 0 0 1 14 20H7z"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
};
const icon = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

// ------------------------------------------------------------ charts
// Progress ring with a label in the middle. value 0..1.
function ring({ value = 0, size = 120, stroke = 10, color = 'var(--accent)', label = '', sub = '', cls = '', title = '' }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = clamp(num(value), 0, 1);
  return `<div class="ringc ${cls}" style="width:${size}px;height:${size}px" ${title ? `role="img" aria-label="${esc(title)}"` : 'aria-hidden="true"'}>
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
    <circle class="val" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" stroke="${color}" style="--c:${c.toFixed(1)};--off:${(c * (1 - v)).toFixed(1)}"/></svg>
    <div class="ringc-in"><b>${label}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
}

// Vertical columns. items: [{label, value, hl}]. ghost draws a placeholder (empty state).
function columns(items, { ghost = false, unitless = true } = {}) {
  const max = Math.max(1, ...items.map(i => num(i.value)));
  return `<div class="cols${ghost ? ' ghost' : ''}" role="img" aria-label="${esc(items.map(i => `${i.label}: ${num(i.value)}`).join(', '))}">${items.map((it, k) => {
    const h = ghost ? [30, 55, 40, 70, 45, 25, 35][k % 7] : (num(it.value) ? Math.max(6, num(it.value) / max * 100) : 0);
    return `<div class="c"><span class="v">${ghost ? '' : (num(it.value) || '')}</span><i class="bar${it.hl ? ' hl' : ''}${!ghost && !num(it.value) ? ' zero' : ''}" style="height:${h}%;--i:${k}"></i><span class="l${it.hl ? ' hl' : ''}">${esc(it.label)}</span></div>`;
  }).join('')}</div>`;
}

// Mastery row: stable (good) inside seen (topic hue) over a track.
function masteryRow({ name, seen = 0, stable = 0, color = 'var(--c1)', attrs = '', tag = 'button' }) {
  const s = clamp(num(seen), 0, 1), st = clamp(num(stable), 0, s || 1);
  return `<${tag} class="mrow" ${attrs} style="--tc:${color}"><span class="mn">${esc(name)}</span>
    <span class="mtrack" role="img" aria-label="${Math.round(s * 100)}% seen, ${Math.round(st * 100)}% stable"><i class="st" style="width:${st * 100}%"></i><i class="sn" style="width:${(s - st) * 100}%"></i></span>
    <span class="mp num">${Math.round(s * 100)}%</span></${tag}>`;
}

// Activity heatmap, weeks x 7. days: [{date:'YYYY-MM-DD', n, label}] oldest first, ending today; level by n.
function heatmap(days, { cell = 14, gap = 3, levels = [1, 6, 15, 30] } = {}) {
  if (!days.length) return '';
  const first = new Date(days[0].date + 'T00:00:00'); const pad = (first.getDay() + 6) % 7;   // Monday first
  const cells = Array(pad).fill(null).concat(days); const weeks = Math.ceil(cells.length / 7);
  const left = 14, top = 12, W = left + weeks * (cell + gap), H = top + 7 * (cell + gap);
  let out = ''; let lastM = -1;
  cells.forEach((d, i) => {
    if (!d) return; const w = Math.floor(i / 7), r = i % 7; const x = left + w * (cell + gap), y = top + r * (cell + gap);
    const lv = d.n <= 0 ? 0 : d.n < levels[1] ? 1 : d.n < levels[2] ? 2 : d.n < levels[3] ? 3 : 4;
    out += `<rect class="${lv ? 'l' + lv : ''}${d.today ? ' today' : ''}" x="${x}" y="${y}" width="${cell}" height="${cell}"><title>${esc(d.label)}: ${d.n} answered</title></rect>`;
    const m = +d.date.slice(5, 7); if (r === 0 && m !== lastM) { lastM = m; out += `<text x="${x}" y="8">${['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m]}</text>`; }
  });
  out += ['M', 'W', 'F'].map((l, k) => `<text x="0" y="${top + k * 2 * (cell + gap) + cell - 3 + (cell + gap)}">${l}</text>`).join('');
  return `<svg class="hm" style="max-width:${Math.round(W * 22 / cell)}px" viewBox="0 0 ${W} ${H}" role="img" aria-label="Answers per day, last ${days.length} days">${out}</svg>
    <div class="hm-scale"><span>less</span><i></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>more</span></div>`;
}

// Donut with a legend. parts: [{label, value, color}]
function donut(parts, { size = 120, stroke = 16, center = '' } = {}) {
  const total = parts.reduce((a, p) => a + num(p.value), 0); const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  let acc = 0; const segs = total ? parts.filter(p => num(p.value) > 0).map(p => {
    const len = num(p.value) / total * c; const s = `<circle class="seg-c" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" stroke="${p.color}" style="--c:${c.toFixed(1)};--off:0" stroke-dasharray="${Math.max(0, len - 2).toFixed(1)} ${c.toFixed(1)}" stroke-dashoffset="${(-acc).toFixed(1)}"/>`; acc += len; return s;
  }).join('') : '';
  return `<div class="donut${total ? '' : ' empty-d'}"><div class="ringc md" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(parts.map(p => `${p.label} ${num(p.value)}`).join(', '))}"><circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>${segs}</svg><div class="ringc-in"><b>${center}</b></div></div>
    <div class="dlist">${parts.map(p => `<div><i class="dot" style="background:${p.color}"></i>${esc(p.label)}<b>${num(p.value)}</b></div>`).join('')}</div></div>`;
}

// Area/line chart. pts: numbers or null, oldest first. target draws a dashed ceiling. xl: [left label, right label].
function area(pts, { min = 0, max = 1, color = 'var(--c1)', target = null, ghost = false, xl = [] } = {}) {
  const W = 300, H = 100, n = Math.max(2, pts.length); const X = (i) => i / (n - 1) * W; const rng = (max - min) || 1; const Y = (v) => H - 6 - clamp((v - min) / rng, 0, 1) * (H - 12);
  const valid = pts.map((v, i) => [i, v]).filter(p => p[1] != null && Number.isFinite(p[1]));
  const grid = [0.25, 0.5, 0.75].map(f => `<line class="gl" x1="0" x2="${W}" y1="${H * f}" y2="${H * f}"/>`).join('');
  let body = '', end = '';
  if (ghost || !valid.length) body = `<path class="ln" d="M0 ${H * .7} C ${W * .3} ${H * .75}, ${W * .5} ${H * .35}, ${W} ${H * .3}" stroke="var(--line)"/>`;
  else {
    const d = valid.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
    const last = valid[valid.length - 1];
    body = `<path class="fl" d="${d} L${X(last[0]).toFixed(1)} ${H} L${X(valid[0][0]).toFixed(1)} ${H}Z" fill="${color}"/><path class="ln" d="${d}" stroke="${color}"/>`;
    end = `<i class="end" style="left:${X(last[0]) / W * 100}%;top:${Y(last[1]) / H * 100}%;background:${color};color:${color}"></i>`;
  }
  if (target != null) body += `<line class="tg" x1="0" x2="${W}" y1="${Y(target).toFixed(1)}" y2="${Y(target).toFixed(1)}"/>`;
  return `<div class="area${ghost || !valid.length ? ' ghost' : ''}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${grid}${body}</svg>${end}${xl.length ? `<div class="ax"><span>${esc(xl[0])}</span><span>${esc(xl[1])}</span></div>` : ''}</div>`;
}

// Tiny line for a row. pts: numbers|null.
function spark(pts, { min = 0, max = 1, color = 'var(--c1)' } = {}) {
  const W = 200, H = 38, n = Math.max(2, pts.length); const X = (i) => 4 + i / (n - 1) * (W - 8); const Y = (v) => H - 5 - clamp((v - min) / ((max - min) || 1), 0, 1) * (H - 10);
  const valid = pts.map((v, i) => [i, v]).filter(p => p[1] != null);
  if (!valid.length) return `<div class="spark-wrap"><svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="var(--line)" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/></svg></div>`;
  const d = valid.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' '); const last = valid[valid.length - 1];
  return `<div class="spark-wrap"><svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>
    <i style="position:absolute;width:7px;height:7px;border-radius:50%;background:${color};left:${X(last[0]) / W * 100}%;top:${Y(last[1]) / H * 100}%;transform:translate(-50%,-50%)"></i></div>`;
}

// ------------------------------------------------------------ node.visual renderer
const list = (a, max = 12) => (Array.isArray(a) ? a : []).filter(x => x && typeof x === 'object').slice(0, max);
const head = (v, kind) => `<figcaption class="viz-head"><span class="eyebrow">${kind}</span>${v.title ? `<h3>${txt(v.title)}</h3>` : ''}</figcaption>`;
const cap = (v) => (v.caption ? `<p class="viz-cap">${txt(v.caption)}</p>` : '');
const wrap = (v, kind, cls, body) => `<figure class="viz viz-${cls}">${head(v, kind)}${body}${cap(v)}</figure>`;

const KINDS = {
  flow(v) {
    const st = list(v.steps); if (st.length < 2) return '';
    const cols = st.length <= 3 ? st.length : st.length === 4 ? 2 : 3;
    return wrap(v, 'Flow', 'flow', `<ol class="flow" style="--n:${st.length};--cols:${cols}">${st.map((s, i) => `<li class="${i % cols === cols - 1 ? 'end' : ''}" style="--i:${i};--n:${st.length}"><div class="flow-step" style="--i:${i};--n:${st.length};--tc:${hue(i)}"><span class="n">${i + 1}</span><b>${txt(s.label)}</b>${s.note ? `<small>${txt(s.note)}</small>` : ''}</div>${i < st.length - 1 ? '<span class="flow-link" aria-hidden="true"></span>' : ''}</li>`).join('')}</ol>`);
  },
  layers(v) {
    const ls = list(v.layers); if (ls.length < 2) return '';
    return wrap(v, 'Layers', 'layers', `<div class="layers">${ls.map((l, i) => { const t = ls.length > 1 ? i / (ls.length - 1) : 0; return `<div class="layer" style="--i:${i};--lc:color-mix(in srgb, var(--c1) ${Math.round((1 - t) * 100)}%, var(--c2))"><b>${txt(l.label)}</b>${l.note ? `<small>${txt(l.note)}</small>` : ''}</div>`; }).join('')}</div>`);
  },
  compare(v) {
    const cols = (Array.isArray(v.columns) ? v.columns : []).slice(0, 4).map(String); const rows = list(v.rows, 14); if (cols.length < 2 || !rows.length) return '';
    return wrap(v, 'Compare', 'compare', `<div class="cmp" style="--cols:${cols.length}"><div class="h corner" style="--tc:transparent;background:var(--bg-2)"></div>${cols.map((c, i) => `<div class="h" style="--tc:${hue(i)}">${txt(c)}</div>`).join('')}${rows.map((r, k) => `<div class="rl" style="--i:${k}">${txt(r.label)}</div>${cols.map((_, i) => `<div style="--i:${k}">${txt((r.cells || [])[i] ?? '')}</div>`).join('')}`).join('')}</div>`);
  },
  bars(v) {
    const it = list(v.items, 14).filter(x => Number.isFinite(+x.value)); if (!it.length) return '';
    const abs = it.map(x => Math.abs(+x.value)); const max = Math.max(...abs, 1e-9);
    const pos = abs.filter(a => a > 0); const min = pos.length ? Math.min(...pos) : 1;
    const log = pos.length > 1 && max / min > 50; const unit = v.unit ? ` <small>${esc(v.unit)}</small>` : '';
    const frac = (a) => { if (!(a > 0)) return 0; if (!log) return a / max; const lm = Math.log10(max / min) + 0.35; return (Math.log10(a / min) + 0.35) / lm; };
    const mult = (a) => { if (!log || !(a > 0)) return ''; const m = a / min; return `<small class="vx">×${m >= 10 ? Math.round(m).toLocaleString('en') : +m.toFixed(1)}</small>`; };
    return wrap(v, 'Chart', 'bars', `<div class="vbars">${it.map((x, i) => `<div class="vbar${x.highlight === true ? ' hi' : ''}"><span class="vl">${txt(x.label)}</span><span class="vt"><i style="width:max(6px, ${(frac(abs[i]) * 100).toFixed(2)}%);--i:${i}"></i></span><span class="vv">${+x.value}${unit}${mult(abs[i])}</span></div>`).join('')}</div>${log ? '<p class="vnote">Log scale: bar length grows slower than the value, so small values stay visible.</p>' : ''}`);
  },
  cycle(v) {
    const st = list(v.steps, 8); const n = st.length; if (n < 3) return '';
    const cx = 110, cy = 110, R = 78; const pos = (k, rr = R) => { const a = -Math.PI / 2 + k * 2 * Math.PI / n; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a), a]; };
    const arrows = st.map((_, k) => { const [x, y, a] = pos(k + .5); const t = a + Math.PI / 2; const p = (d, o) => `${(x + d * Math.cos(t + o)).toFixed(1)},${(y + d * Math.sin(t + o)).toFixed(1)}`; return `<polygon class="ar" points="${p(6, 0)} ${p(5, 2.5)} ${p(5, -2.5)}"/>`; }).join('');
    const nodes = st.map((_, k) => { const [x, y] = pos(k); return `<circle class="nd" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="15" stroke="${hue(k)}"/><text class="nt" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${k + 1}</text>`; }).join('');
    return wrap(v, 'Loop', 'cycle', `<div class="cyc" style="--n:${n}"><svg viewBox="0 0 220 220" role="img" aria-label="Loop of ${n} steps"><circle class="ring-l" cx="${cx}" cy="${cy}" r="${R}"/>${arrows}<g class="orbit"><circle cx="${cx}" cy="${cy - R}" r="4.5"/></g>${nodes}<text class="mid" x="${cx}" y="${cy + 4}">REPEAT</text></svg>
      <ol>${st.map((s, k) => `<li style="--tc:${hue(k)}"><span class="n">${k + 1}</span><div><b>${txt(s.label)}</b>${s.note ? `<small>${txt(s.note)}</small>` : ''}</div></li>`).join('')}<li class="rep" aria-hidden="true">${icon('repeat', 'sm')}<span>Back to step 1, and around again</span></li></ol></div>`);
  },
};
// node.visual -> html, or '' (nothing, or an unknown kind).
function visual(v) {
  if (!v || typeof v !== 'object') return '';
  const fn = KINDS[v.kind]; if (!fn) return '';
  try { return fn(v); } catch { return ''; }
}

window.BBViz = { icon, ring, columns, masteryRow, heatmap, donut, area, spark, visual, hue };
})();
