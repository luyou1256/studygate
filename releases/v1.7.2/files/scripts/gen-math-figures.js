'use strict';

/**
 * 小学数学「图形题」试点生成器（不调用 AI，纯代码绘制内联 SVG + 参数化出题）。
 * 图形与答案由同一组参数计算，保证图文一致、答案唯一可验证。
 * 输出 src/math-figures.json，字段比常规题库多 figure（SVG 源码字符串）。
 * 用法：node scripts/gen-math-figures.js
 */
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'src', 'math-figures.json');
const W = 520;
const H = 260;
const C = {
  ink: '#1f2937', line: '#475569', grid: '#dbe3ee', blue: '#2563eb',
  red: '#dc2626', green: '#16a34a', amber: '#ea580c', pale: '#dbeafe',
  paleR: '#fee2e2', paleG: '#dcfce7', paleA: '#fef3c7'
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const svg = (inner, w = W, h = H) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="xMidYMid meet"><rect width="${w}" height="${h}" rx="12" fill="#f8fafc"/>${inner}</svg>`;
const T = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size || 17}" fill="${o.fill || C.ink}" text-anchor="${o.anchor || 'start'}" font-family="system-ui,-apple-system,Microsoft YaHei,sans-serif"${o.weight ? ' font-weight="' + o.weight + '"' : ''}>${esc(s)}</text>`;
const L = (x1, y1, x2, y2, o = {}) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.stroke || C.line}" stroke-width="${o.w || 2}"${o.dash ? ' stroke-dasharray="' + o.dash + '"' : ''}${o.cap ? ' stroke-linecap="round"' : ''}/>`;
const R = (x, y, w, h, o = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"${o.rx ? ' rx="' + o.rx + '"' : ''}${o.dash ? ' stroke-dasharray="' + o.dash + '"' : ''}/>`;
const Ci = (x, y, r, o = {}) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"/>`;
const P = (pts, o = {}) =>
  `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"/>`;
const Path = (d, o = {}) =>
  `<path d="${d}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"/>`;
const arc = (cx, cy, r, a0, a1) => {
  const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 >= a0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};

const BANK = [];
function add(o) {
  // 文本题统一带填空线；同年级同题干的图形题按「第 N 幅图」区分，避免导入时互相覆盖
  if ((o.type === 'fill' || o.type === 'short') && !/______/.test(o.prompt)) {
    o.prompt = o.prompt.replace(/[？?]\s*$/, '') + '？答案是______。';
    if (!/______/.test(o.prompt)) o.prompt += '答案是______。';
  }
  BANK.push(o);
}
function dedupePrompts(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.grade + '\u0001' + r.prompt.replace(/\s+/g, '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.forEach((r, i) => { r.prompt = `（图 ${i + 1}）` + r.prompt; });
  }
}
const q = (grade, lesson, type, prompt, options, answer, explanation, figure) =>
  ({ grade, subject: '数学', type, prompt, options, answer: String(answer), explanation, unit: '数学图形', lesson, term: null, figure });

/** 选择题：正确项按 seed 旋转，避免总在同一位置 */
function choice(grade, lesson, prompt, correct, wrongs, explanation, figure, seed = 0) {
  const opts = [correct, ...wrongs];
  const k = seed % 4;
  const rotated = [...opts.slice(4 - k), ...opts.slice(0, 4 - k)];
  return q(grade, lesson, 'choice', prompt, rotated, rotated.indexOf(correct), explanation, figure);
}
/** 小数答案补等价写法（6|6.0|6.00），避免孩子多写小数位被判错 */
const numAns = (v) => {
  const s = String(v);
  if (!/\.\d+$/.test(s)) return s;
  const alts = [s];
  let t = s;
  while (t.endsWith('0')) { t = t.slice(0, -1); if (t.endsWith('.')) break; alts.push(t); }
  if (t.endsWith('.')) alts.push(t.slice(0, -1));
  return [...new Set(alts)].join('|');
};
const judge = (grade, lesson, prompt, truth, explanation, figure) =>
  q(grade, lesson, 'judge', prompt, ['对', '错'], truth ? 0 : 1, explanation, figure);
const fill = (grade, lesson, prompt, answer, explanation, figure) =>
  q(grade, lesson, 'fill', prompt, null, answer, explanation, figure);

// ---------------------------------------------------------------- 1 年级
function dots(grade, lesson, n, color = C.blue, seed = 0) {
  let s = '';
  const perRow = Math.ceil(n / 2);
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const count = row === 0 ? Math.min(perRow, n) : n - perRow;
    const x0 = (W - count * 62) / 2 + 31;
    s += Ci(x0 + col * 62, 88 + row * 78, 19, { fill: color, stroke: C.ink, sw: 1.5 });
  }
  return svg(T(20, 30, '数一数', { size: 15, fill: C.line }) + s);
}
for (const [i, n] of [5, 6, 7, 8, 9, 10].entries()) {
  const f = dots(1, '数一数', n);
  if (i % 2 === 0) {
    add(fill(1, '数一数（看图数数）', '看图：图中一共有______个圆点。', n, `一个一个数，共 ${n} 个。`, f));
  } else {
    add(choice(1, '数一数（看图数数）', '看图：图中一共有多少个圆点？', `${n}个`, [`${n - 1}个`, `${n + 1}个`, `${n + 2}个`], `一个一个数，共 ${n} 个。`, f, i));
  }
}

function compareRows(a, b) {
  let s = T(20, 30, '比多少', { size: 15, fill: C.line });
  const step = Math.min(58, 400 / Math.max(a, b));
  for (let i = 0; i < a; i++) s += Ci(60 + i * step, 90, 16, { fill: C.pale, stroke: C.blue, sw: 2 });
  for (let i = 0; i < b; i++) s += Ci(60 + i * step, 170, 16, { fill: C.paleR, stroke: C.red, sw: 2 });
  s += T(24, 95, '第一行', { size: 14, fill: C.blue });
  s += T(24, 175, '第二行', { size: 14, fill: C.red });
  return svg(s);
}
for (const [a, b] of [[3, 5], [4, 7], [6, 9], [5, 8]]) {
  const f = compareRows(a, b);
  add(fill(1, '比多少（一一对应）', '看图：第二行比第一行多______个圆点。', b - a, `一行一行对齐数，${b}-${a}=${b - a} 个。`, f));
}

function splitDots(a, b) {
  let s = T(20, 30, '分与合', { size: 15, fill: C.line });
  const n = a + b;
  const step = Math.min(58, 440 / n);
  const x0 = (W - n * step) / 2 + step / 2;
  for (let i = 0; i < n; i++) s += Ci(x0 + i * step, 140, 18, { fill: i < a ? C.pale : C.paleR, stroke: i < a ? C.blue : C.red, sw: 2 });
  s += T(W / 2, 215, `蓝色 ${a} 个，红色 ${b} 个`, { size: 16, anchor: 'middle' });
  return svg(s);
}
for (const [a, b] of [[2, 3], [4, 2], [3, 4], [5, 3]]) {
  const f = splitDots(a, b);
  add(choice(1, '分与合（看图列式）', '看图：蓝色和红色圆点合起来一共多少个？', `${a + b}个`, [`${a + b - 1}个`, `${a + b + 1}个`, `${Math.abs(a - b)}个`], `${a}+${b}=${a + b} 个。`, f, a));
}

const POS = ['左上', '上', '右上', '左', '中', '右', '左下', '下', '右下'];
function posGrid(target, other) {
  let s = T(20, 30, '位置', { size: 15, fill: C.line });
  const x0 = 180, y0 = 45, cell = 56;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s += R(x0 + c * cell, y0 + r * cell, cell, cell, { sw: 1.5, stroke: C.grid });
  const center = [x0 + cell * 1.5, y0 + cell * 1.5];
  const tc = [target % 3, Math.floor(target / 3)];
  const oc = [other % 3, Math.floor(other / 3)];
  s += T(x0 + oc[0] * cell + cell / 2, y0 + oc[1] * cell + cell / 2 + 8, '●', { size: 30, anchor: 'middle', fill: C.blue });
  s += T(x0 + tc[0] * cell + cell / 2, y0 + tc[1] * cell + cell / 2 + 8, '▲', { size: 26, anchor: 'middle', fill: C.red });
  s += T(24, 230, '● 是蓝圆点，▲ 是红三角', { size: 14, fill: C.line });
  void center;
  return svg(s);
}
for (const [i, [t, o, label]] of [[1, 4, '上'], [3, 4, '左'], [5, 4, '右'], [7, 4, '下']].entries()) {
  const f = posGrid(t, o);
  add(choice(1, '位置（上下左右）', '看图：红三角在蓝圆点的哪一面？', `${label}面`, ['上面', '下面', '左面', '右面'].filter((x) => x !== `${label}面`).slice(0, 3), `以蓝圆点为中心，红三角在它的${label}面。`, f, i));
}

// ---------------------------------------------------------------- 2 年级
function arrayMul(r, c) {
  let s = T(20, 30, '看图列式', { size: 15, fill: C.line });
  const step = Math.min(52, 380 / c), x0 = (W - c * step) / 2 + step / 2, y0 = 60 + (3 - r) * 20;
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) s += Ci(x0 + j * step, y0 + i * step, 14, { fill: C.pale, stroke: C.blue, sw: 2 });
  s += L(x0 - step / 2, y0 - 26, x0 - step / 2, y0 + (r - 1) * step + 26, { stroke: C.line, w: 1.5 });
  s += T(x0 - step / 2 - 12, y0 + (r - 1) * step / 2 + 5, `${r} 行`, { anchor: 'end', size: 15 });
  s += T(W / 2, 238, `每行 ${c} 个`, { anchor: 'middle', size: 15, fill: C.line });
  return svg(s);
}
for (const [i, [r, c]] of [[2, 3], [3, 4], [3, 5], [2, 6], [4, 3], [4, 5]].entries()) {
  const f = arrayMul(r, c);
  if (i % 2 === 0) add(fill(2, '乘法阵列（看图列式）', '看图：一共有______个圆点。', r * c, `${r} 行，每行 ${c} 个，${r}×${c}=${r * c}。`, f));
  else add(choice(2, '乘法阵列（看图列式）', '看图：求一共有多少个圆点，下面哪个算式正确？', `${r}×${c}=${r * c}`, [`${r}+${c}=${r + c}`, `${r}×${c}=${r * c + c}`, `${c}×${c}=${c * c}`], `${r} 行每行 ${c} 个，用 ${r}×${c}=${r * c}。`, f, i));
}

function segSumDiff(a, b, multi = 1) {
  let s = T(20, 30, '线段图', { size: 15, fill: C.line });
  const x0 = 90, unit = Math.min(300 / (Math.max(a, b) * multi || 1), 300 / Math.max(a, b * multi));
  const w1 = a * unit, w2 = b * multi * unit;
  s += T(40, 105, '甲', { size: 17, weight: 'bold' });
  s += R(x0, 86, w1, 26, { fill: C.pale, stroke: C.blue });
  s += T(x0 + w1 / 2, 105, `${a}`, { anchor: 'middle', size: 16, fill: C.blue });
  s += T(40, 175, '乙', { size: 17, weight: 'bold' });
  s += R(x0, 156, w2, 26, { fill: C.paleR, stroke: C.red });
  if (multi > 1) {
    for (let i = 1; i < multi; i++) s += L(x0 + (w2 / multi) * i, 156, x0 + (w2 / multi) * i, 182, { stroke: C.red, w: 1.5 });
    s += T(x0 + w2 / 2, 175, `${b} × ${multi}`, { anchor: 'middle', size: 16, fill: C.red });
  } else {
    s += T(x0 + w2 / 2, 175, `${b}`, { anchor: 'middle', size: 16, fill: C.red });
  }
  return svg(s + L(x0, 205, x0 + Math.max(w1, w2), 205, { stroke: C.line, w: 1 }) + T(W / 2, 240, '每段长度相同', { anchor: 'middle', size: 14, fill: C.line }));
}
for (const [a, b] of [[12, 20], [25, 40], [30, 18], [36, 52]]) {
  const f = segSumDiff(a, b);
  add(fill(2, '线段图（和差）', '看线段图：甲、乙两个数一共是多少？', a + b, `${a}+${b}=${a + b}。`, f));
}
for (const [a, b] of [[8, 30], [15, 24]]) {
  const f = segSumDiff(a, b);
  add(fill(2, '线段图（和差）', '看线段图：乙比甲多多少？', b - a, `${b}-${a}=${b - a}。`, f));
}
for (const [a, b, m] of [[12, 12, 3], [15, 15, 4]]) {
  const f = segSumDiff(a, b, m);
  add(fill(4, '线段图（和倍）', '看线段图：乙分成同样长的几段，甲、乙一共是多少？', a + b * m, `乙是 ${b}×${m}=${b * m}，一共 ${a}+${b * m}=${a + b * m}。`, f));
}

function clock(hour, half) {
  let s = Ci(260, 130, 92, { stroke: C.ink, sw: 3, fill: '#ffffff' });
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 - 90) * Math.PI / 180;
    const x1 = 260 + 80 * Math.cos(a), y1 = 130 + 80 * Math.sin(a);
    const x2 = 260 + 88 * Math.cos(a), y2 = 130 + 88 * Math.sin(a);
    s += L(x1, y1, x2, y2, { w: 2 });
    s += T(260 + 68 * Math.cos(a), 130 + 68 * Math.sin(a) + 6, String(i === 0 ? 12 : i), { anchor: 'middle', size: 15 });
  }
  const ha = ((hour % 12) * 30 + (half ? 15 : 0) - 90) * Math.PI / 180;
  const ma = (half ? 180 : 0 - 90) * Math.PI / 180;
  s += L(260, 130, 260 + 48 * Math.cos(ha), 130 + 48 * Math.sin(ha), { stroke: C.ink, w: 6, cap: true });
  s += L(260, 130, 260 + 72 * Math.cos(ma), 130 + 72 * Math.sin(ma), { stroke: C.blue, w: 4, cap: true });
  s += Ci(260, 130, 5, { fill: C.red, stroke: C.red });
  return svg(T(20, 30, '钟面', { size: 15, fill: C.line }) + s);
}
for (const [i, [h, half]] of [[3, false], [8, true], [6, false], [10, true]].entries()) {
  const f = clock(h, half);
  const right = half ? `${h}时30分` : `${h}时`;
  add(choice(2, '认识钟表（看钟面）', '看钟面：现在是几时？', right, [half ? `${h}时` : `${h}时30分`, `${h + 1}时`, `${h - 1}时30分`], `短针指 ${h}${half ? ' 和 ' + (h + 1) + ' 中间' : ''}，长针指 ${half ? '6' : '12'}，是 ${right}。`, f, i));
}

function ruler(x1, x2) {
  let s = T(20, 30, '用尺子量长度', { size: 15, fill: C.line });
  const x0 = 50, step = 42;
  s += R(x0, 100, 420, 40, { fill: '#fff', stroke: C.line, sw: 2 });
  for (let i = 0; i <= 10; i++) {
    s += L(x0 + i * step, 100, x0 + i * step, i % 5 === 0 ? 120 : 112, { stroke: C.line, w: i % 5 === 0 ? 2 : 1 });
    if (i % 2 === 0) s += T(x0 + i * step, 158, String(i), { anchor: 'middle', size: 14 });
  }
  s += R(x0 + x1 * step, 66, (x2 - x1) * step, 30, { fill: C.paleA, stroke: C.amber, sw: 2 });
  s += L(x0 + x1 * step, 60, x0 + x1 * step, 140, { stroke: C.amber, w: 1.5, dash: '4 3' });
  s += L(x0 + x2 * step, 60, x0 + x2 * step, 140, { stroke: C.amber, w: 1.5, dash: '4 3' });
  s += T(W / 2, 220, '物体的左端和右端分别对着刻度', { anchor: 'middle', size: 15, fill: C.line });
  return svg(s);
}
for (const [i, [a, b]] of [[1, 5], [2, 8], [3, 9], [0, 6]].entries()) {
  const f = ruler(a, b);
  add(fill(2, '测量（看刻度）', '看图：这个物体长______厘米。', b - a, `右端 ${b} 减左端 ${a}，${b}-${a}=${b - a} 厘米。`, f));
  void i;
}

// ---------------------------------------------------------------- 3 年级
function gridRect(w, h) {
  let s = T(20, 30, '方格图（每小格边长 1 厘米）', { size: 15, fill: C.line });
  const cell = 34, x0 = (W - w * cell) / 2, y0 = 60;
  for (let i = 0; i <= w; i++) s += L(x0 + i * cell, y0, x0 + i * cell, y0 + h * cell, { stroke: C.grid, w: 1 });
  for (let j = 0; j <= h; j++) s += L(x0, y0 + j * cell, x0 + w * cell, y0 + j * cell, { stroke: C.grid, w: 1 });
  s += R(x0, y0, w * cell, h * cell, { fill: C.pale, stroke: C.blue, sw: 2.5 });
  return svg(s);
}
for (const [i, [w, h]] of [[3, 2], [4, 3], [5, 2], [4, 4], [6, 3], [5, 4]].entries()) {
  const f = gridRect(w, h);
  if (i % 3 === 0) add(fill(3, '面积（数方格）', '看方格图：涂色长方形的面积是______平方厘米。', w * h, `每行 ${w} 格、共 ${h} 行，${w}×${h}=${w * h} 平方厘米。`, f));
  else if (i % 3 === 1) add(fill(3, '周长（数方格）', '看方格图：涂色长方形的周长是______厘米。', 2 * (w + h), `(${w}+${h})×2=${2 * (w + h)} 厘米。`, f));
  else add(judge(3, '面积与周长', `看方格图：这个长方形的面积是 ${w * h} 平方厘米，周长也是 ${w * h} 厘米。`, false, `面积是 ${w * h} 平方厘米，周长是 ${2 * (w + h)} 厘米，两者不同。`, f));
}

function fracBar(n, m) {
  let s = T(20, 30, '分数的初步认识', { size: 15, fill: C.line });
  const x0 = 60, bw = 400, cellw = bw / n;
  for (let i = 0; i < n; i++) s += R(x0 + i * cellw, 90, cellw, 70, { fill: i < m ? C.pale : '#fff', stroke: C.line, sw: 2 });
  s += T(W / 2, 205, `平均分成了 ${n} 份`, { anchor: 'middle', size: 16, fill: C.line });
  return svg(s);
}
for (const [i, [n, m]] of [[4, 1], [3, 2], [5, 3], [6, 2], [8, 3], [4, 3]].entries()) {
  const f = fracBar(n, m);
  const right = `${m}/${n}`;
  if (i % 2 === 0) add(choice(3, '分数（看涂色部分）', '看图：涂色部分占整个图形的几分之几？', right, [`${m + 1}/${n}`, `${m}/${n + 1}`, `${n - m}/${n}`], `平均分成 ${n} 份，涂了 ${m} 份，是 ${right}。`, f, i));
  else add(fill(3, '分数（看涂色部分）', '看图：涂色部分占整个图形的______（写成形如 3/4 的分数）。', right, `平均分成 ${n} 份，涂了 ${m} 份，是 ${right}。`, f));
}

function barChart(names, vals) {
  let s = T(20, 30, '条形统计图', { size: 15, fill: C.line });
  const x0 = 70, base = 210, step = 100, maxv = Math.max(...vals), unit = 130 / maxv;
  s += L(x0 - 20, base, 480, base, { w: 2 });
  s += L(x0 - 20, base, x0 - 20, 60, { w: 2 });
  for (let i = 0; i < vals.length; i++) {
    const h = vals[i] * unit;
    s += R(x0 + i * step, base - h, 54, h, { fill: i % 2 ? C.paleG : C.pale, stroke: C.line, sw: 2 });
    s += T(x0 + i * step + 27, base - h - 8, String(vals[i]), { anchor: 'middle', size: 15, weight: 'bold' });
    s += T(x0 + i * step + 27, base + 22, names[i], { anchor: 'middle', size: 15 });
  }
  return svg(s);
}
const BC = [
  [['语文', '数学', '英语', '科学'], [8, 12, 6, 10]],
  [['苹果', '香蕉', '梨', '橘子'], [15, 9, 12, 6]],
  [['周一', '周二', '周三', '周四'], [20, 14, 18, 10]],
  [['一班', '二班', '三班', '四班'], [25, 30, 20, 15]]
];
for (const [i, [names, vals]] of BC.entries()) {
  const f = barChart(names, vals);
  const mx = Math.max(...vals), mn = Math.min(...vals);
  if (i % 2 === 0) add(fill(3, '条形统计图（读图）', `看统计图：数量最多的比最少的多______。`, mx - mn, `${mx}-${mn}=${mx - mn}。`, f));
  else add(choice(3, '条形统计图（读图）', '看统计图：数量最多的是哪一项？', names[vals.indexOf(mx)], names.filter((x) => x !== names[vals.indexOf(mx)]), `柱子最高的是 ${names[vals.indexOf(mx)]}（${mx}）。`, f, i));
}
for (const [names, vals] of BC) {
  const f = barChart(names, vals);
  add(fill(4, '条形统计图（读图）', '看统计图：四项一共是多少？', vals.reduce((a, b) => a + b, 0), `${vals.join('+')}=${vals.reduce((a, b) => a + b, 0)}。`, f));
}

function symShape(sym) {
  let s = T(20, 30, '轴对称图形', { size: 15, fill: C.line });
  const cx = 260, cy = 140;
  s += L(cx, 45, cx, 235, { stroke: C.red, w: 1.5, dash: '6 5' });
  s += T(cx + 8, 58, '虚线', { size: 14, fill: C.red });
  if (sym) {
    s += P([[cx, 70], [cx - 80, 150], [cx - 40, 210], [cx + 40, 210], [cx + 80, 150]], { fill: C.pale, stroke: C.blue });
  } else {
    s += P([[cx, 70], [cx - 80, 150], [cx - 40, 210], [cx + 55, 200], [cx + 70, 130]], { fill: C.pale, stroke: C.blue });
  }
  return svg(s);
}
for (const [i, sym] of [true, false, true, false].entries()) {
  const f = symShape(sym);
  add(judge(3, '轴对称图形', '看图：蓝色图形关于红色虚线轴对称吗？', sym, sym ? '沿虚线对折，两边能完全重合。' : '沿虚线对折，两边不能完全重合。', f));
  void i;
}

// ---------------------------------------------------------------- 4 年级
function angleFigure(deg) {
  let s = T(20, 30, '量角与画角', { size: 15, fill: C.line });
  const cx = 150, cy = 210, r = 150;
  const a = deg * Math.PI / 180;
  const ex = cx + r * Math.cos(-a), ey = cy + r * Math.sin(-a);
  s += L(cx, cy, 470, cy, { stroke: C.ink, w: 3 });
  s += L(cx, cy, ex, ey, { stroke: C.blue, w: 3 });
  s += Ci(cx, cy, 4, { fill: C.ink, stroke: C.ink });
  s += Path(arc(cx, cy, 62, -deg, 0), { stroke: C.red, sw: 2 });
  s += T(cx + 78 * Math.cos(-a / 2), cy - 78 * Math.sin(a / 2), '?', { size: 24, fill: C.red, weight: 'bold' });
  s += T(452, 232, '顶点', { size: 14, fill: C.line });
  return svg(s);
}
for (const [i, deg] of [30, 45, 60, 90, 120].entries()) {
  const f = angleFigure(deg);
  add(choice(4, '角的度量（看角估读）', '看图：蓝色射线与水平射线形成的角大约是多少度？', `${deg}°`, [30, 45, 60, 90, 120, 135].filter((d) => d !== deg).map((d) => d + '°').slice(0, 3), `两条射线张开的角度是 ${deg}°（可用直角 90° 作参照比较）。`, f, i));
}

function paraGrid(base, height, shift) {
  let s = T(20, 30, '方格图（每小格边长 1 厘米）', { size: 15, fill: C.line });
  const cell = 34, x0 = 90, y0 = 60;
  for (let i = 0; i <= base + shift + 1; i++) s += L(x0 + i * cell, y0, x0 + i * cell, y0 + (height + 1) * cell, { stroke: C.grid, w: 1 });
  for (let j = 0; j <= height + 1; j++) s += L(x0, y0 + j * cell, x0 + (base + shift + 1) * cell, y0 + j * cell, { stroke: C.grid, w: 1 });
  const pts = [[x0 + shift * cell, y0], [x0 + (base + shift) * cell, y0], [x0 + base * cell, y0 + height * cell], [x0, y0 + height * cell]];
  s += P(pts, { fill: C.pale, stroke: C.blue, sw: 2.5 });
  s += L(x0 + base * cell / 2 + shift * cell / 2, y0, x0 + base * cell / 2 + shift * cell / 2, y0 + height * cell, { stroke: C.red, w: 1.5, dash: '5 4' });
  s += T(x0 + base * cell / 2 + shift * cell / 2 + 8, y0 + height * cell / 2, '高', { size: 15, fill: C.red });
  return svg(s);
}
for (const [i, [b, h, sh]] of [[4, 3, 1], [5, 2, 2], [6, 3, 2], [3, 4, 1]].entries()) {
  const f = paraGrid(b, h, sh);
  add(fill(4, '平行四边形面积（看格点图）', '看方格图：涂色平行四边形的面积是______平方厘米。', b * h, `底 ${b} 厘米、高 ${h} 厘米，${b}×${h}=${b * h} 平方厘米。`, f));
  void i;
}

// ---------------------------------------------------------------- 5 年级
function lShape(a, b, c, d) {
  // 大矩形 a×b，右上角挖去 c×d
  let s = T(20, 30, '组合图形（单位：厘米）', { size: 15, fill: C.line });
  const k = Math.min(150 / a, 140 / b), x0 = 130, y0 = 55;
  const pts = [[x0, y0], [x0 + a * k, y0], [x0 + a * k, y0 + d * k], [x0 + (a - c) * k, y0 + d * k], [x0 + (a - c) * k, y0 + b * k], [x0, y0 + b * k]];
  s += P(pts, { fill: C.paleG, stroke: C.blue, sw: 2.5 });
  s += L(x0, y0 - 14, x0 + a * k, y0 - 14, { stroke: C.line, w: 1 });
  s += T(x0 + a * k / 2, y0 - 20, String(a), { anchor: 'middle', size: 15 });
  s += L(x0 - 14, y0, x0 - 14, y0 + b * k, { stroke: C.line, w: 1 });
  s += T(x0 - 20, y0 + b * k / 2, String(b), { anchor: 'end', size: 15 });
  s += T(x0 + (a - c / 2) * k, y0 + d * k / 2 + 5, `${c}×${d}`, { anchor: 'middle', size: 14, fill: C.red });
  return svg(s);
}
for (const [a, b, c, d] of [[8, 6, 3, 2], [10, 7, 4, 3], [9, 5, 3, 2], [12, 8, 5, 3]]) {
  const f = lShape(a, b, c, d);
  const area = a * b - c * d;
  add(fill(5, '组合图形面积（看图）', '看图：涂色图形的面积是______平方厘米。', area, `大长方形 ${a}×${b}=${a * b}，挖去 ${c}×${d}=${c * d}，剩 ${area} 平方厘米。`, f));
}

function cuboid(a, b, c) {
  let s = T(20, 30, '长方体（单位：厘米）', { size: 15, fill: C.line });
  const x = 150, y = 90, dx = 70, dy = 40, w = 150, h = 100;
  s += P([[x, y], [x + w, y], [x + w + dx, y - dy], [x + dx, y - dy]], { fill: C.pale, stroke: C.blue, sw: 2 });
  s += P([[x + w, y], [x + w + dx, y - dy], [x + w + dx, y - dy + h], [x + w, y + h]], { fill: '#bfdbfe', stroke: C.blue, sw: 2 });
  s += P([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], { fill: '#eff6ff', stroke: C.blue, sw: 2 });
  s += T(x + w / 2, y + h + 26, `长 ${a}`, { anchor: 'middle', size: 15 });
  s += T(x + w + dx + 16, y - dy + h / 2, `宽 ${b}`, { size: 15 });
  s += T(x - 16, y + h / 2, `高 ${c}`, { anchor: 'end', size: 15 });
  return svg(s);
}
for (const [i, [a, b, c]] of [[4, 3, 2], [5, 4, 3], [6, 3, 2], [3, 3, 3]].entries()) {
  const f = cuboid(a, b, c);
  if (i % 2 === 0) add(fill(5, '长方体（看图计算）', '看图：这个长方体的体积是______立方厘米。', a * b * c, `${a}×${b}×${c}=${a * b * c} 立方厘米。`, f));
  else add(fill(5, '长方体（看图计算）', '看图：这个长方体的棱长总和是______厘米。', 4 * (a + b + c), `(${a}+${b}+${c})×4=${4 * (a + b + c)} 厘米。`, f));
}

function lineChart(vals) {
  let s = T(20, 30, '折线统计图', { size: 15, fill: C.line });
  const x0 = 70, base = 210, step = 95, maxv = Math.max(...vals), unit = 130 / maxv;
  s += L(x0 - 20, base, 480, base, { w: 2 });
  s += L(x0 - 20, base, x0 - 20, 60, { w: 2 });
  const pts = vals.map((v, i) => [x0 + i * step, base - v * unit]);
  for (let i = 0; i < pts.length - 1; i++) s += L(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], { stroke: C.blue, w: 3 });
  pts.forEach((p, i) => {
    s += Ci(p[0], p[1], 5, { fill: C.red, stroke: C.red });
    s += T(p[0], p[1] - 12, String(vals[i]), { anchor: 'middle', size: 14, weight: 'bold' });
    s += T(p[0], base + 22, `第${i + 1}次`, { anchor: 'middle', size: 14 });
  });
  return svg(s);
}
for (const [i, vals] of [[10, 14, 12, 18, 20], [8, 15, 11, 22, 16], [20, 16, 18, 10, 14], [5, 9, 15, 12, 21]].entries()) {
  const f = lineChart(vals);
  const mx = Math.max(...vals), mn = Math.min(...vals);
  if (i % 2 === 0) add(fill(5, '折线统计图（读图）', '看折线统计图：最高值与最低值相差______。', mx - mn, `${mx}-${mn}=${mx - mn}。`, f));
  else add(choice(5, '折线统计图（读图）', '看折线统计图：数值最高的是第几次？', `第${vals.indexOf(mx) + 1}次`, [1, 2, 3, 4, 5].filter((x) => x !== vals.indexOf(mx) + 1).map((x) => `第${x}次`).slice(0, 3), `点最高的是第 ${vals.indexOf(mx) + 1} 次（${mx}）。`, f, i));
}

function numberLine(n, k) {
  let s = T(20, 30, '数轴', { size: 15, fill: C.line });
  const x0 = 60, bw = 400, step = bw / n;
  s += L(x0, 140, x0 + bw, 140, { w: 2.5 });
  for (let i = 0; i <= n; i++) {
    s += L(x0 + i * step, 132, x0 + i * step, 148, { w: 2 });
    s += T(x0 + i * step, 175, i === 0 ? '0' : i === n ? '1' : '', { anchor: 'middle', size: 16 });
  }
  const px = x0 + k * step;
  s += Path(`M ${px} 60 L ${px - 9} 82 L ${px + 9} 82 Z`, { fill: C.red, stroke: C.red });
  s += T(px, 52, '?', { anchor: 'middle', size: 22, fill: C.red, weight: 'bold' });
  s += T(W / 2, 225, `0 到 1 平均分成了 ${n} 份`, { anchor: 'middle', size: 15, fill: C.line });
  return svg(s);
}
for (const [n, k] of [[10, 3], [10, 7], [5, 2], [5, 4]]) {
  const f = numberLine(n, k);
  const v = k / n;
  add(fill(5, '数轴与小数（看图）', '看数轴：箭头所指的点用小数表示是______。', String(v), `平均分成 ${n} 份，第 ${k} 份是 ${k}/${n}=${v}。`, f));
}

// ---------------------------------------------------------------- 6 年级
function circleFigure(r) {
  let s = T(20, 30, '圆（单位：厘米）', { size: 15, fill: C.line });
  const cx = 260, cy = 140, rr = 88;
  s += Ci(cx, cy, rr, { fill: C.pale, stroke: C.blue, sw: 2.5 });
  s += L(cx, cy, cx + rr, cy, { stroke: C.red, w: 2.5 });
  s += Ci(cx, cy, 4, { fill: C.ink, stroke: C.ink });
  s += T(cx + rr / 2, cy - 12, `r=${r}`, { anchor: 'middle', size: 18, fill: C.red });
  return svg(s);
}
for (const [i, r] of [[2, 3, 5, 10]].flat().entries()) {
  const f = circleFigure(r);
  if (i % 2 === 0) add(fill(6, '圆（看图计算，π 取 3.14）', `看图：这个圆的周长是______厘米。（π 取 3.14）`, numAns((2 * 3.14 * r).toFixed(2)), `2×3.14×${r}=${(2 * 3.14 * r).toFixed(2)} 厘米。`, f));
  else add(fill(6, '圆（看图计算，π 取 3.14）', `看图：这个圆的面积是______平方厘米。（π 取 3.14）`, numAns((3.14 * r * r).toFixed(2)), `3.14×${r}²=${(3.14 * r * r).toFixed(2)} 平方厘米。`, f));
}

function pieChart(percs, names) {
  let s = T(20, 30, '扇形统计图', { size: 15, fill: C.line });
  const cx = 190, cy = 140, rr = 92;
  let a0 = -90;
  const colors = [C.pale, C.paleG, C.paleA, C.paleR];
  percs.forEach((p, i) => {
    const a1 = a0 + p * 3.6;
    const [x0, y0] = [cx + rr * Math.cos(a0 * Math.PI / 180), cy + rr * Math.sin(a0 * Math.PI / 180)];
    const [x1, y1] = [cx + rr * Math.cos(a1 * Math.PI / 180), cy + rr * Math.sin(a1 * Math.PI / 180)];
    s += `<path d="M ${cx} ${cy} L ${x0.toFixed(1)} ${y0.toFixed(1)} A ${rr} ${rr} 0 ${p > 50 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${colors[i]}" stroke="#ffffff" stroke-width="2"/>`;
    const am = (a0 + a1) / 2;
    s += T(cx + 58 * Math.cos(am * Math.PI / 180), cy + 58 * Math.sin(am * Math.PI / 180) + 5, `${p}%`, { anchor: 'middle', size: 15, weight: 'bold' });
    a0 = a1;
  });
  names.forEach((nm, i) => {
    s += R(320, 70 + i * 38, 16, 16, { fill: colors[i], stroke: C.line, sw: 1 });
    s += T(344, 84 + i * 38, nm, { size: 16 });
  });
  return svg(s);
}
for (const [i, [percs, names, total]] of [
  [[25, 35, 20, 20], ['足球', '篮球', '跳绳', '其他'], 40],
  [[40, 25, 20, 15], ['故事书', '科技书', '漫画', '其他'], 60],
  [[30, 30, 25, 15], ['步行', '骑车', '公交', '其他'], 80],
  [[50, 20, 18, 12], ['苹果', '香蕉', '梨', '其他'], 100]
].entries()) {
  const f = pieChart(percs, names);
  if (i % 2 === 0) add(fill(6, '扇形统计图（读图）', `看扇形统计图：${names[0]}占总数的 ${percs[0]}%，一共 ${total} 人，${names[0]}有______人。`, total * percs[0] / 100, `${total}×${percs[0]}%=${total * percs[0] / 100} 人。`, f));
  else add(fill(6, '扇形统计图（读图）', `看扇形统计图：${names[0]}占 ${percs[0]}%，它对应的圆心角是______度。`, percs[0] * 3.6, `360°×${percs[0]}%=${percs[0] * 3.6}°。`, f));
}

function directionFigure(deg) {
  let s = T(20, 30, '位置与方向', { size: 15, fill: C.line });
  const cx = 150, cy = 150;
  s += L(cx, 40, cx, 240, { stroke: C.grid, w: 1.5 });
  s += L(40, cy, 420, cy, { stroke: C.grid, w: 1.5 });
  s += T(cx, 32, '北', { anchor: 'middle', size: 16, fill: C.line });
  s += T(cx, 258, '南', { anchor: 'middle', size: 16, fill: C.line });
  s += T(430, cy + 6, '东', { size: 16, fill: C.line });
  s += T(26, cy + 6, '西', { size: 16, fill: C.line });
  const a = (deg - 90) * Math.PI / 180;
  const r = 130;
  const bx = cx + r * Math.cos(a), by = cy + r * Math.sin(a);
  s += L(cx, cy, bx, by, { stroke: C.blue, w: 3 });
  s += Ci(cx, cy, 5, { fill: C.ink, stroke: C.ink });
  s += Ci(bx, by, 6, { fill: C.red, stroke: C.red });
  s += T(cx - 12, cy + 24, 'A', { size: 17, weight: 'bold' });
  s += T(bx + 12, by + 6, 'B', { size: 17, weight: 'bold', fill: C.red });
  s += Path(arc(cx, cy, 40, -90, deg - 90), { stroke: C.amber, sw: 2 });
  return svg(s);
}
const DIRS = [[30, '北偏东 30°', '南偏西 30°'], [60, '北偏东 60°', '南偏西 60°'], [-30, '北偏西 30°', '南偏东 30°']];
for (const [i, [deg, desc, rev]] of DIRS.entries()) {
  const f = directionFigure(deg);
  add(choice(6, '位置与方向（看图）', `看图：以 A 为观测点，B 在 A 的 ${desc} 方向。那么以 B 为观测点，A 在 B 的哪个方向？`, rev, DIRS.filter((d) => d[2] !== rev).map((d) => d[2]).concat(['北偏东 45°']).slice(0, 3), `方向相反、角度不变，A 在 B 的 ${rev} 方向。`, f, i));
}

function cylinderFigure(r, h) {
  let s = T(20, 30, '圆柱（单位：厘米）', { size: 15, fill: C.line });
  const cx = 250, top = 70, rx = 90, ry = 26, hh = 120;
  s += `<ellipse cx="${cx}" cy="${top}" rx="${rx}" ry="${ry}" fill="#dbeafe" stroke="${C.blue}" stroke-width="2"/>`;
  s += `<path d="M ${cx - rx} ${top} L ${cx - rx} ${top + hh} A ${rx} ${ry} 0 0 0 ${cx + rx} ${top + hh} L ${cx + rx} ${top} Z" fill="#eff6ff" stroke="${C.blue}" stroke-width="2"/>`;
  s += `<ellipse cx="${cx}" cy="${top}" rx="${rx}" ry="${ry}" fill="#dbeafe" stroke="${C.blue}" stroke-width="2"/>`;
  s += L(cx, top, cx + rx, top, { stroke: C.red, w: 2 });
  s += T(cx + rx / 2, top - 10, `r=${r}`, { anchor: 'middle', size: 16, fill: C.red });
  s += L(cx + rx + 18, top, cx + rx + 18, top + hh, { stroke: C.line, w: 1.5 });
  s += T(cx + rx + 26, top + hh / 2, `h=${h}`, { size: 16 });
  return svg(s);
}
for (const [i, [r, h]] of [[2, 5], [3, 10], [1, 4], [5, 6]].entries()) {
  const f = cylinderFigure(r, h);
  if (i % 2 === 0) add(fill(6, '圆柱（看图计算，π 取 3.14）', `看图：这个圆柱的体积是______立方厘米。（π 取 3.14）`, numAns((3.14 * r * r * h).toFixed(2)), `3.14×${r}²×${h}=${(3.14 * r * r * h).toFixed(2)} 立方厘米。`, f));
  else add(fill(6, '圆柱（看图计算，π 取 3.14）', `看图：这个圆柱的侧面积是______平方厘米。（π 取 3.14）`, numAns((2 * 3.14 * r * h).toFixed(2)), `底面周长 2×3.14×${r} 乘高 ${h}，得 ${(2 * 3.14 * r * h).toFixed(2)} 平方厘米。`, f));
}

// ---------------------------------------------------------------- 自检 + 输出
function validate(rows) {
  const errs = [];
  const seen = new Map();
  const norm = (s) => String(s).replace(/\s+/g, '');
  rows.forEach((r, i) => {
    const at = `#${i} (${r.grade}年级 ${r.lesson})`;
    if (!r.figure || !r.figure.startsWith('<svg') || !r.figure.endsWith('</svg>')) errs.push(at + ' figure 不是完整 SVG');
    if (r.figure.length > 6000) errs.push(at + ' figure 过大');
    if (!/图|钟面|数轴|方格|线段|条形|折线|扇形|圆|长方体|圆柱|尺子|位置|方向/.test(r.prompt)) errs.push(at + ' 题干未提示看图');
    if (r.type === 'choice' || r.type === 'judge') {
      if (!Array.isArray(r.options) || r.options.length < 2) errs.push(at + ' 选项数量不对');
      if (new Set(r.options.map(norm)).size !== r.options.length) errs.push(at + ' 选项重复：' + JSON.stringify(r.options));
      const idx = Number(r.answer);
      if (!Number.isInteger(idx) || idx < 0 || idx >= r.options.length) errs.push(at + ' 答案下标越界');
    } else {
      if (r.options !== null) errs.push(at + ' 文本题 options 应为 null');
      if (!String(r.answer).trim()) errs.push(at + ' 答案为空');
      if (!/______/.test(r.prompt)) errs.push(at + ' 填空题缺少 ______');
    }
    if (!r.explanation) errs.push(at + ' 缺解析');
    const k = `${r.grade}\u0001${norm(r.prompt)}`;
    if (seen.has(k)) errs.push(at + ' 题干与 ' + seen.get(k) + ' 重复');
    seen.set(k, at);
  });
  return errs;
}

dedupePrompts(BANK);
const errs = validate(BANK);
if (errs.length) {
  console.error('自检失败 ' + errs.length + ' 条：\n' + errs.slice(0, 40).join('\n'));
  process.exit(1);
}
fs.writeFileSync(OUT, JSON.stringify(BANK, null, 1), 'utf8');
const byGrade = {};
const byType = {};
for (const r of BANK) {
  byGrade[r.grade] = (byGrade[r.grade] || 0) + 1;
  byType[r.type] = (byType[r.type] || 0) + 1;
}
console.log('OK 共 ' + BANK.length + ' 题，写入 ' + OUT);
console.log('按年级:', JSON.stringify(byGrade));
console.log('按题型:', JSON.stringify(byType));
console.log('文件大小:', (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
