'use strict';
/**
 * 清洗 _math_raw.json（extract-mulan-math.py 的输出）→ src/math-mulan.json
 *   node scripts/clean-mulan-math.js [输入.json] [输出.json]
 *
 * 做的事：
 *  - 丢弃没有解析的残片（题干取成了答案区的解答过程）
 *  - 题干尾部粘上的讲次标题（如「05 加乘原理」）去掉
 *  - 解析里混进下一题的「（N）答案：…」截掉
 *  - 纯算式题用复算校验答案；算式题题干含 = 的一律不要
 *  - 修正讲次标题笔误，按 (grade, prompt) 去重
 */
const fs = require('node:fs');
const path = require('node:path');

const IN = process.argv[2] || path.join(__dirname, '..', '_math_raw.json');
const OUT = process.argv[3] || path.join(__dirname, '..', 'src', 'math-mulan.json');

const TITLE_FIX = { '求组合图像面积': '求组合图形面积', '整 除': '整除', '整  除': '整除' };

function fixTitle(t) {
  let s = String(t || '').replace(/\s+/g, '');
  for (const [k, v] of Object.entries(TITLE_FIX)) if (s === k.replace(/\s+/g, '')) s = v;
  return s;
}

function evalExpr(s) {
  let e = String(s)
    .replace(/[×xX✕]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[＋]/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\s+/g, '');
  if (!/^[0-9.+\-*/()]+$/.test(e)) return null;
  try {
    const v = Function('"use strict";return (' + e + ')')();
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    return Math.round(v * 1e6) / 1e6;
  } catch {
    return null;
  }
}

const raw = JSON.parse(fs.readFileSync(IN, 'utf8'));
const seen = new Set();
const out = [];
const stat = { dropNoExplain: 0, dropFragment: 0, stripTail: 0, cutExplain: 0, fixCalc: 0, dup: 0 };

const FRAG_START = /^(=|为\s|所以|因为|根据|则|即|那么|因此|解\s|答\s|故|总|若|误，|如|就|再|又|而|这|其|从|把|将|在|用|由|先|接|同|若)/;

for (const q of raw) {
  const prompt0 = String(q.prompt || '').trim();
  const explain0 = String(q.explain || '').trim();
  let answer = String(q.answer || '').trim();
  if (!prompt0 || !answer) continue;

  // 1) 没解析的，基本都是从答案区误抓的残片
  if (!explain0) { stat.dropNoExplain += 1; continue; }

  // 2) 题干尾部的讲次标题
  let prompt = prompt0;
  const tail = prompt.match(/\s*\d{2}\s*[\u4e00-\u9fa5（）()、]{2,12}$/);
  if (tail && !/[？?。]$/.test(prompt0)) {
    const t = tail[0].replace(/^\s*\d{2}\s*/, '').trim();
    if (!/[的了和与及或把被]/.test(t) && t.length <= 10) { prompt = prompt.slice(0, prompt.length - tail[0].length).trim(); stat.stripTail += 1; }
  }

  // 3) 答案区残留「答案：」或「解析：」标记
  answer = answer.replace(/^[（(]\s*\d+\s*[）)]\s*/, '').replace(/^答案[：:]\s*/, '').trim();

  // 4) 解析混进下一题
  let explain = explain0;
  const m = explain.match(/[（(]\s*\d+\s*[）)]\s*答案[：:]/);
  if (m && m.index > 8) { explain = explain.slice(0, m.index).trim(); stat.cutExplain += 1; }

  let type = q.type;

  // 5) 残片过滤
  if (type === 'calc' || type === 'fill') {
    if (/^[=＝]/.test(prompt)) { stat.dropFragment += 1; continue; }
  }
  if (FRAG_START.test(prompt) && prompt.length > 20) { stat.dropFragment += 1; continue; }
  if (type === 'short' && /^[^？?]*[=＝][^？?]*$/.test(prompt) && !/[？?]/.test(prompt) && /所以|可得|得到|因此|总数/.test(prompt)) {
    stat.dropFragment += 1; continue;
  }
  if (prompt.length < 5 || /解析[：:]|答案[：:]/.test(prompt)) { stat.dropFragment += 1; continue; }

  // 6) 纯算式题：复算
  if (type === 'calc') {
    if (/[=＝]/.test(prompt)) {
      // 取等号左边第一段来复算，不对就仍以复算为准
      const left = prompt.split(/[=＝]/)[0];
      const v = evalExpr(left);
      if (v == null) { stat.dropFragment += 1; continue; }
      if (Number(answer) !== v) { answer = String(v); stat.fixCalc += 1; }
    } else {
      const v = evalExpr(prompt);
      if (v != null && !/[\u4e00-\u9fa5]/.test(prompt.replace(/[（）]/g, ''))) {
        if (Number(answer) !== v) { answer = String(v); stat.fixCalc += 1; }
      }
    }
  }
  if (type === 'fill' && /^[0-9.+\-*/×÷（）() ]+[=＝]?$/.test(prompt)) {
    const v = evalExpr(prompt.replace(/[=＝]$/, ''));
    if (v != null && /^-?[\d.]+$/.test(answer) && Number(answer) !== v) { answer = String(v); stat.fixCalc += 1; }
  }

  // 7) 去重
  const key = q.grade + '|' + prompt.replace(/\s+/g, '');
  if (seen.has(key)) { stat.dup += 1; continue; }
  seen.add(key);

  out.push({
    grade: Number(q.grade),
    subject: '数学',
    type,
    prompt,
    answer,
    explanation: explain,
    lesson: Number(q.lesson) || 0,
    lessonTitle: fixTitle(q.lessonTitle),
    source: 'mulan'
  });
}

fs.writeFileSync(OUT, JSON.stringify(out));
console.log('raw', raw.length, '→ out', out.length, stat);
const by = {};
for (const x of out) { const k = x.grade + '|' + x.type; by[k] = (by[k] || 0) + 1; }
console.log(by);
