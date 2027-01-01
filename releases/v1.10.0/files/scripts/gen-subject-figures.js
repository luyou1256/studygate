'use strict';

/**
 * 语文 / 英语 / 科学 / 道法「图形题」生成器（不调用 AI，纯代码绘制内联 SVG + 参数化出题）。
 * 图形与答案由同一组参数计算，保证图文一致、答案唯一可验证。
 * 输出 src/subject-figures.json，字段比常规题库多 figure（SVG 源码字符串）。
 * 用法：node scripts/gen-subject-figures.js
 */
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'src', 'subject-figures.json');
const W = 520;
const H = 260;
const C = {
  ink: '#1f2937', line: '#475569', grid: '#dbe3ee', blue: '#2563eb',
  red: '#dc2626', green: '#16a34a', amber: '#ea580c', purple: '#7c3aed',
  pale: '#dbeafe', paleR: '#fee2e2', paleG: '#dcfce7', paleA: '#fef3c7',
  skin: '#fde68a', sky: '#e0f2fe'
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
const El = (x, y, rx, ry, o = {}) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"/>`;
const P = (pts, o = {}) =>
  `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"/>`;
const Path = (d, o = {}) =>
  `<path d="${d}" fill="${o.fill || 'none'}" stroke="${o.stroke || C.line}" stroke-width="${o.sw || 2}"${o.cap ? ' stroke-linecap="round" stroke-linejoin="round"' : ''}/>`;

const BANK = [];
function add(o) {
  if ((o.type === 'fill' || o.type === 'short') && !/______/.test(o.prompt)) {
    o.prompt = o.prompt.replace(/[？?]\s*$/, '') + '？答案是______。';
    if (!/______/.test(o.prompt)) o.prompt += '答案是______。';
  }
  BANK.push(o);
}
function dedupePrompts(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.subject + '\u0001' + r.grade + '\u0001' + r.prompt.replace(/\s+/g, '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.forEach((r, i) => { r.prompt = `（图 ${i + 1}）` + r.prompt; });
  }
}
const q = (subject, grade, lesson, type, prompt, options, answer, explanation, figure) =>
  ({ grade, subject, type, prompt: subject === '英语' && !prompt.startsWith('看图') ? '看图：' + prompt : prompt, options, answer: String(answer), explanation, unit: subject + '图形', lesson, term: null, figure });

/** 选择题：正确项按 seed 旋转，避免总在同一位置 */
function choice(subject, grade, lesson, prompt, correct, wrongs, explanation, figure, seed = 0) {
  const opts = [correct, ...wrongs];
  const k = ((seed % opts.length) + opts.length) % opts.length;
  const rotated = [...opts.slice(opts.length - k), ...opts.slice(0, opts.length - k)];
  return q(subject, grade, lesson, 'choice', prompt, rotated, rotated.indexOf(correct), explanation, figure);
}
const judge = (subject, grade, lesson, prompt, truth, explanation, figure) =>
  q(subject, grade, lesson, 'judge', prompt, ['对', '错'], truth ? 0 : 1, explanation, figure);
const fill = (subject, grade, lesson, prompt, answer, explanation, figure) =>
  q(subject, grade, lesson, 'fill', prompt, null, answer, explanation, figure);
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

// ================================================================ 科学
const K = '科学';

/** 温度计：刻度 + 液柱，读数唯一 */
function thermometer(val, min, max, step) {
  let s = T(20, 30, '温度计读数（℃）', { size: 15, fill: C.line });
  const x = 240, top = 52, bot = 218, ticks = Math.round((max - min) / step);
  s += R(x - 9, top, 18, bot - top, { fill: '#fff', stroke: C.line, rx: 4 });
  s += Ci(x, bot + 18, 18, { fill: C.red, stroke: C.red, sw: 1 });
  const yOf = (v) => bot - ((v - min) / (max - min)) * (bot - top);
  const yv = yOf(val);
  s += R(x - 5, yv, 10, bot - yv, { fill: C.red, stroke: 'none', sw: 0 });
  for (let i = 0; i <= ticks; i++) {
    const v = min + i * step;
    const y = yOf(v);
    const major = i % 2 === 0;
    s += L(x + 10, y, x + (major ? 26 : 19), y, { stroke: C.line, w: major ? 1.6 : 1 });
    if (major) s += T(x + 32, y + 5, String(v), { size: 13, fill: C.line });
  }
  s += L(x - 14, yv, x - 48, yv, { stroke: C.blue, w: 1.5, dash: '4 3' });
  return svg(s);
}
for (const [i, [v, min, max, step, grade]] of [
  [18, 0, 40, 5, 3], [32, 0, 40, 5, 3], [-6, -20, 20, 10, 5],
  [75, 0, 100, 10, 5], [24, 0, 50, 5, 4], [12, 0, 40, 5, 4]
].entries()) {
  const f = thermometer(v, min, max, step);
  if (i % 3 === 0) add(choice(K, grade, '温度计（读数）', `看图：温度计的读数是______℃。`, `${v}℃`, [`${v - step}℃`, `${v + step}℃`, `${v + 2 * step}℃`], `液柱顶端在 ${v}℃ 刻度处。`, f, i));
  else add(fill(K, grade, '温度计（读数）', `看图：温度计的读数是______℃。`, v, `液柱顶端对准 ${v}℃ 刻度，读作 ${v} 摄氏度。`, f));
}

/** 量筒：凹液面 + 刻度 */
function cylinderRead(val, max, step) {
  let s = T(20, 30, '量筒读数（毫升）', { size: 15, fill: C.line });
  const x0 = 205, x1 = 305, top = 50, bot = 220;
  s += Path(`M ${x0} ${top} L ${x0 + 8} ${bot} L ${x1 - 8} ${bot} L ${x1} ${top}`, { stroke: C.line, sw: 2 });
  const yOf = (v) => bot - (v / max) * (bot - top);
  const yv = yOf(val);
  s += Path(`M ${x0 + 7} ${yv} Q 255 ${yv + 8} ${x1 - 7} ${yv}`, { stroke: C.blue, sw: 2 });
  s += Path(`M ${x0 + 7} ${yv} Q 255 ${yv + 8} ${x1 - 7} ${yv} L ${x1 - 8} ${bot} L ${x0 + 8} ${bot} Z`, { fill: C.pale, stroke: 'none' });
  s += Path(`M ${x0 + 7} ${yv} Q 255 ${yv + 8} ${x1 - 7} ${yv}`, { stroke: C.blue, sw: 2 });
  for (let v = step; v <= max; v += step) {
    const y = yOf(v);
    const major = v % (step * 2) === 0;
    s += L(x1 - 18, y, x1 - (major ? 34 : 26), y, { stroke: C.line, w: 1.4 });
    if (major) s += T(x1 - 40, y + 4, String(v), { anchor: 'end', size: 12, fill: C.line });
  }
  s += L(150, yv, x0 + 4, yv, { stroke: C.red, w: 1.5, dash: '4 3' });
  s += T(70, yv - 8, '视线平视', { size: 13, fill: C.red });
  return svg(s);
}
for (const [i, [v, max, step]] of [[40, 100, 10], [65, 100, 10], [30, 50, 5], [80, 100, 10]].entries()) {
  const f = cylinderRead(v, max, step);
  if (i % 2 === 0) add(fill(K, 5, '量筒（读数）', `看图：量筒中液体的体积是______毫升。`, v, `视线与凹液面最低处相平，读数为 ${v} 毫升。`, f));
  else add(choice(K, 5, '量筒（读数）', `看图：量筒中液体的体积是多少毫升？`, `${v}毫升`, [`${v - step}毫升`, `${v + step}毫升`, `${v + 2 * step}毫升`], `凹液面最低处对准 ${v} 毫升刻度。`, f, i));
}

/** 弹簧测力计 */
function springScale(val, max) {
  let s = T(20, 30, '弹簧测力计（单位：牛）', { size: 15, fill: C.line });
  const x = 250, top = 55, bot = 210;
  s += Ci(x, top - 12, 8, { stroke: C.line });
  s += R(x - 28, top, 56, bot - top, { fill: '#fff', stroke: C.line, rx: 4 });
  const yOf = (v) => top + 10 + (v / max) * (bot - top - 30);
  const yv = yOf(val);
  for (let v = 0; v <= max; v += 1) {
    const y = yOf(v);
    const major = v % 2 === 0;
    s += L(x - 28, y, x - (major ? 16 : 22), y, { stroke: C.line, w: 1.2 });
    s += L(x + 16, y, x + (major ? 28 : 22), y, { stroke: C.line, w: 1.2 });
    if (major) s += T(x - 34, y + 4, String(v), { anchor: 'end', size: 12, fill: C.line });
  }
  s += L(x - 14, yv, x + 14, yv, { stroke: C.red, w: 3 });
  s += L(x, bot, x, bot + 22, { stroke: C.line, w: 2 });
  s += Path(`M ${x - 9} ${bot + 22} Q ${x} ${bot + 38} ${x + 9} ${bot + 22}`, { stroke: C.line, sw: 2 });
  return svg(s);
}
for (const [i, [v, max]] of [[3, 5], [4, 5], [6, 10], [8, 10]].entries()) {
  const f = springScale(v, max);
  if (i % 2 === 0) add(fill(K, 4, '弹簧测力计（读数）', `看图：弹簧测力计的示数是______牛。`, v, `指针指向 ${v} 牛刻度，示数为 ${v} 牛。`, f));
  else add(choice(K, 4, '弹簧测力计（读数）', `看图：弹簧测力计的示数是多少牛？`, `${v}牛`, [`${v - 1}牛`, `${v + 1}牛`, `${v + 2}牛`], `指针指向 ${v} 牛刻度。`, f, i));
}

/** 天平：砝码读数 */
function balance(weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let s = T(20, 30, '天平称量（砝码单位：克）', { size: 15, fill: C.line });
  const cx = 260, cy = 118;
  s += P([[cx, cy + 12], [cx - 26, cy + 78], [cx + 26, cy + 78]], { fill: C.pale, stroke: C.line });
  s += L(cx - 165, cy, cx + 165, cy, { stroke: C.line, w: 4 });
  s += Ci(cx, cy, 7, { fill: C.ink, stroke: C.ink });
  for (const side of [-1, 1]) {
    const px = cx + side * 128;
    s += L(px, cy, px - 48, cy + 52, { stroke: C.line, w: 1.6 });
    s += L(px, cy, px + 48, cy + 52, { stroke: C.line, w: 1.6 });
    s += L(px - 52, cy + 52, px + 52, cy + 52, { stroke: C.line, w: 3 });
  }
  let x = cx - 128 - (weights.length * (Math.min(34, Math.floor(100 / weights.length) - 2) + 2)) / 2;
  const bw = Math.min(34, Math.floor(100 / weights.length) - 2);
  for (const w of weights) {
    const bh = Math.min(38, bw * 0.95);
    s += R(x, cy + 52 - bh, bw, bh, { fill: C.paleA, stroke: C.amber, rx: 3 });
    s += T(x + bw / 2, cy + 52 - bh / 2 + 5, String(w), { anchor: 'middle', size: bw < 26 ? 10 : 13, fill: C.amber, weight: 'bold' });
    x += bw + 2;
  }
  s += T(cx + 128, cy + 82, '物体', { anchor: 'middle', size: 15 });
  s += T(cx - 128, cy + 82, '砝码：' + weights.join('+'), { anchor: 'middle', size: 13, fill: C.amber });
  return svg(s);
}
for (const [i, ws] of [[50, 20], [50, 20, 10], [100, 50], [20, 20, 10], [50, 10, 5]].entries()) {
  const total = ws.reduce((a, b) => a + b, 0);
  const f = balance(ws);
  add(fill(K, 3, '天平（测量质量）', `看图：天平平衡时，物体的质量是______克。`, total, `砝码质量相加：${ws.join('+')}=${total} 克。`, f));
}

/** 电路图：串联/并联 + 开关状态 */
function circuit(mode, closed) {
  let s = T(20, 28, mode === 'parallel' ? '并联电路' : '串联电路', { size: 15, fill: C.line });
  const x0 = 90, x1 = 430, y0 = 72, y1 = 208;
  // 电池（左侧）
  s += L(x0, y0, x0, 118, { stroke: C.ink, w: 2.5 });
  s += L(x0 - 18, 118, x0 + 18, 118, { stroke: C.ink, w: 3 });
  s += L(x0 - 10, 132, x0 + 10, 132, { stroke: C.ink, w: 3 });
  s += L(x0, 132, x0, y1, { stroke: C.ink, w: 2.5 });
  s += T(x0 - 36, 130, '电池', { size: 12, fill: C.line });
  // 开关（上方）
  s += L(x0, y0, 195, y0, { stroke: C.ink, w: 2.5 });
  s += Ci(195, y0, 3, { fill: C.ink });
  s += Ci(255, y0, 3, { fill: C.ink });
  s += L(195, y0, closed ? 255 : 242, closed ? y0 : y0 - 20, { stroke: C.ink, w: 2.5 });
  s += L(255, y0, x1, y0, { stroke: C.ink, w: 2.5 });
  s += T(225, 50, closed ? '开关：闭合' : '开关：断开', { anchor: 'middle', size: 13, fill: C.line });
  s += L(x1, y0, x1, y1, { stroke: C.ink, w: 2.5 });
  s += L(x0, y1, x1, y1, { stroke: C.ink, w: 2.5 });
  // 灯泡
  const bulb = (cx, cy) => {
    s += Ci(cx, cy, 16, { fill: closed ? C.paleA : '#fff', stroke: C.ink, sw: 2 });
    s += L(cx - 11, cy - 11, cx + 11, cy + 11, { stroke: C.ink, w: 1.6 });
    s += L(cx - 11, cy + 11, cx + 11, cy - 11, { stroke: C.ink, w: 1.6 });
  };
  if (mode === 'parallel') {
    s += L(200, y1, 200, 145, { stroke: C.ink, w: 2.5 });
    s += L(320, y1, 320, 145, { stroke: C.ink, w: 2.5 });
    s += L(200, 145, 320, 145, { stroke: C.ink, w: 2.5 });
    bulb(260, 145);
    bulb(260, y1);
  } else {
    bulb(260, y1);
  }
  return svg(s);
}
for (const [i, [mode, closed]] of [
  ['series', true], ['series', false], ['parallel', true], ['parallel', false]
].entries()) {
  const f = circuit(mode, closed);
  const tag = mode === 'parallel' ? '并联' : '串联';
  add(choice(K, 4, '电路（开关与灯泡）', `看图：这是一个${tag}电路，开关${closed ? '闭合' : '断开'}。此时灯泡会怎样？`,
    closed ? '灯泡发光' : '灯泡不发光',
    closed ? ['灯泡不发光', '电池被短路', '灯泡一定烧坏'] : ['灯泡发光', '灯泡更亮', '电池变多'],
    `${tag}电路中开关${closed ? '闭合后电路接通，有电流通过，灯泡发光' : '断开后电路不通，没有电流，灯泡不发光'}。`, f, i));
}
for (const [i, mode] of ['series', 'parallel'].entries()) {
  const f = circuit(mode, true);
  const tag = mode === 'parallel' ? '并联' : '串联';
  add(choice(K, 4, '电路（连接方式）', `看图：图中两个灯泡的连接方式是（　）。`,
    tag, [mode === 'parallel' ? '串联' : '并联', '短路', '断路'],
    mode === 'parallel' ? '两个灯泡分别接在两条支路上，是并联。' : '电流依次流过两个灯泡，只有一条路径，是串联。', f, i + 2));
}

/** 杠杆：支点位置决定省力/费力 */
function lever(effortArm, loadArm) {
  let s = T(20, 28, '杠杆示意图', { size: 15, fill: C.line });
  const x0 = 55, x1 = 465, cy = 145;
  const pivot = 55 + (effortArm / (effortArm + loadArm)) * (x1 - x0);
  s += L(x0, cy, x1, cy, { stroke: C.ink, w: 5 });
  s += P([[pivot, cy + 5], [pivot - 20, cy + 48], [pivot + 20, cy + 48]], { fill: C.pale, stroke: C.line });
  s += T(pivot, cy + 68, '支点', { anchor: 'middle', size: 13, fill: C.line });
  s += L(x0, cy - 10, x0, cy - 46, { stroke: C.blue, w: 3 });
  s += T(x0, cy - 54, '动力', { anchor: 'middle', size: 14, fill: C.blue });
  s += L(x1, cy - 10, x1, cy - 46, { stroke: C.red, w: 3 });
  s += T(x1, cy - 54, '阻力', { anchor: 'middle', size: 14, fill: C.red });
  s += T((x0 + pivot) / 2, cy + 24, `动力臂 ${effortArm} 格`, { anchor: 'middle', size: 12, fill: C.blue });
  s += T((x1 + pivot) / 2, cy + 24, `阻力臂 ${loadArm} 格`, { anchor: 'middle', size: 12, fill: C.red });
  return svg(s);
}
for (const [i, [e, l]] of [[3, 1], [1, 3], [2, 2], [4, 1]].entries()) {
  const f = lever(e, l);
  const kind = e > l ? '省力杠杆' : e < l ? '费力杠杆' : '等臂杠杆';
  add(choice(K, 6, '杠杆（动力臂与阻力臂）', `看图：动力臂 ${e} 格、阻力臂 ${l} 格，这个杠杆属于（　）。`,
    kind, ['省力杠杆', '费力杠杆', '等臂杠杆'].filter((x) => x !== kind).concat(['无法判断']).slice(0, 3),
    `动力臂${e > l ? '大于' : e < l ? '小于' : '等于'}阻力臂，是${kind}。`, f, i));
}

/** 月相：阴影遮住部分 */
function moonPhase(kind) {
  let s = T(20, 28, '月相示意图', { size: 15, fill: C.line });
  const cx = 260, cy = 142, r = 78;
  s += Ci(cx, cy, r, { fill: '#fff', stroke: C.line, sw: 2 });
  if (kind === '新月') {
    s += Ci(cx, cy, r, { fill: '#334155', stroke: 'none' });
    s += Ci(cx, cy, r, { fill: 'none', stroke: C.line, sw: 2 });
  } else if (kind === '满月') {
    s += Ci(cx, cy, r, { fill: C.paleA, stroke: C.line, sw: 2 });
  } else if (kind === '上弦月') {
    s += Path(`M ${cx} ${cy - r} A ${r} ${r} 0 0 1 ${cx} ${cy + r} Z`, { fill: C.paleA, stroke: 'none' });
    s += Path(`M ${cx} ${cy - r} A ${r} ${r} 0 0 0 ${cx} ${cy + r} Z`, { fill: '#334155', stroke: 'none' });
    s += Ci(cx, cy, r, { fill: 'none', stroke: C.line, sw: 2 });
  } else {
    s += Path(`M ${cx} ${cy - r} A ${r} ${r} 0 0 0 ${cx} ${cy + r} Z`, { fill: C.paleA, stroke: 'none' });
    s += Path(`M ${cx} ${cy - r} A ${r} ${r} 0 0 1 ${cx} ${cy + r} Z`, { fill: '#334155', stroke: 'none' });
    s += Ci(cx, cy, r, { fill: 'none', stroke: C.line, sw: 2 });
  }
  s += T(cx, 240, '亮部为看到的部分', { anchor: 'middle', size: 13, fill: C.line });
  return svg(s);
}
for (const [i, kind] of ['新月', '上弦月', '满月', '下弦月'].entries()) {
  const f = moonPhase(kind);
  add(choice(K, 6, '月相（看图辨认）', '看图：图中所示的月相是（　）。', kind,
    ['新月', '上弦月', '满月', '下弦月'].filter((x) => x !== kind).concat(['月晕']).slice(0, 3),
    `${kind}：${kind === '满月' ? '整个圆面明亮' : kind === '新月' ? '看不到明亮部分' : kind === '上弦月' ? '右半边明亮' : '左半边明亮'}。`, f, i));
}

/** 食物链箭头 */
function foodChain(chain) {
  let s = T(20, 28, '食物链示意图（箭头表示吃与被吃）', { size: 15, fill: C.line });
  const n = chain.length;
  const gap = 440 / n;
  for (let i = 0; i < n; i++) {
    const cx = 50 + gap * (i + 0.5);
    s += R(cx - 48, 105, 96, 62, { fill: i === 0 ? C.paleG : C.pale, stroke: i === 0 ? C.green : C.blue, rx: 10 });
    s += T(cx, 143, chain[i], { anchor: 'middle', size: 18, weight: 'bold' });
    if (i < n - 1) {
      const ax = cx + 50, bx = cx + gap - 52;
      s += L(ax, 136, bx, 136, { stroke: C.red, w: 2.5 });
      s += P([[bx, 136], [bx - 10, 130], [bx - 10, 142]], { fill: C.red, stroke: C.red, sw: 1 });
    }
  }
  s += T(260, 215, `${chain[0]} → ${chain[1]} → ${chain.slice(2).join(' → ')}`, { anchor: 'middle', size: 15, fill: C.line });
  return svg(s);
}
const CHAINS = [['草', '兔', '狐'], ['草', '鼠', '蛇', '鹰'], ['树叶', '毛毛虫', '鸟', '鹰'], ['浮游植物', '小鱼', '大鱼']];
for (const [i, ch] of CHAINS.entries()) {
  const f = foodChain(ch);
  if (i % 2 === 0) {
    add(choice(K, 5, '食物链（生产者）', '看图：这条食物链中的生产者是（　）。', ch[0],
      ch.slice(1).concat(['阳光']).slice(0, 3), `食物链从生产者开始，${ch[0]}能自己制造养料，是生产者。`, f, i));
  } else {
    add(choice(K, 5, '食物链（箭头含义）', '看图：食物链中的箭头表示（　）。',
      '物质和能量从被吃的流向吃的', ['吃的流向被吃的', '只表示谁跑得快', '表示生活地点相同'],
      `箭头由${ch[0]}指向${ch[1]}，表示${ch[1]}吃${ch[0]}，物质和能量沿箭头流动。`, f, i));
  }
}

/** 天气符号 */
function weatherIcon(kind, cx, cy, scale = 1) {
  const k = scale;
  if (kind === 'sunny' || kind === '晴') {
    let s = Ci(cx, cy, 20 * k, { fill: '#fde047', stroke: C.amber, sw: 2 });
    for (let a = 0; a < 360; a += 45) {
      const r0 = 27 * k, r1 = 36 * k;
      s += L(cx + r0 * Math.cos(a * Math.PI / 180), cy + r0 * Math.sin(a * Math.PI / 180),
        cx + r1 * Math.cos(a * Math.PI / 180), cy + r1 * Math.sin(a * Math.PI / 180), { stroke: C.amber, w: 2.5 });
    }
    return s;
  }
  let s = '';
  if (kind === 'cloudy' || kind === '阴') {
    s += Ci(cx - 18 * k, cy - 4 * k, 18 * k, { fill: '#e2e8f0', stroke: C.line, sw: 2 });
    s += Ci(cx + 4 * k, cy - 14 * k, 22 * k, { fill: '#e2e8f0', stroke: C.line, sw: 2 });
    s += Ci(cx + 26 * k, cy - 2 * k, 16 * k, { fill: '#e2e8f0', stroke: C.line, sw: 2 });
    s += R(cx - 18 * k, cy - 4 * k, 44 * k, 22 * k, { fill: '#e2e8f0', stroke: 'none' });
    s += L(cx - 18 * k, cy + 18 * k, cx + 26 * k, cy + 18 * k, { stroke: C.line, w: 2 });
  } else if (kind === 'rainy' || kind === '雨') {
    s += weatherIcon('cloudy', cx, cy - 10 * k, k * 0.85);
    for (const dx of [-22, -4, 14, 30]) s += L(cx + dx * k, cy + 18 * k, cx + (dx - 8) * k, cy + 42 * k, { stroke: C.blue, w: 2.4 });
  } else if (kind === 'snowy' || kind === '雪') {
    s += weatherIcon('cloudy', cx, cy - 10 * k, k * 0.85);
    for (const dx of [-20, 0, 20]) s += T(cx + dx * k, cy + 38 * k, '✳', { size: 20 * k, fill: C.blue, anchor: 'middle' });
  } else if (kind === 'windy' || kind === '风') {
    for (const [dy, len] of [[-14, 60], [4, 80], [22, 50]]) {
      s += Path(`M ${cx - 50 * k} ${cy + dy * k} Q ${cx + (len / 2 - 50) * k} ${cy + (dy - 12) * k} ${cx + (len - 50) * k} ${cy + dy * k}`, { stroke: C.blue, sw: 2.5 });
    }
  }
  return s;
}
const WEATHER_CN = [['晴', '晴', ['阴', '雨', '雪']], ['雨', '雨', ['晴', '阴', '雪']], ['雪', '雪', ['晴', '雨', '阴']], ['风', '大风', ['晴', '雨', '雪']], ['阴', '阴', ['晴', '雨', '雪']]];
for (const [i, [kind, label, wrongs]] of WEATHER_CN.entries()) {
  const f = svg(T(20, 28, '天气符号', { size: 15, fill: C.line }) + weatherIcon(kind, 260, 135, 1.35));
  add(choice(K, 3, '天气符号（辨认）', '看图：这个天气符号表示（　）。', label, wrongs,
    `图中符号表示${label}天气。`, f, i));
}
const WEATHER_EN = [['sunny', 'sunny', ['rainy', 'cloudy', 'snowy']], ['rainy', 'rainy', ['sunny', 'windy', 'snowy']], ['snowy', 'snowy', ['sunny', 'rainy', 'cloudy']], ['windy', 'windy', ['sunny', 'rainy', 'snowy']]];
for (const [i, [kind, ans, wrongs]] of WEATHER_EN.entries()) {
  const f = svg(T(20, 28, 'Weather symbol', { size: 15, fill: C.line }) + weatherIcon(kind, 260, 135, 1.35));
  add(choice('英语', 4, 'Weather（看图识天气）', `Look at the picture. The weather is ______.`, ans, wrongs,
    `图中是${ans}（${ { sunny: '晴', rainy: '雨', snowy: '雪', windy: '风' }[ans]}）天气。`, f, i));
}

/** 风向标：箭头指向风吹去的方向，风从相反方向来 */
function windVane(arrowDeg) {
  let s = T(20, 28, '风向标（箭头指风吹去的方向）', { size: 15, fill: C.line });
  const cx = 260, cy = 135;
  s += L(cx, cy - 88, cx, cy + 88, { stroke: C.grid, w: 1.5, dash: '4 4' });
  s += L(cx - 150, cy, cx + 150, cy, { stroke: C.grid, w: 1.5, dash: '4 4' });
  s += T(cx, 42, '北', { anchor: 'middle', size: 15, weight: 'bold' });
  s += T(cx, 240, '南', { anchor: 'middle', size: 15 });
  s += T(cx + 160, cy + 5, '东', { size: 15 });
  s += T(cx - 178, cy + 5, '西', { size: 15 });
  const a = (arrowDeg - 90) * Math.PI / 180;
  const ex = cx + 105 * Math.cos(a), ey = cy + 105 * Math.sin(a);
  s += L(cx, cy, ex, ey, { stroke: C.red, w: 4 });
  const tip = [ex, ey], left = [cx + 75 * Math.cos(a + 0.4), cy + 75 * Math.sin(a + 0.4)], right = [cx + 75 * Math.cos(a - 0.4), cy + 75 * Math.sin(a - 0.4)];
  s += P([tip, left, right], { fill: C.red, stroke: C.red, sw: 1 });
  s += Ci(cx, cy, 6, { fill: C.ink, stroke: C.ink });
  return svg(s);
}
const WINDS = [[90, '东风', ['西风', '南风', '北风']], [270, '西风', ['东风', '南风', '北风']], [0, '北风', ['南风', '东风', '西风']], [180, '南风', ['北风', '东风', '西风']]];
for (const [i, [deg, ans, wrongs]] of WINDS.entries()) {
  const f = windVane(deg);
  add(choice(K, 3, '风向标（判断风向）', '看图：风向标箭头指向风吹去的方向，此时的风向是（　）。', ans, wrongs,
    `箭头指向风吹去的方向，风从相反的${ { 东风: '东', 西风: '西', 北风: '北', 南风: '南' }[ans]}面吹来，所以是${ans}。`, f, i));
}

/** 植物结构 */
function plant(highlight) {
  let s = T(20, 28, '绿色开花植物结构图', { size: 15, fill: C.line });
  const x = 260;
  s += L(x, 95, x, 200, { stroke: C.green, w: 6 });
  s += Path(`M ${x} 180 Q ${x - 45} 175 ${x - 55} 205`, { stroke: C.green, sw: 3 });
  s += Path(`M ${x} 175 Q ${x + 45} 170 ${x + 55} 202`, { stroke: C.green, sw: 3 });
  s += El(x - 48, 105, 32, 13, { fill: highlight === '叶' ? C.paleA : C.paleG, stroke: C.green, sw: 2 });
  s += El(x + 48, 118, 32, 13, { fill: highlight === '叶' ? C.paleA : C.paleG, stroke: C.green, sw: 2 });
  for (const [dx, dy] of [[-18, -22], [18, -22], [-18, 22], [18, 22]]) {
    s += El(x + dx, 72 + dy, 15, 22, { fill: highlight === '花' ? C.paleR : '#fbcfe8', stroke: C.red, sw: 1.6 });
  }
  s += Ci(x, 72, 13, { fill: '#fde047', stroke: C.amber, sw: 2 });
  s += Path(`M ${x} 200 Q ${x - 20} 215 ${x - 36} 228`, { stroke: C.amber, sw: 2 });
  s += Path(`M ${x} 200 Q ${x + 20} 215 ${x + 36} 228`, { stroke: C.amber, sw: 2 });
  // 标注线
  const labels = [['花', x, 58, x + 105, 48], ['叶', x + 48, 118, x + 105, 110], ['茎', x, 145, x + 105, 148], ['根', x - 30, 220, x + 105, 210]];
  for (const [name, x1, y1, x2, y2] of labels) {
    s += L(x1, y1, x2 - 6, y2, { stroke: name === highlight ? C.red : C.grid, w: name === highlight ? 2 : 1.2 });
    s += T(x2, y2 + 5, name, { size: 14, fill: name === highlight ? C.red : C.line, weight: name === highlight ? 'bold' : '' });
  }
  s += T(28, 135, '果实和种子', { size: 13, fill: C.line });
  return svg(s);
}
for (const [i, part] of ['花', '叶', '茎', '根'].entries()) {
  const f = plant(part);
  add(choice(K, 2, '植物（器官辨认）', '看图：红色标注指向的是绿色开花植物的哪个器官？', part,
    ['花', '叶', '茎', '根'].filter((x) => x !== part).concat(['果实']).slice(0, 3),
    `图中红色标注指向的是${part}。`, f, i));
}

/** 昆虫结构：头胸腹 + 6 足 */
function insect(show) {
  let s = T(20, 28, '昆虫身体结构图', { size: 15, fill: C.line });
  s += Ci(175, 130, 32, { fill: show === '头' ? C.paleA : C.paleG, stroke: C.green, sw: 2 });
  s += El(240, 130, 38, 28, { fill: show === '胸' ? C.paleA : C.paleG, stroke: C.green, sw: 2 });
  s += El(320, 130, 58, 36, { fill: show === '腹' ? C.paleA : C.paleG, stroke: C.green, sw: 2 });
  for (const dx of [-12, 12]) s += Path(`M ${175 + dx} 100 Q ${160 + dx} 62 ${140 + dx} 56`, { stroke: C.line, sw: 2 });
  for (const dx of [-20, 0, 20]) {
    s += L(240 + dx, 155, 225 + dx, 200, { stroke: C.line, w: 2 });
    s += L(240 + dx, 105, 225 + dx, 60, { stroke: C.line, w: 2 });
  }
  s += Ci(163, 122, 4, { fill: C.ink });
  s += T(175, 195, '头', { anchor: 'middle', size: 15 });
  s += T(240, 215, '胸（3 对足）', { anchor: 'middle', size: 15 });
  s += T(320, 195, '腹', { anchor: 'middle', size: 15 });
  return svg(s);
}
for (const [i, part] of ['头', '胸', '腹'].entries()) {
  const f = insect(part);
  add(choice(K, 3, '昆虫（身体结构）', '看图：昆虫身体分为头、胸、腹三部分，黄色高亮的是（　）。', part,
    ['头', '胸', '腹'].filter((x) => x !== part).concat(['翅膀']).slice(0, 3),
    `黄色高亮部分是${part}；昆虫的 3 对足长在胸部。`, f, i));
}
add(judge(K, 3, '昆虫（足的数量）', '看图：图中昆虫的胸部长有 3 对足，这是昆虫的共同特征。', true,
  '昆虫都有 3 对足，都长在胸部。', insect('胸')));

/** 磁铁磁极 */
function magnets(aRight, bLeft) {
  let s = T(20, 28, '两块条形磁铁靠近', { size: 15, fill: C.line });
  const draw = (x, left, right) => {
    s += R(x, 105, 70, 62, { fill: C.paleR, stroke: C.red, sw: 1.6 });
    s += R(x + 70, 105, 70, 62, { fill: C.pale, stroke: C.blue, sw: 1.6 });
    s += T(x + 35, 143, left, { anchor: 'middle', size: 20, weight: 'bold', fill: C.red });
    s += T(x + 105, 143, right, { anchor: 'middle', size: 20, weight: 'bold', fill: C.blue });
  };
  draw(80, aRight === 'N' ? 'S' : 'N', aRight);
  draw(300, bLeft, bLeft === 'N' ? 'S' : 'N');
  s += L(218, 136, 290, 136, { stroke: C.line, w: 1.5, dash: '5 4' });
  s += T(254, 118, aRight === bLeft ? '相互排斥' : '相互吸引', { anchor: 'middle', size: 14, fill: C.amber });
  return svg(s);
}
for (const [i, [a, b]] of [['N', 'N'], ['S', 'S'], ['N', 'S'], ['S', 'N']].entries()) {
  const f = magnets(a, b);
  const same = a === b;
  add(choice(K, 2, '磁铁（磁极相互作用）', `看图：靠近的两个磁极分别是 ${a} 极和 ${b} 极，它们会（　）。`,
    same ? '相互排斥' : '相互吸引', ['相互排斥', '相互吸引', '没有作用', '变成铁'].filter((x) => x !== (same ? '相互排斥' : '相互吸引')).slice(0, 3),
    same ? '同名磁极相互排斥。' : '异名磁极相互吸引。', f, i));
}

/** 影子的方向 */
function shadow(sunLeft) {
  let s = T(20, 28, '太阳与影子的方向', { size: 15, fill: C.line });
  const sx = sunLeft ? 80 : 440, px = 260;
  s += Ci(sx, 58, 22, { fill: '#fde047', stroke: C.amber, sw: 2 });
  s += L(sx + (sunLeft ? 22 : -22), 72, px, 150, { stroke: C.amber, w: 1.5, dash: '5 4' });
  s += L(px, 108, px, 192, { stroke: C.ink, w: 6 });
  s += L(90, 192, 430, 192, { stroke: C.line, w: 2 });
  const ex = sunLeft ? px + 105 : px - 105;
  s += P([[px, 192], [ex, 192], [sunLeft ? ex - 18 : ex + 18, 192]], { fill: '#94a3b8', stroke: 'none' });
  s += Path(`M ${px} 192 L ${ex} 192 L ${ex + (sunLeft ? -20 : 20)} 204 L ${px} 204 Z`, { fill: '#64748b', stroke: 'none' });
  s += T(sx, 24, '太阳', { anchor: 'middle', size: 14, fill: C.amber });
  s += T((px + ex) / 2, 224, '影子', { anchor: 'middle', size: 14, fill: C.line });
  return svg(s);
}
for (const [i, left] of [true, false].entries()) {
  const f = shadow(left);
  const ans = left ? '右' : '左';
  add(choice(K, 5, '光与影子（方向）', `看图：太阳在物体的${left ? '左' : '右'}侧，物体的影子在（　）侧。`, `${ans}侧`,
    ['左侧', '右侧', '正上方'].filter((x) => x !== ans + '侧').concat(['没有影子']).slice(0, 3),
    `光沿直线传播，影子出现在背光的一侧，即${ans}侧。`, f, i));
}

/** 校园生物分布图图例 */
function bioMap() {
  let s = T(20, 28, '校园生物分布图（含图例）', { size: 15, fill: C.line });
  s += R(45, 55, 300, 175, { fill: '#f0fdf4', stroke: C.green, rx: 8 });
  s += T(195, 44, '校园', { anchor: 'middle', size: 13, fill: C.line });
  s += Ci(120, 105, 12, { fill: C.blue });
  s += Ci(260, 165, 12, { fill: C.blue });
  s += Ci(290, 95, 10, { fill: C.amber });
  s += Ci(100, 190, 10, { fill: C.amber });
  s += R(370, 60, 130, 160, { fill: '#fff', stroke: C.line, rx: 8 });
  s += T(435, 82, '图例', { anchor: 'middle', size: 15, weight: 'bold' });
  s += Ci(395, 112, 9, { fill: C.blue });
  s += T(412, 117, '蒲公英', { size: 14 });
  s += Ci(395, 152, 9, { fill: C.amber });
  s += T(412, 157, '蚂蚁', { size: 14 });
  s += T(385, 200, '上北 ↓', { size: 12, fill: C.line });
  return svg(s);
}
add(choice(K, 6, '校园生物分布图（图例）', '看图：分布图中蓝色圆点表示哪种生物？', '蒲公英', ['蚂蚁', '教学楼', '操场'],
  '对照图例，蓝色圆点代表蒲公英，橙色圆点代表蚂蚁。', bioMap(), 0));
add(judge(K, 6, '校园生物分布图（图例）', '看图：分布图上的图例用来说明每种符号代表的生物，方便读图。', true,
  '图例说明符号含义，是读懂分布图的关键。', bioMap()));

// ================================================================ 英语
const E = '英语';

/** 简笔水果 */
function fruitShape(kind, cx, cy, s = 1) {
  const k = s;
  if (kind === 'apple') {
    let r = Path(`M ${cx} ${cy - 22 * k} Q ${cx - 38 * k} ${cy - 42 * k} ${cx - 34 * k} ${cy - 4 * k} Q ${cx - 30 * k} ${cy + 38 * k} ${cx} ${cy + 28 * k} Q ${cx + 30 * k} ${cy + 38 * k} ${cx + 34 * k} ${cy - 4 * k} Q ${cx + 38 * k} ${cy - 42 * k} ${cx} ${cy - 22 * k} Z`, { fill: C.paleR, stroke: C.red, sw: 2 });
    r += L(cx, cy - 22 * k, cx + 5 * k, cy - 42 * k, { stroke: C.green, w: 3 });
    return r + El(cx + 18 * k, cy - 36 * k, 12 * k, 5 * k, { fill: C.paleG, stroke: C.green, sw: 1.5 });
  }
  if (kind === 'orange') {
    let r = Ci(cx, cy, 25 * k, { fill: '#fed7aa', stroke: C.amber, sw: 2 });
    r += El(cx + 4 * k, cy - 26 * k, 10 * k, 5 * k, { fill: C.paleG, stroke: C.green, sw: 1.5 });
    return r;
  }
  if (kind === 'pear') {
    let r = Ci(cx, cy + 14 * k, 20 * k, { fill: '#fef08a', stroke: C.amber, sw: 2 });
    r += Ci(cx, cy - 8 * k, 13 * k, { fill: '#fef08a', stroke: C.amber, sw: 2 });
    r += L(cx, cy - 21 * k, cx + 8 * k, cy - 32 * k, { stroke: C.green, w: 2.5 });
    return r;
  }
  if (kind === 'banana') {
    return Path(`M ${cx - 32 * k} ${cy - 18 * k} Q ${cx} ${cy + 42 * k} ${cx + 34 * k} ${cy - 14 * k} Q ${cx + 4 * k} ${cy + 22 * k} ${cx - 32 * k} ${cy - 18 * k} Z`, { fill: '#fde047', stroke: C.amber, sw: 2 });
  }
  if (kind === 'grape') {
    let r = '';
    for (const [dx, dy] of [[-16, -12], [0, -14], [16, -12], [-8, 4], [8, 4], [0, 20]]) {
      r += Ci(cx + dx * k, cy + dy * k, 11 * k, { fill: '#c4b5fd', stroke: C.purple, sw: 1.5 });
    }
    return r + L(cx, cy - 24 * k, cx + 8 * k, cy - 36 * k, { stroke: C.green, w: 2.5 });
  }
  return Path(`M ${cx - 36 * k} ${cy - 12 * k} A ${36 * k} ${36 * k} 0 0 0 ${cx + 36 * k} ${cy - 12 * k} Z`, { fill: C.paleG, stroke: C.green, sw: 2 })
    + L(cx - 36 * k, cy - 12 * k, cx + 36 * k, cy - 12 * k, { stroke: C.ink, w: 2 });
}
const FRUITS = [['apple', '苹果'], ['banana', '香蕉'], ['orange', '橙子'], ['pear', '梨'], ['grape', '葡萄'], ['watermelon', '西瓜']];
for (const [i, [word, cn]] of FRUITS.entries()) {
  const f = svg(T(20, 28, 'Look and choose the fruit', { size: 15, fill: C.line }) + fruitShape(word, 260, 140, 1.8));
  const wrongs = FRUITS.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3);
  add(choice(E, 3, 'Fruits（看图选词）', 'Look at the picture. It is an/a ______.', word, wrongs,
    `图中是${cn}，英文是 ${word}。`, f, i));
}
/** 按图数水果 */
for (const [i, [word, cn, n]] of [['apple', '苹果', 4], ['orange', '橙子', 5], ['pear', '梨', 3], ['banana', '香蕉', 6]].entries()) {
  let s = T(20, 28, 'How many?', { size: 15, fill: C.line });
  const per = Math.ceil(n / 2);
  for (let j = 0; j < n; j++) {
    const row = Math.floor(j / per), col = j % per;
    const cnt = row === 0 ? Math.min(per, n) : n - per;
    const x0 = (W - cnt * 82) / 2 + 41;
    s += fruitShape(word, x0 + col * 82, 100 + row * 86, 0.85);
  }
  const f = svg(s);
  const NUM = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  add(choice(E, 3, 'How many（看图数数）', `Look at the picture. How many ${word}s are there?`, NUM[n - 1],
    NUM.filter((x) => x !== NUM[n - 1]).slice(0, 3), `图中一共有 ${n} 个${cn}，英文是 ${NUM[n - 1]}。`, f, i));
}

/** 简笔动物 */
function animalShape(kind, cx, cy, s = 1) {
  const k = s;
  const ear = (dx, dy, fill) => Ci(cx + dx * k, cy + dy * k, 13 * k, { fill, stroke: C.line, sw: 1.8 });
  if (kind === 'cat') {
    let r = P([[cx - 38 * k, cy - 16 * k], [cx - 28 * k, cy - 52 * k], [cx - 8 * k, cy - 26 * k]], { fill: C.paleA, stroke: C.line });
    r += P([[cx + 38 * k, cy - 16 * k], [cx + 28 * k, cy - 52 * k], [cx + 8 * k, cy - 26 * k]], { fill: C.paleA, stroke: C.line });
    r += Ci(cx, cy, 38 * k, { fill: C.paleA, stroke: C.line, sw: 2 });
    r += Ci(cx - 14 * k, cy - 6 * k, 4 * k, { fill: C.ink });
    r += Ci(cx + 14 * k, cy - 6 * k, 4 * k, { fill: C.ink });
    r += P([[cx - 5 * k, cy + 8 * k], [cx + 5 * k, cy + 8 * k], [cx, cy + 14 * k]], { fill: C.red });
    for (const dy of [4, 12]) { r += L(cx - 14 * k, cy + dy * k, cx - 48 * k, cy + (dy - 5) * k, { stroke: C.line, w: 1.4 }); r += L(cx + 14 * k, cy + dy * k, cx + 48 * k, cy + (dy - 5) * k, { stroke: C.line, w: 1.4 }); }
    return r;
  }
  if (kind === 'dog') {
    let r = El(cx - 34 * k, cy + 2 * k, 14 * k, 28 * k, { fill: '#d6b48a', stroke: C.line, sw: 2 });
    r += El(cx + 34 * k, cy + 2 * k, 14 * k, 28 * k, { fill: '#d6b48a', stroke: C.line, sw: 2 });
    r += Ci(cx, cy, 36 * k, { fill: '#f5dfc2', stroke: C.line, sw: 2 });
    r += Ci(cx - 13 * k, cy - 6 * k, 4 * k, { fill: C.ink });
    r += Ci(cx + 13 * k, cy - 6 * k, 4 * k, { fill: C.ink });
    r += El(cx, cy + 14 * k, 7 * k, 5 * k, { fill: C.ink });
    return r;
  }
  if (kind === 'pig') {
    let r = ear(-30, -34, C.paleR) + ear(30, -34, C.paleR);
    r += Ci(cx, cy, 38 * k, { fill: '#fecdd3', stroke: C.line, sw: 2 });
    r += Ci(cx - 14 * k, cy - 8 * k, 4 * k, { fill: C.ink });
    r += Ci(cx + 14 * k, cy - 8 * k, 4 * k, { fill: C.ink });
    r += El(cx, cy + 12 * k, 15 * k, 10 * k, { fill: '#fb7185', stroke: C.line, sw: 1.5 });
    r += Ci(cx - 5 * k, cy + 12 * k, 2.4 * k, { fill: C.ink });
    r += Ci(cx + 5 * k, cy + 12 * k, 2.4 * k, { fill: C.ink });
    return r;
  }
  if (kind === 'duck') {
    let r = Ci(cx, cy, 34 * k, { fill: '#fef08a', stroke: C.line, sw: 2 });
    r += Ci(cx - 11 * k, cy - 8 * k, 3.5 * k, { fill: C.ink });
    r += Path(`M ${cx + 30 * k} ${cy + 4 * k} Q ${cx + 62 * k} ${cy - 2 * k} ${cx + 58 * k} ${cy + 12 * k} Q ${cx + 40 * k} ${cy + 16 * k} ${cx + 30 * k} ${cy + 12 * k} Z`, { fill: C.amber, stroke: C.line, sw: 1.5 });
    return r;
  }
  if (kind === 'panda') {
    let r = Ci(cx - 28 * k, cy - 30 * k, 14 * k, { fill: C.ink });
    r += Ci(cx + 28 * k, cy - 30 * k, 14 * k, { fill: C.ink });
    r += Ci(cx, cy, 38 * k, { fill: '#fff', stroke: C.line, sw: 2 });
    r += El(cx - 15 * k, cy - 4 * k, 11 * k, 14 * k, { fill: C.ink });
    r += El(cx + 15 * k, cy - 4 * k, 11 * k, 14 * k, { fill: C.ink });
    r += Ci(cx - 15 * k, cy - 4 * k, 3 * k, { fill: '#fff' });
    r += Ci(cx + 15 * k, cy - 4 * k, 3 * k, { fill: '#fff' });
    r += El(cx, cy + 16 * k, 6 * k, 4 * k, { fill: C.ink });
    return r;
  }
  if (kind === 'rabbit') {
    let r = El(cx - 16 * k, cy - 55 * k, 10 * k, 30 * k, { fill: '#fff', stroke: C.line, sw: 2 });
    r += El(cx + 16 * k, cy - 55 * k, 10 * k, 30 * k, { fill: '#fff', stroke: C.line, sw: 2 });
    r += Ci(cx, cy, 34 * k, { fill: '#fff', stroke: C.line, sw: 2 });
    r += Ci(cx - 12 * k, cy - 5 * k, 3.5 * k, { fill: C.ink });
    r += Ci(cx + 12 * k, cy - 5 * k, 3.5 * k, { fill: C.ink });
    r += P([[cx - 5 * k, cy + 8 * k], [cx + 5 * k, cy + 8 * k], [cx, cy + 14 * k]], { fill: C.paleR });
    return r;
  }
  return Ci(cx, cy, 34 * k, { fill: '#e9d5ff', stroke: C.line, sw: 2 });
}
const ANIMALS = [['cat', '猫'], ['dog', '狗'], ['pig', '猪'], ['duck', '鸭子'], ['panda', '熊猫'], ['rabbit', '兔子']];
for (const [i, [word, cn]] of ANIMALS.entries()) {
  const f = svg(T(20, 28, 'Look and choose the animal', { size: 15, fill: C.line }) + animalShape(word, 260, 140, 1.5));
  const wrongs = ANIMALS.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3);
  add(choice(E, 3, 'Animals（看图选词）', 'Look at the picture. It is a ______.', word, wrongs,
    `图中是${cn}，英文是 ${word}。`, f, i));
}

/** 文具 */
function stationeryShape(kind, cx, cy) {
  if (kind === 'book') return R(cx - 50, cy - 35, 100, 70, { fill: C.pale, stroke: C.blue, rx: 4 }) + L(cx - 38, cy - 35, cx - 38, cy + 35, { stroke: C.blue, w: 2 });
  if (kind === 'pencil') return P([[cx - 18, cy - 55], [cx + 18, cy - 55], [cx + 18, cy + 35], [cx, cy + 58], [cx - 18, cy + 35]], { fill: '#fde047', stroke: C.amber }) + L(cx - 18, cy - 38, cx + 18, cy - 38, { stroke: C.line, w: 2 });
  if (kind === 'ruler') {
    let s = R(cx - 80, cy - 18, 160, 36, { fill: C.paleA, stroke: C.amber, rx: 3 });
    for (let x = -60; x <= 60; x += 20) s += L(cx + x, cy - 18, cx + x, cy + (x % 40 === 0 ? 2 : -4), { stroke: C.line, w: 1.5 });
    return s;
  }
  if (kind === 'bag') return Path(`M ${cx - 45} ${cy - 20} L ${cx - 38} ${cy + 45} L ${cx + 38} ${cy + 45} L ${cx + 45} ${cy - 20} Z`, { fill: C.paleG, stroke: C.green, sw: 2 })
    + Path(`M ${cx - 22} ${cy - 20} Q ${cx} ${cy - 62} ${cx + 22} ${cy - 20}`, { stroke: C.green, sw: 3 });
  return R(cx - 48, cy - 22, 96, 44, { fill: C.paleR, stroke: C.red, rx: 8 });
}
const STATIONERY = [['book', '书'], ['pencil', '铅笔'], ['ruler', '尺子'], ['bag', '书包'], ['eraser', '橡皮']];
for (const [i, [word, cn]] of STATIONERY.entries()) {
  const f = svg(T(20, 28, 'Look and choose', { size: 15, fill: C.line }) + stationeryShape(word, 260, 140));
  add(choice(E, 3, 'School things（看图选词）', 'Look at the picture. It is a/an ______.', word,
    STATIONERY.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3),
    `图中是${cn}，英文是 ${word}。`, f, i));
}

/** 颜色块 */
const COLORS = [['red', '红色', '#ef4444'], ['blue', '蓝色', '#3b82f6'], ['green', '绿色', '#22c55e'], ['yellow', '黄色', '#eab308'], ['black', '黑色', '#1f2937'], ['white', '白色', '#ffffff']];
for (const [i, [word, cn, hex]] of COLORS.entries()) {
  const f = svg(T(20, 28, 'What colour is it?', { size: 15, fill: C.line }) + R(170, 65, 180, 130, { fill: hex, stroke: C.line, rx: 12 }));
  add(choice(E, 3, 'Colours（看图选颜色）', 'Look at the colour block. It is ______.', word,
    COLORS.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3),
    `图中色块是${cn}，英文是 ${word}。`, f, i));
}

/** 方位介词：球与盒子 */
function positionFig(rel) {
  let s = T(20, 28, 'Where is the ball?', { size: 15, fill: C.line });
  const bx = 210, by = 105, bw = 100, bh = 80;
  if (rel === 'behind') s += Ci(bx + bw / 2, by + bh / 2, 20, { fill: C.red });
  s += R(bx, by, bw, bh, { fill: C.pale, stroke: C.blue, rx: 4 });
  const ball = (x, y) => Ci(x, y, 20, { fill: C.red, stroke: C.ink, sw: 1.8 });
  if (rel === 'in') s += ball(bx + bw / 2, by + bh / 2 + 12);
  if (rel === 'on') s += ball(bx + bw / 2, by - 18);
  if (rel === 'under') s += ball(bx + bw / 2, by + bh + 22);
  if (rel === 'near') s += ball(bx + bw + 45, by + bh / 2);
  if (rel === 'in front of') s += ball(bx + bw / 2, by + bh + 22);
  if (rel === 'behind') s += T(260, 218, '球在盒子后面（被遮住）', { anchor: 'middle', size: 13, fill: C.line });
  return svg(s);
}
const PREPS = [['in', '在……里面'], ['on', '在……上面'], ['under', '在……下面'], ['near', '在……旁边'], ['behind', '在……后面']];
for (const [i, [word, cn]] of PREPS.entries()) {
  const f = positionFig(word);
  add(choice(E, 4, 'Where is...（方位介词）', 'Look at the picture. The ball is ______ the box.',
    word, PREPS.filter((x) => x[0] !== word).map((x) => x[0]).slice(0, 3),
    `球${cn}，用 ${word}。`, f, i));
}

/** 钟面（英语时间） */
function clockEn(hour) {
  let s = T(20, 28, 'What time is it?', { size: 15, fill: C.line });
  const cx = 260, cy = 140, r = 80;
  s += Ci(cx, cy, r, { fill: '#fff', stroke: C.ink, sw: 3 });
  for (let h = 1; h <= 12; h++) {
    const a = (h * 30 - 90) * Math.PI / 180;
    s += T(cx + (r - 18) * Math.cos(a), cy + (r - 18) * Math.sin(a) + 5, String(h), { anchor: 'middle', size: 14 });
    s += L(cx + (r - 7) * Math.cos(a), cy + (r - 7) * Math.sin(a), cx + r * Math.cos(a), cy + r * Math.sin(a), { stroke: C.line, w: 1.6 });
  }
  const a = (hour * 30 - 90) * Math.PI / 180;
  s += L(cx, cy, cx + 44 * Math.cos(a), cy + 44 * Math.sin(a), { stroke: C.red, w: 4, cap: true });
  s += L(cx, cy, cx, cy - 58, { stroke: C.ink, w: 3, cap: true });
  s += Ci(cx, cy, 5, { fill: C.ink });
  return svg(s);
}
const NUMWORD = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
for (const [i, h] of [3, 7, 9, 12, 5].entries()) {
  const f = clockEn(h);
  const ans = `It's ${NUMWORD[h]} o'clock.`;
  const wrongs = [NUMWORD[(h % 12) + 1], NUMWORD[(h + 10) % 12 + 1], NUMWORD[(h + 8) % 12 + 1]]
    .filter((w) => w !== NUMWORD[h]).slice(0, 3).map((w) => `It's ${w} o'clock.`);
  add(choice(E, 4, 'Time（看钟面说时间）', 'Look at the clock. ______', ans, wrongs,
    `时针指向 ${h}，是 ${NUMWORD[h]} 点：${ans}`, f, i));
}

/** 简笔人物 + 身体部位高亮 */
function bodyFig(highlight) {
  let s = T(20, 28, 'Body parts', { size: 15, fill: C.line });
  const cx = 260;
  const col = (p) => p === highlight ? C.paleA : C.pale;
  const str = (p) => p === highlight ? C.red : C.line;
  s += Ci(cx, 72, 28, { fill: col('head'), stroke: str('head'), sw: 2.5 });
  s += Ci(cx - 10, 66, 3, { fill: C.ink }) + Ci(cx + 10, 66, 3, { fill: C.ink });
  s += Path(`M ${cx - 8} 82 Q ${cx} 89 ${cx + 8} 82`, { stroke: str('mouth'), sw: 2 });
  s += L(cx, 100, cx, 178, { stroke: C.line, w: 6 });
  s += L(cx - 48, 122, cx + 48, 122, { stroke: str('arm'), w: 7 });
  s += L(cx, 178, cx - 34, 225, { stroke: str('leg'), w: 7 });
  s += L(cx, 178, cx + 34, 225, { stroke: str('leg'), w: 7 });
  const labels = [['head', cx + 36, 54, 395], ['arm', cx + 55, 122, 420], ['leg', cx + 40, 212, 400]];
  for (const [name, x1, y1, x2] of labels) s += T(x2, y1 + 4, name, { size: 14, fill: name === highlight ? C.red : C.line });
  return svg(s);
}
const BODY = [['head', '头'], ['arm', '胳膊'], ['leg', '腿']];
for (const [i, [word, cn]] of BODY.entries()) {
  const f = bodyFig(word);
  add(choice(E, 4, 'Body（看图选部位）', 'Look at the picture. The yellow highlighted part is the ______.', word,
    BODY.filter((x) => x[0] !== word).map((x) => x[0]).concat(['nose']).slice(0, 3),
    `黄色高亮的是${cn}，英文是 ${word}。`, f, i));
}

/** 季节 */
function seasonFig(kind) {
  let s = T(20, 28, 'Which season is it?', { size: 15, fill: C.line });
  if (kind === 'spring') {
    s += L(260, 210, 260, 120, { stroke: C.green, w: 5 });
    for (const [dx, dy] of [[-30, 150], [30, 140], [-22, 112], [24, 102]]) s += Ci(260 + dx, dy, 10, { fill: '#f9a8d4', stroke: C.red, sw: 1.5 });
    s += T(260, 240, 'flowers', { anchor: 'middle', size: 13, fill: C.green });
  } else if (kind === 'summer') {
    s += weatherIcon('sunny', 260, 135, 2);
    s += T(260, 240, 'hot and sunny', { anchor: 'middle', size: 13, fill: C.amber });
  } else if (kind === 'autumn') {
    for (const [dx, dy] of [[-45, 100], [0, 130], [45, 95], [-20, 165], [30, 165]]) {
      s += El(260 + dx, dy, 15, 8, { fill: '#fb923c', stroke: C.amber, sw: 1.5 });
    }
    s += T(260, 240, 'fallen leaves', { anchor: 'middle', size: 13, fill: C.amber });
  } else {
    s += weatherIcon('snowy', 260, 125, 1.5);
    s += T(260, 240, 'cold and snowy', { anchor: 'middle', size: 13, fill: C.blue });
  }
  return svg(s);
}
const SEASONS = [['spring', '春天'], ['summer', '夏天'], ['autumn', '秋天'], ['winter', '冬天']];
for (const [i, [word, cn]] of SEASONS.entries()) {
  const f = seasonFig(word);
  add(choice(E, 5, 'Seasons（看图选季节）', 'Look at the picture. It is ______.', word,
    SEASONS.filter((x) => x[0] !== word).map((x) => x[0]).slice(0, 3),
    `图中是${cn}，英文是 ${word}。`, f, i));
}

/** 食物与饮品 */
function foodShape(kind, cx, cy) {
  if (kind === 'rice' || kind === 'noodles') {
    let s = Path(`M ${cx - 48} ${cy} Q ${cx} ${cy + 58} ${cx + 48} ${cy} Z`, { fill: '#fff', stroke: C.line, sw: 2 });
    s += El(cx, cy, 48, 12, { fill: kind === 'rice' ? '#fff' : '#fef3c7', stroke: C.line, sw: 2 });
    if (kind === 'noodles') for (const dx of [-24, -10, 5, 20]) s += Path(`M ${cx + dx} ${cy - 16} Q ${cx + dx + 8} ${cy - 34} ${cx + dx + 14} ${cy - 10}`, { stroke: C.amber, sw: 2 });
    return s;
  }
  if (kind === 'milk') return R(cx - 26, cy - 42, 52, 84, { fill: C.pale, stroke: C.blue, rx: 4 }) + T(cx, cy + 6, 'MILK', { anchor: 'middle', size: 13, fill: C.blue });
  if (kind === 'egg') return El(cx, cy, 28, 38, { fill: '#fef3c7', stroke: C.amber, sw: 2 });
  if (kind === 'bread') return Path(`M ${cx - 45} ${cy + 25} Q ${cx - 55} ${cy - 35} ${cx} ${cy - 35} Q ${cx + 55} ${cy - 35} ${cx + 45} ${cy + 25} Z`, { fill: '#fed7aa', stroke: C.amber, sw: 2 });
  return P([[cx - 45, cy + 35], [cx, cy - 40], [cx + 45, cy + 35]], { fill: C.paleR, stroke: C.red, sw: 2 });
}
const FOODS = [['rice', '米饭'], ['noodles', '面条'], ['milk', '牛奶'], ['egg', '鸡蛋'], ['bread', '面包'], ['cake', '蛋糕']];
for (const [i, [word, cn]] of FOODS.entries()) {
  const f = svg(T(20, 28, 'What would you like?', { size: 15, fill: C.line }) + foodShape(word, 260, 138));
  add(choice(E, 5, 'Food（看图选词）', 'Look at the picture. It is ______.', word,
    FOODS.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3),
    `图中是${cn}，英文是 ${word}。`, f, i));
}

/** 交通工具 + 价格标签 + 课程表 */
function vehicleShape(kind, cx, cy) {
  if (kind === 'bus') return R(cx - 75, cy - 35, 150, 65, { fill: '#fde047', stroke: C.amber, rx: 8 })
    + R(cx - 58, cy - 22, 40, 26, { fill: C.sky, stroke: C.line }) + R(cx - 8, cy - 22, 40, 26, { fill: C.sky, stroke: C.line })
    + R(cx + 42, cy - 22, 25, 26, { fill: C.sky, stroke: C.line })
    + Ci(cx - 45, cy + 34, 12, { fill: C.ink }) + Ci(cx + 45, cy + 34, 12, { fill: C.ink });
  if (kind === 'car') return Path(`M ${cx - 65} ${cy + 15} L ${cx - 50} ${cy - 15} L ${cx - 20} ${cy - 38} L ${cx + 25} ${cy - 38} L ${cx + 52} ${cy - 15} L ${cx + 65} ${cy + 15} Z`, { fill: C.paleR, stroke: C.red, sw: 2 })
    + Ci(cx - 36, cy + 18, 13, { fill: C.ink }) + Ci(cx + 36, cy + 18, 13, { fill: C.ink });
  if (kind === 'bike') return Ci(cx - 50, cy + 25, 26, { stroke: C.line, sw: 3 }) + Ci(cx + 50, cy + 25, 26, { stroke: C.line, sw: 3 })
    + L(cx - 50, cy + 25, cx - 5, cy - 20, { stroke: C.red, w: 3 }) + L(cx - 5, cy - 20, cx + 50, cy + 25, { stroke: C.red, w: 3 });
  if (kind === 'plane') return Path(`M ${cx - 80} ${cy + 5} L ${cx + 60} ${cy - 25} L ${cx + 80} ${cy - 10} L ${cx + 20} ${cy + 20} L ${cx - 5} ${cy + 60} L ${cx - 25} ${cy + 55} L ${cx - 20} ${cy + 18} Z`, { fill: C.pale, stroke: C.blue, sw: 2 });
  return Path(`M ${cx - 75} ${cy + 20} L ${cx - 55} ${cy - 15} L ${cx + 55} ${cy - 15} L ${cx + 75} ${cy + 20} Z`, { fill: C.pale, stroke: C.blue, sw: 2 })
    + L(cx - 20, cy - 15, cx - 20, cy - 55, { stroke: C.line, w: 2 }) + Path(`M ${cx - 20} ${cy - 55} Q ${cx + 20} ${cy - 40} ${cx - 20} ${cy - 20}`, { fill: '#fff', stroke: C.line, sw: 1.5 });
}
const VEHICLES = [['bus', '公共汽车'], ['car', '小汽车'], ['bike', '自行车'], ['plane', '飞机'], ['ship', '轮船']];
for (const [i, [word, cn]] of VEHICLES.entries()) {
  const f = svg(T(20, 28, 'How do you go there?', { size: 15, fill: C.line }) + vehicleShape(word, 260, 135));
  add(choice(E, 6, 'Transport（看图选交通工具）', 'Look at the picture. It is a ______.', word,
    VEHICLES.filter((x) => x[0] !== word).map((x) => x[0]).sort().slice(0, 3),
    `图中是${cn}，英文是 ${word}。`, f, i));
}
for (const [i, [price, item]] of [[12, 'a book'], [25, 'a bag'], [8, 'a pencil'], [40, 'a cake']].entries()) {
  let s = T(20, 28, 'Price tag', { size: 15, fill: C.line });
  s += R(135, 62, 250, 130, { fill: '#fff', stroke: C.amber, rx: 10, sw: 3 });
  s += T(260, 108, item, { anchor: 'middle', size: 24, weight: 'bold' });
  s += T(260, 165, `¥ ${price}`, { anchor: 'middle', size: 30, fill: C.red, weight: 'bold' });
  const f = svg(s);
  add(fill(E, 6, 'Shopping（看价签问答）', `Look at the price tag. How much is ${item}? It's ______ yuan.`, price,
    `价签上写着 ¥${price}，所以是 ${price} yuan。`, f));
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const LESSONS = ['English', 'maths', 'Chinese', 'music', 'PE', 'art', 'science'];
for (const [i, day] of DAYS.slice(0, 3).entries()) {
  const subs = [LESSONS[(i * 2) % LESSONS.length], LESSONS[(i * 2 + 1) % LESSONS.length], LESSONS[(i * 2 + 2) % LESSONS.length], LESSONS[(i * 2 + 3) % LESSONS.length]];
  let s = T(20, 28, 'School timetable', { size: 15, fill: C.line });
  s += R(40, 50, 440, 175, { fill: '#fff', stroke: C.line, rx: 6 });
  s += R(40, 50, 440, 36, { fill: C.pale, stroke: C.line });
  s += T(260, 76, day, { anchor: 'middle', size: 19, weight: 'bold' });
  subs.forEach((sub, j) => {
    const x = 40 + j * 110;
    s += L(x + 110, 50, x + 110, 225, { stroke: C.grid, w: 1.5 });
    s += T(x + 55, 125, `第${j + 1}节`, { anchor: 'middle', size: 13, fill: C.line });
    s += T(x + 55, 172, sub, { anchor: 'middle', size: 16, weight: 'bold', fill: C.blue });
  });
  const f = svg(s);
  add(choice(E, 6, 'Timetable（看课程表）', `Look at the timetable. What do you have on ${day}?`,
    subs.join(', '), [LESSONS.slice(0, 4).join(', '), LESSONS.slice(2, 6).join(', '), LESSONS.slice(3, 7).join(', ')].filter((x) => x !== subs.join(', ')).slice(0, 3),
    `${day} 的课程依次是 ${subs.join(', ')}。`, f, i));
}

// ================================================================ 语文
const Y = '语文';

/** 象形字演变：左古文图形，右箭头 + 现代汉字 */
function pictograph(modern) {
  let s = T(20, 28, '看图猜汉字（象形字演变）', { size: 15, fill: C.line });
  s += R(55, 60, 165, 145, { fill: '#fff', stroke: C.grid, rx: 8 });
  s += T(137, 222, '古文字形', { anchor: 'middle', size: 13, fill: C.line });
  const cx = 137, cy = 132;
  if (modern === '日') s += Ci(cx, cy, 34, { fill: C.paleA, stroke: C.amber, sw: 3 }) + Ci(cx, cy, 6, { fill: C.amber });
  else if (modern === '月') s += Path(`M ${cx + 10} ${cy - 42} Q ${cx - 42} ${cy} ${cx + 10} ${cy + 42} Q ${cx - 14} ${cy} ${cx + 10} ${cy - 42} Z`, { fill: C.paleA, stroke: C.amber, sw: 3 });
  else if (modern === '山') s += Path(`M ${cx - 48} ${cy + 34} L ${cx - 28} ${cy - 18} L ${cx - 10} ${cy + 12} L ${cx} ${cy - 42} L ${cx + 12} ${cy + 12} L ${cx + 30} ${cy - 18} L ${cx + 48} ${cy + 34}`, { stroke: C.green, sw: 3.5 });
  else if (modern === '水') {
    s += L(cx, cy - 42, cx, cy + 42, { stroke: C.blue, w: 3.5 });
    for (const dy of [-22, 2, 26]) { s += Path(`M ${cx - 30} ${cy + dy} Q ${cx - 16} ${cy + dy - 10} ${cx - 8} ${cy + dy}`, { stroke: C.blue, sw: 2.5 }); s += Path(`M ${cx + 8} ${cy + dy} Q ${cx + 18} ${cy + dy - 10} ${cx + 30} ${cy + dy}`, { stroke: C.blue, sw: 2.5 }); }
  } else if (modern === '火') {
    s += Path(`M ${cx} ${cy - 44} Q ${cx + 26} ${cy - 8} ${cx + 14} ${cy + 26} Q ${cx} ${cy + 44} ${cx - 14} ${cy + 26} Q ${cx - 26} ${cy - 8} ${cx} ${cy - 44} Z`, { fill: C.paleR, stroke: C.red, sw: 3 });
    s += Path(`M ${cx - 36} ${cy + 30} L ${cx - 22} ${cy + 6}`, { stroke: C.red, sw: 3 }) + Path(`M ${cx + 36} ${cy + 30} L ${cx + 22} ${cy + 6}`, { stroke: C.red, sw: 3 });
  } else if (modern === '木') {
    s += L(cx, cy - 42, cx, cy + 44, { stroke: C.green, w: 3.5 });
    s += Path(`M ${cx} ${cy - 12} L ${cx - 38} ${cy + 18}`, { stroke: C.green, sw: 3 }) + Path(`M ${cx} ${cy - 12} L ${cx + 38} ${cy + 18}`, { stroke: C.green, sw: 3 });
    s += L(cx, cy + 18, cx - 28, cy + 44, { stroke: C.green, w: 3 }) + L(cx, cy + 18, cx + 28, cy + 44, { stroke: C.green, w: 3 });
  } else if (modern === '人') {
    s += Path(`M ${cx} ${cy - 42} Q ${cx - 4} ${cy} ${cx - 36} ${cy + 42}`, { stroke: C.purple, sw: 4 });
    s += Path(`M ${cx} ${cy - 12} Q ${cx + 10} ${cy + 18} ${cx + 36} ${cy + 42}`, { stroke: C.purple, sw: 4 });
  } else if (modern === '口') s += R(cx - 36, cy - 32, 72, 64, { stroke: C.purple, sw: 4, rx: 4 });
  else if (modern === '目') s += El(cx, cy, 42, 26, { stroke: C.purple, sw: 3.5 }) + L(cx - 20, cy, cx + 20, cy, { stroke: C.purple, w: 3 });
  else if (modern === '田') s += R(cx - 38, cy - 38, 76, 76, { stroke: C.green, sw: 3.5 }) + L(cx, cy - 38, cx, cy + 38, { stroke: C.green, w: 3 }) + L(cx - 38, cy, cx + 38, cy, { stroke: C.green, w: 3 });
  else {
    s += L(cx - 42, cy - 28, cx + 42, cy - 28, { stroke: C.blue, w: 3.5 });
    for (const dx of [-24, 0, 24]) s += Ci(cx + dx, cy + 4, 5, { fill: C.blue }) + Ci(cx + dx, cy + 30, 5, { fill: C.blue });
  }
  s += L(240, 132, 300, 132, { stroke: C.amber, w: 3 });
  s += P([[300, 132], [288, 125], [288, 139]], { fill: C.amber, stroke: C.amber });
  s += R(320, 70, 150, 125, { fill: '#fff', stroke: C.grid, rx: 8 });
  s += T(395, 152, '？', { anchor: 'middle', size: 54, fill: C.red, weight: 'bold' });
  return svg(s);
}
const PICTO = [['日', '太阳'], ['月', '弯月'], ['山', '山峰'], ['水', '流水'], ['火', '火焰'], ['木', '树木'], ['人', '侧身的人'], ['口', '张开的嘴'], ['目', '眼睛'], ['田', '田地'], ['雨', '云和雨点']];
for (const [i, [ch, desc]] of PICTO.entries()) {
  const f = pictograph(ch);
  const wrongs = PICTO.filter((x) => x[0] !== ch).map((x) => x[0]).sort().slice(0, 3);
  add(choice(Y, 1, '象形字（看图猜字）', `看图：左边是「${desc}」的象形古文字，它演变成哪个汉字？`, ch, wrongs,
    `古文字形像${desc}，演变成「${ch}」字。`, f, i));
}

/** 田字格：笔画数与结构 */
function tianzi(ch, structure) {
  let s = T(20, 28, '田字格里的汉字', { size: 15, fill: C.line });
  const x = 195, y = 60, sz = 130;
  s += R(x, y, sz, sz, { fill: '#fff', stroke: C.red, sw: 2 });
  s += L(x + sz / 2, y, x + sz / 2, y + sz, { stroke: C.red, w: 1, dash: '5 4' });
  s += L(x, y + sz / 2, x + sz, y + sz / 2, { stroke: C.red, w: 1, dash: '5 4' });
  s += T(x + sz / 2, y + 95, ch, { anchor: 'middle', size: 76, weight: 'bold' });
  s += T(365, 118, structure, { size: 16, fill: C.blue, weight: 'bold' });
  s += T(365, 152, '结构', { size: 13, fill: C.line });
  return svg(s);
}
const HANZI = [
  ['明', '左右结构', 8, 2], ['林', '左右结构', 8, 2], ['好', '左右结构', 6, 2],
  ['花', '上下结构', 7, 2], ['春', '上下结构', 9, 2], ['星', '上下结构', 9, 2],
  ['国', '全包围结构', 8, 3], ['回', '全包围结构', 6, 3], ['人', '独体字', 2, 1], ['木', '独体字', 4, 1]
];
for (const [i, [ch, st, strokes, kind]] of HANZI.entries()) {
  const f = tianzi(ch, st);
  if (i % 2 === 0) {
    add(choice(Y, 2, '汉字结构（看田字格）', '看图：田字格中「' + ch + '」字属于哪种结构？', st,
      ['左右结构', '上下结构', '全包围结构', '独体字'].filter((x) => x !== st).slice(0, 3),
      `「${ch}」是${st}。`, f, i));
  } else {
    add(fill(Y, 1, '汉字笔画（看田字格）', `看图：田字格中「${ch}」字一共有______画。`, strokes,
      `「${ch}」共 ${strokes} 画。`, f));
  }
}

/** 看图猜成语（图形 + 关键词提示，避免歧义） */
function idiomFig(a, b, hint) {
  let s = T(20, 28, '看图猜成语', { size: 15, fill: C.line });
  s += R(40, 52, 440, 150, { fill: '#fff', stroke: C.grid, rx: 10 });
  s += Ci(155, 127, 42, { fill: C.paleA, stroke: C.amber, sw: 2 });
  s += Ci(365, 127, 42, { fill: C.pale, stroke: C.blue, sw: 2 });
  s += T(155, 137, a, { anchor: 'middle', size: 30, weight: 'bold', fill: C.amber });
  s += T(365, 137, b, { anchor: 'middle', size: 30, weight: 'bold', fill: C.blue });
  s += L(215, 127, 300, 127, { stroke: C.red, w: 3 });
  s += P([[305, 127], [293, 120], [293, 134]], { fill: C.red, stroke: C.red });
  s += T(260, 232, '提示：' + hint, { anchor: 'middle', size: 14, fill: C.line });
  return svg(s);
}
const IDIOMS = [
  ['蛇', '足', '给蛇添上脚', '画蛇添足', ['守株待兔', '亡羊补牢', '井底之蛙']],
  ['树桩', '兔', '兔子撞上树桩', '守株待兔', ['画蛇添足', '刻舟求剑', '掩耳盗铃']],
  ['井', '蛙', '青蛙坐在井底看天', '井底之蛙', ['狐假虎威', '杯弓蛇影', '叶公好龙']],
  ['羊', '牢', '羊跑了再修补羊圈', '亡羊补牢', ['画蛇添足', '守株待兔', '自相矛盾']],
  ['耳', '铃', '捂住耳朵去偷铃', '掩耳盗铃', ['刻舟求剑', '叶公好龙', '井底之蛙']],
  ['杯', '蛇', '把杯中弓影看成蛇', '杯弓蛇影', ['守株待兔', '画蛇添足', '亡羊补牢']],
  ['矛', '盾', '同时夸自己的矛和盾', '自相矛盾', ['掩耳盗铃', '杯弓蛇影', '狐假虎威']],
  ['舟', '剑', '在船边刻记号找落水剑', '刻舟求剑', ['亡羊补牢', '守株待兔', '画蛇添足']],
  ['狐', '虎', '狐狸借老虎的威风', '狐假虎威', ['井底之蛙', '叶公好龙', '杯弓蛇影']],
  ['叶', '龙', '喜欢龙却怕真龙', '叶公好龙', ['自相矛盾', '掩耳盗铃', '刻舟求剑']]
];
for (const [i, [a, b, hint, ans, wrongs]] of IDIOMS.entries()) {
  const f = idiomFig(a, b, hint);
  add(choice(Y, 5, '成语（看图猜成语）', `看图：根据图中两个事物和提示「${hint}」，猜一个成语。`, ans, wrongs,
    `图中「${a}」与「${b}」对应「${hint}」，成语是「${ans}」。`, f, i));
}

/** 古诗配图：意境选择 */
function poemFig(which) {
  let s = T(20, 28, '古诗配图（选诗句）', { size: 15, fill: C.line });
  if (which === 'moon') {
    s += Ci(370, 88, 34, { fill: '#fef08a', stroke: C.amber, sw: 2 });
    s += R(60, 140, 400, 22, { fill: C.paleA, stroke: C.amber });
    s += L(120, 140, 120, 90, { stroke: C.line, w: 3 }) + L(120, 90, 170, 90, { stroke: C.line, w: 3 });
    s += Ci(150, 172, 12, { fill: C.ink });
  } else if (which === 'goose') {
    s += L(40, 190, 480, 190, { stroke: C.blue, w: 3 });
    s += El(255, 145, 52, 30, { fill: '#fff', stroke: C.line, sw: 2 });
    s += Path(`M ${295} ${135} Q ${330} ${100} ${315} ${78} Q ${305} ${92} ${288} ${118}`, { stroke: C.line, sw: 3 });
    s += P([[300, 138], [335, 148], [300, 156]], { fill: C.amber });
    s += P([[235, 175], [205, 195], [245, 195]], { fill: C.paleR, stroke: C.red });
  } else if (which === 'tower') {
    s += P([[220, 210], [240, 90], [280, 90], [300, 210]], { fill: C.paleA, stroke: C.amber, sw: 2 });
    s += L(210, 150, 310, 150, { stroke: C.amber, w: 2 });
    s += L(190, 115, 330, 115, { stroke: C.amber, w: 2 });
    s += Ci(390, 70, 24, { fill: '#fde047', stroke: C.amber, sw: 2 });
  } else if (which === 'waterfall') {
    s += Path(`M 90 70 L 210 70 L 210 200 L 120 200 Z`, { fill: C.paleG, stroke: C.green, sw: 2 });
    for (const dx of [140, 160, 180]) s += L(dx, 75, dx, 205, { stroke: C.blue, w: 3 });
    s += T(300, 130, '飞流直下', { size: 20, fill: C.blue, weight: 'bold' });
  } else {
    s += Path(`M 40 195 L 480 195`, { stroke: C.blue, w: 3 });
    s += Ci(120, 70, 20, { fill: '#fff', stroke: C.line, sw: 2 });
    s += Path(`M 250 180 Q 300 165 350 180 L 330 195 L 270 195 Z`, { fill: C.pale, stroke: C.line, sw: 2 });
    for (const [x, y] of [[90, 80], [170, 60], [310, 55], [410, 75]]) s += T(x, y, '✳', { size: 20, fill: C.blue });
  }
  return svg(s);
}
const POEMS = [
  ['moon', '举头望明月，低头思故乡', ['白毛浮绿水，红掌拨清波', '欲穷千里目，更上一层楼', '孤舟蓑笠翁，独钓寒江雪'], '《静夜思》'],
  ['goose', '白毛浮绿水，红掌拨清波', ['举头望明月，低头思故乡', '飞流直下三千尺', '春眠不觉晓'], '《咏鹅》'],
  ['tower', '欲穷千里目，更上一层楼', ['举头望明月，低头思故乡', '白毛浮绿水，红掌拨清波', '独钓寒江雪'], '《登鹳雀楼》'],
  ['waterfall', '飞流直下三千尺', ['春眠不觉晓，处处闻啼鸟', '欲穷千里目，更上一层楼', '白毛浮绿水'], '《望庐山瀑布》'],
  ['snow', '孤舟蓑笠翁，独钓寒江雪', ['白毛浮绿水，红掌拨清波', '举头望明月，低头思故乡', '欲穷千里目'], '《江雪》']
];
for (const [i, [key, ans, wrongs, title]] of POEMS.entries()) {
  const f = poemFig(key);
  add(choice(Y, 4, '古诗（看图选诗句）', `看图：这幅图对应的诗句是（　）。`, ans, wrongs,
    `画面意境与${title}中的「${ans}」相符。`, f, i));
}

/** 方位与看图选词（低年级） */
function sceneFig(items) {
  let s = T(20, 28, '看图找位置', { size: 15, fill: C.line });
  s += L(40, 195, 480, 195, { stroke: C.green, w: 3 });
  s += R(60, 65, 130, 130, { fill: C.paleA, stroke: C.amber, rx: 6 });
  s += T(125, 140, items[0], { anchor: 'middle', size: 34 });
  s += Ci(260, 140, 46, { fill: C.paleG, stroke: C.green, sw: 2 });
  s += T(260, 152, items[1], { anchor: 'middle', size: 34 });
  s += R(330, 80, 120, 115, { fill: C.pale, stroke: C.blue, rx: 6 });
  s += T(390, 148, items[2], { anchor: 'middle', size: 34 });
  return svg(s);
}
for (const [i, [items, target, rel]] of [
  [['房', '树', '花'], '房', '树的左边'], [['房', '树', '花'], '花', '树的右边'], [['日', '山', '月'], '日', '山的左边']
].entries()) {
  const f = sceneFig(items);
  add(choice(Y, 1, '看图找位置（左右）', `看图：「${target}」在「${items[1]}」的（　）。`, rel,
    ['左边', '右边', '上面', '下面'].filter((x) => x !== rel.replace('的', '')).slice(0, 3),
    `图中「${target}」位于「${items[1]}」的${rel}。`, f, i));
}

/** 课程表 / 阅读统计图表信息提取（高年级） */
function chartFig(title, labels, vals, unit) {
  let s = T(20, 28, title, { size: 15, fill: C.line });
  const x0 = 75, y0 = 215, step = 34, max = Math.max(...vals);
  s += L(x0, y0, 470, y0, { stroke: C.ink, w: 2 });
  s += L(x0, y0, x0, 58, { stroke: C.ink, w: 2 });
  const w = Math.min(62, 360 / labels.length - 20);
  labels.forEach((lab, i) => {
    const x = x0 + 25 + i * (360 / labels.length);
    const h = (vals[i] / max) * 125;
    s += R(x, y0 - h, w, h, { fill: i === vals.indexOf(max) ? C.paleA : C.pale, stroke: C.blue, rx: 3 });
    s += T(x + w / 2, y0 - h - 6, String(vals[i]), { anchor: 'middle', size: 14, fill: C.red, weight: 'bold' });
    s += T(x + w / 2, y0 + 20, lab, { anchor: 'middle', size: 14 });
  });
  s += T(22, 52, unit, { size: 12, fill: C.line });
  return svg(s);
}
const CHARTS = [
  ['班级图书借阅统计（本）', ['童话', '科普', '散文', '漫画'], [18, 26, 12, 22], '本'],
  ['一周读书页数统计（页）', ['周一', '周二', '周三', '周四'], [20, 35, 28, 42], '页']
];
for (const [i, [title, labels, vals, unit]] of CHARTS.entries()) {
  const f = chartFig(title, labels, vals, unit);
  const max = Math.max(...vals), min = Math.min(...vals);
  const maxLabel = labels[vals.indexOf(max)];
  add(choice(Y, 6, '图表信息（读统计图）', `看图：${title}中，借阅量（或页数）最多的是（　）。`, maxLabel + (i === 0 ? '类' : ''),
    labels.filter((x) => x !== maxLabel).slice(0, 3), `图中「${maxLabel}」的直条最高，为 ${max} ${unit}。`, f, i));
  add(fill(Y, 6, '图表信息（读统计图）', `看图：${title}中，最高的直条比最低的直条多______${unit}。`, max - min,
    `最高 ${max} ${unit}，最低 ${min} ${unit}，相差 ${max - min} ${unit}。`, f));
}

// ================================================================ 道法
const D = '道法';

/** 交通信号灯 */
function trafficLight(lit) {
  let s = T(20, 28, '交通信号灯', { size: 15, fill: C.line });
  s += R(215, 50, 90, 175, { fill: '#1f2937', stroke: C.ink, rx: 14 });
  const colors = [['red', '#ef4444', '停'], ['yellow', '#facc15', '等一等'], ['green', '#22c55e', '行']];
  colors.forEach(([k, hex, lab], i) => {
    const cy = 88 + i * 50;
    s += Ci(260, cy, 18, { fill: k === lit ? hex : '#374151', stroke: C.ink, sw: 2 });
    s += T(330, cy + 6, lab, { size: 15, fill: k === lit ? C.red : C.line, weight: k === lit ? 'bold' : '' });
  });
  s += L(260, 225, 260, 248, { stroke: C.ink, w: 4 });
  return svg(s);
}
const LIGHTS = [['red', '红灯亮，应停下等待', '红灯停，绿灯行，黄灯等一等。'], ['green', '绿灯亮，可以通行', '绿灯表示可以通行，仍要注意观察来往车辆。'], ['yellow', '黄灯亮，应等一等', '黄灯是过渡信号，已过停止线的应尽快通过，未过的应停下等待。']];
for (const [i, [lit, ans, exp]] of LIGHTS.entries()) {
  const f = trafficLight(lit);
  add(choice(D, 1, '交通规则（信号灯）', '看图：此时应该怎么做？', ans,
    LIGHTS.filter((x) => x[0] !== lit).map((x) => x[1]).concat([' acceleration 快速冲过']).slice(0, 3),
    exp, f, i));
}

/** 交通/安全标志（圆形/三角警示） */
function signFig(kind) {
  let s = T(20, 28, '生活中的标志', { size: 15, fill: C.line });
  const cx = 260, cy = 135;
  if (kind === 'zebra') {
    s += R(95, 65, 330, 145, { fill: '#334155', stroke: C.ink, rx: 8 });
    for (let x = 115; x < 410; x += 40) s += R(x, 85, 22, 105, { fill: '#fff', stroke: 'none' });
    s += T(260, 238, '斑马线', { anchor: 'middle', size: 14, fill: C.line });
  } else if (kind === 'no-swim') {
    s += Ci(cx, cy, 72, { fill: '#fff', stroke: C.red, sw: 8 });
    s += Path(`M ${cx - 80} ${cy + 80} L ${cx + 80} ${cy - 80}`, { stroke: C.red, sw: 8 });
    s += Ci(cx, cy + 15, 8, { fill: C.blue }) + Path(`M ${cx - 38} ${cy + 15} Q ${cx} ${cy + 40} ${cx + 38} ${cy + 15}`, { stroke: C.blue, sw: 3 });
    s += T(cx, 238, '禁止游泳', { anchor: 'middle', size: 14, fill: C.line });
  } else if (kind === 'exit') {
    s += R(135, 70, 250, 130, { fill: C.paleG, stroke: C.green, sw: 3, rx: 6 });
    s += P([[215, 95], [285, 135], [215, 175]], { fill: C.green, stroke: C.green });
    s += R(180, 128, 50, 14, { fill: C.green, stroke: 'none' });
    s += T(cx, 238, '安全出口', { anchor: 'middle', size: 14, fill: C.line });
  } else if (kind === 'wet-floor') {
    s += P([[cx, 58], [cx + 78, 198], [cx - 78, 198]], { fill: C.paleA, stroke: C.amber, sw: 4 });
    s += T(cx, 158, '!', { anchor: 'middle', size: 54, fill: C.amber, weight: 'bold' });
    s += T(cx, 238, '小心地滑', { anchor: 'middle', size: 14, fill: C.line });
  } else if (kind === 'electric') {
    s += P([[cx, 58], [cx + 78, 198], [cx - 78, 198]], { fill: C.paleA, stroke: C.amber, sw: 4 });
    s += P([[cx + 8, 95], [cx - 20, 145], [cx + 2, 145], [cx - 10, 185], [cx + 26, 130], [cx + 2, 130]], { fill: C.ink });
    s += T(cx, 238, '当心触电', { anchor: 'middle', size: 14, fill: C.line });
  } else {
    s += R(cx - 42, 85, 84, 110, { fill: C.red, stroke: C.red, rx: 6 });
    s += R(cx - 30, 75, 60, 16, { fill: C.ink });
    s += Path(`M ${cx} 175 Q ${cx - 25} 140 ${cx} 110 Q ${cx + 25} 140 ${cx} 175 Z`, { fill: C.paleA });
    s += T(cx, 238, '灭火器', { anchor: 'middle', size: 14, fill: C.line });
  }
  return svg(s);
}
const SIGNS = [
  ['zebra', '人行横道（斑马线）', '过马路要走人行横道'],
  ['no-swim', '禁止游泳', '野外水域危险，不能私自下水游泳'],
  ['exit', '安全出口', '遇到紧急情况可从安全出口有序撤离'],
  ['wet-floor', '小心地滑', '地面湿滑要放慢脚步，防止摔倒'],
  ['electric', '当心触电', '不要用手触碰电源插座和带电设备'],
  ['extinguisher', '灭火器', '灭火器用于扑灭初期火灾，不能随便玩弄']
];
for (const [i, [kind, ans, exp]] of SIGNS.entries()) {
  const f = signFig(kind);
  const wrongs = SIGNS.filter((x) => x[0] !== kind).map((x) => x[1]).slice(0, 3);
  add(choice(D, 2, '安全标志（辨认）', '看图：这个标志表示（　）。', ans, wrongs, exp + '。', f, i));
}

/** 垃圾分类：四色桶 + 物品 */
function garbageFig(item, correctBin) {
  let s = T(20, 28, '垃圾分类示意图', { size: 15, fill: C.line });
  const bins = [['可回收物', '#2563eb'], ['厨余垃圾', '#16a34a'], ['有害垃圾', '#dc2626'], ['其他垃圾', '#64748b']];
  bins.forEach(([name, hex], i) => {
    const x = 35 + i * 118;
    s += R(x, 120, 96, 92, { fill: hex, stroke: C.ink, rx: 6, sw: i === correctBin ? 3 : 1.5 });
    s += R(x - 4, 108, 104, 14, { fill: hex, stroke: C.ink, rx: 3 });
    s += T(x + 48, 172, name, { anchor: 'middle', size: 13, fill: '#fff', weight: 'bold' });
  });
  s += Ci(260, 58, 28, { fill: C.paleA, stroke: C.amber, sw: 2 });
  s += T(260, 66, item, { anchor: 'middle', size: 17, weight: 'bold' });
  s += L(260, 88, 260, 102, { stroke: C.red, w: 2 });
  s += P([[260, 106], [254, 97], [266, 97]], { fill: C.red, stroke: C.red });
  return svg(s);
}
const GARBAGE = [
  ['废电池', 2, '有害垃圾', '废电池含有有害物质，属于有害垃圾'],
  ['果皮', 1, '厨余垃圾', '果皮容易腐烂，属于厨余垃圾'],
  ['旧报纸', 0, '可回收物', '旧报纸可以回收再利用，属于可回收物'],
  ['过期药品', 2, '有害垃圾', '过期药品会污染环境，属于有害垃圾'],
  ['用过的纸巾', 3, '其他垃圾', '用过的纸巾不可回收也不易腐烂，属于其他垃圾'],
  ['塑料瓶', 0, '可回收物', '塑料瓶可以回收再利用，属于可回收物']
];
for (const [i, [item, bin, label, exp]] of GARBAGE.entries()) {
  const f = garbageFig(item, bin);
  add(choice(D, 5, '垃圾分类（看图投放）', `看图：「${item}」应该投进哪一类垃圾桶？`, label,
    ['可回收物', '厨余垃圾', '有害垃圾', '其他垃圾'].filter((x) => x !== label),
    `${exp}。`, f, i));
}

/** 情绪表情 */
function faceFig(mood) {
  let s = T(20, 28, '情绪表情图', { size: 15, fill: C.line });
  const cx = 260, cy = 135;
  s += Ci(cx, cy, 72, { fill: C.paleA, stroke: C.amber, sw: 3 });
  s += Ci(cx - 25, cy - 18, 6, { fill: C.ink }) + Ci(cx + 25, cy - 18, 6, { fill: C.ink });
  if (mood === '高兴') s += Path(`M ${cx - 30} ${cy + 18} Q ${cx} ${cy + 55} ${cx + 30} ${cy + 18}`, { stroke: C.ink, sw: 3 });
  else if (mood === '伤心') s += Path(`M ${cx - 30} ${cy + 42} Q ${cx} ${cy + 10} ${cx + 30} ${cy + 42}`, { stroke: C.ink, sw: 3 });
  else if (mood === '生气') {
    s += L(cx - 40, cy - 38, cx - 14, cy - 28, { stroke: C.red, w: 3 }) + L(cx + 40, cy - 38, cx + 14, cy - 28, { stroke: C.red, w: 3 });
    s += Path(`M ${cx - 28} ${cy + 40} Q ${cx} ${cy + 18} ${cx + 28} ${cy + 40}`, { stroke: C.ink, sw: 3 });
  } else {
    s += El(cx, cy + 32, 10, 14, { fill: '#fff', stroke: C.ink, sw: 2.5 });
  }
  return svg(s);
}
for (const [i, [mood, tip]] of [['高兴', '开心时可以与人分享快乐'], ['伤心', '难过时可以向家人或老师倾诉'], ['生气', '生气时先深呼吸，冷静下来再沟通'], ['害怕', '害怕时可以寻求大人帮助']].entries()) {
  const f = faceFig(mood);
  add(choice(D, 3, '情绪管理（看表情）', '看图：这幅表情表达的情绪是（　）。', mood,
    ['高兴', '伤心', '生气', '害怕'].filter((x) => x !== mood),
    `${tip}。`, f, i));
}

/** 家庭关系树 */
function familyFig(highlight) {
  let s = T(20, 28, '家庭关系图', { size: 15, fill: C.line });
  const node = (x, y, label, on) => {
    s += R(x - 45, y - 24, 90, 48, { fill: on ? C.paleA : '#fff', stroke: on ? C.red : C.line, rx: 8, sw: on ? 2.5 : 1.5 });
    s += T(x, y + 7, label, { anchor: 'middle', size: 17, weight: on ? 'bold' : '' });
  };
  node(140, 68, '爷爷', highlight === '爷爷');
  node(380, 68, '奶奶', highlight === '奶奶');
  node(140, 152, '爸爸', highlight === '爸爸');
  node(380, 152, '妈妈', highlight === '妈妈');
  node(260, 226, '我', highlight === '我');
  s += L(140, 92, 140, 128) + L(380, 92, 380, 128) + L(140, 92, 380, 92, { dash: '4 4' });
  s += L(140, 176, 260, 202) + L(380, 176, 260, 202);
  return svg(s);
}
for (const [i, who] of ['爸爸', '妈妈', '爷爷', '奶奶'].entries()) {
  const f = familyFig(who);
  add(choice(D, 2, '家庭关系（看关系图）', '看图：红色框标注的是我的哪位家人？', who,
    ['爸爸', '妈妈', '爷爷', '奶奶'].filter((x) => x !== who),
    `红色框中是我的${who}。`, f, i));
}

/** 校园平面示意图 */
function campusFig(highlight) {
  let s = T(20, 28, '校园平面示意图', { size: 15, fill: C.line });
  s += R(40, 50, 440, 180, { fill: '#f0fdf4', stroke: C.green, rx: 8 });
  const rooms = [['教室', 70, 70, 130, 60], ['图书馆', 215, 70, 130, 60], ['食堂', 360, 70, 100, 60], ['操场', 70, 145, 220, 70], ['卫生间', 310, 145, 150, 70]];
  for (const [name, x, y, w, h] of rooms) {
    const on = name === highlight;
    s += R(x, y, w, h, { fill: on ? C.paleA : '#fff', stroke: on ? C.red : C.line, sw: on ? 3 : 1.5, rx: 5 });
    s += T(x + w / 2, y + h / 2 + 6, name, { anchor: 'middle', size: 16, weight: on ? 'bold' : '' });
  }
  s += T(260, 248, '↑ 北', { anchor: 'middle', size: 13, fill: C.line });
  return svg(s);
}
for (const [i, place] of ['图书馆', '操场', '食堂', '卫生间'].entries()) {
  const f = campusFig(place);
  add(choice(D, 4, '校园示意图（找场所）', '看图：红色框标注的校园场所是（　）。', place,
    ['教室', '图书馆', '操场', '食堂', '卫生间'].filter((x) => x !== place).slice(0, 3),
    `红色框中是${place}。`, f, i));
}
add(choice(D, 4, '校园示意图（辨认方向）', '看图：校园平面图中，操场在图书馆的哪个方向？', '南面', ['北面', '东面', '西面'],
  '平面图按「上北下南」绘制，操场在图书馆的正下方，即南面。', campusFig('操场'), 2));

/** 作息时间表 */
function scheduleFig(good) {
  const rows = good
    ? [['06:50', '起床、洗漱'], ['07:30', '吃早餐'], ['08:00', '上学'], ['20:30', '阅读、睡觉']]
    : [['09:00', '赖床不起'], ['13:00', '边吃饭边玩手机'], ['22:30', '熬夜打游戏'], ['01:00', '还在看屏幕']];
  let s = T(20, 28, '一天的作息时间表', { size: 15, fill: C.line });
  s += R(50, 50, 420, 185, { fill: '#fff', stroke: good ? C.green : C.red, sw: 2, rx: 8 });
  rows.forEach(([t, act], i) => {
    const y = 85 + i * 42;
    s += T(85, y, t, { size: 16, weight: 'bold', fill: good ? C.green : C.red });
    s += T(180, y, act, { size: 16 });
    if (i < 3) s += L(70, y + 12, 450, y + 12, { stroke: C.grid, w: 1 });
  });
  return svg(s);
}
add(judge(D, 3, '合理安排时间（看作息表）', '看图：这份作息表安排合理，有利于身体健康和学习。', true,
  '按时起床、规律进餐、早睡早起是合理安排时间的表现。', scheduleFig(true)));
add(judge(D, 3, '合理安排时间（看作息表）', '看图：这份作息表安排合理，有利于身体健康和学习。', false,
  '赖床、边吃边玩、熬夜到凌晨会损害健康、影响学习，安排不合理。', scheduleFig(false)));

/** 五星红旗 */
function flagFig() {
  let s = T(20, 28, '中华人民共和国国旗', { size: 15, fill: C.line });
  s += L(90, 55, 90, 225, { stroke: C.amber, w: 6 });
  s += R(90, 60, 330, 150, { fill: C.red, stroke: C.red, rx: 2 });
  s += Ci(150, 105, 14, { fill: '#fde047' });
  for (const [x, y] of [[195, 82], [212, 105], [212, 135], [195, 158]]) s += Ci(x, y, 5, { fill: '#fde047' });
  s += T(255, 240, '五星红旗', { anchor: 'middle', size: 14, fill: C.line });
  return svg(s);
}
add(choice(D, 2, '国旗（看图辨认）', '看图：关于这面国旗，下面说法正确的是（　）。',
  '旗面为红色，左上方有五颗黄色五角星', ['旗面为蓝色，有五颗白星', '只有一颗大星，没有小星', '五颗星排在正中间'],
  '五星红旗旗面红色，左上方一颗大星、四颗小星环绕。', flagFig(), 0));

/** 传统节日图 */
function festivalFig(kind) {
  let s = T(20, 28, '传统节日习俗图', { size: 15, fill: C.line });
  if (kind === '春节') {
    s += R(195, 90, 130, 95, { fill: C.red, stroke: C.amber, rx: 8, sw: 3 });
    s += T(260, 148, '春', { anchor: 'middle', size: 46, fill: '#fde047', weight: 'bold' });
    s += L(260, 65, 260, 90, { stroke: C.amber, w: 3 });
  } else if (kind === '端午') {
    s += P([[210, 185], [260, 80], [310, 185]], { fill: C.paleG, stroke: C.green, sw: 3 });
    s += L(225, 152, 295, 152, { stroke: C.amber, w: 3 });
    s += T(260, 232, '粽子', { anchor: 'middle', size: 14, fill: C.green });
  } else if (kind === '中秋') {
    s += Ci(260, 120, 55, { fill: '#fef08a', stroke: C.amber, sw: 3 });
    s += Ci(260, 120, 38, { fill: 'none', stroke: C.amber, sw: 1.5 });
    s += T(260, 220, '赏月 · 月饼', { anchor: 'middle', size: 14, fill: C.line });
  } else {
    s += Path(`M 160 195 Q 200 100 260 125 Q 310 150 360 80`, { stroke: C.green, sw: 4 });
    for (const [x, y] of [[180, 140], [220, 112], [300, 130], [345, 95]]) s += El(x, y, 12, 5, { fill: C.paleG, stroke: C.green, sw: 1.5 });
    s += T(260, 235, '踏青 · 插柳', { anchor: 'middle', size: 14, fill: C.line });
  }
  return svg(s);
}
const FESTIVALS = [['春节', '贴春联、拜年'], ['端午', '吃粽子、赛龙舟'], ['中秋', '赏月、吃月饼'], ['清明', '扫墓、踏青']];
for (const [i, [name, custom]] of FESTIVALS.entries()) {
  const f = festivalFig(name);
  add(choice(D, 5, '传统节日（看图辨认）', '看图：这幅图对应的传统节日是（　）。', name,
    FESTIVALS.filter((x) => x[0] !== name).map((x) => x[0]),
    `图中习俗（${custom}）对应${name}。`, f, i));
}

/** 地图方向标 */
function compassFig() {
  let s = T(20, 28, '地图上的方向', { size: 15, fill: C.line });
  s += L(260, 55, 260, 215, { stroke: C.line, w: 2 }) + L(175, 135, 345, 135, { stroke: C.line, w: 2 });
  s += P([[260, 48], [250, 72], [270, 72]], { fill: C.red, stroke: C.red });
  s += T(260, 38, '北', { anchor: 'middle', size: 18, weight: 'bold', fill: C.red });
  s += T(260, 240, '南', { anchor: 'middle', size: 16 });
  s += T(365, 141, '东', { size: 16 });
  s += T(145, 141, '西', { size: 16 });
  s += T(260, 125, '学校', { anchor: 'middle', size: 14, fill: C.blue });
  s += Ci(310, 100, 8, { fill: C.amber });
  s += T(325, 105, '家', { size: 14, fill: C.amber });
  return svg(s);
}
add(choice(D, 6, '地图方向（看图辨认）', '看图：按地图方向标，家在学校的哪个方向？', '东北方向', ['西北方向', '东南方向', '西南方向'],
  '上北下南、左西右东，家在学校的右上方，即东北方向。', compassFig(), 0));

// ---------------------------------------------------------------- 自检 + 输出
function validate(rows) {
  const errs = [];
  const seen = new Map();
  const norm = (s) => String(s).replace(/\s+/g, '');
  rows.forEach((r, i) => {
    const at = `#${i} (${r.subject} ${r.grade}年级 ${r.lesson})`;
    if (!r.figure || !r.figure.startsWith('<svg') || !r.figure.endsWith('</svg>')) errs.push(at + ' figure 不是完整 SVG');
    if (r.figure.length > 6000) errs.push(at + ' figure 过大');
    if (!/图|看|标志|符号|田字格|象形|信号灯|表情|表格|课程表|价签|钟面/.test(r.prompt)) errs.push(at + ' 题干未提示看图');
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
    const k = `${r.subject}\u0001${r.grade}\u0001${norm(r.prompt)}`;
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
const bySubject = {}, byGrade = {}, byType = {};
for (const r of BANK) {
  bySubject[r.subject] = (bySubject[r.subject] || 0) + 1;
  byGrade[r.grade] = (byGrade[r.grade] || 0) + 1;
  byType[r.type] = (byType[r.type] || 0) + 1;
}
console.log('OK 共 ' + BANK.length + ' 题，写入 ' + OUT);
console.log('按科目:', JSON.stringify(bySubject));
console.log('按年级:', JSON.stringify(byGrade));
console.log('按题型:', JSON.stringify(byType));
console.log('文件大小:', (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
