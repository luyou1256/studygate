'use strict';

/**
 * 小学数学经典专项（和差、和倍、差倍、鸡兔同笼、运算定律简便计算等 33 个专题）单独出题，
 * 结果写 src/math-special.json（term=null 通用，启动时并入常规题库随机出题）。
 * 用法：node scripts/gen-math-special.js [all|p07] [--regen]
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const OUTLINE = path.join(__dirname, 'math-special-outline.json');
const GEN_DIR = path.join(ROOT, '_gen', 'math-special');
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--')) || 'all';
const regen = args.includes('--regen');
const concurrencyArg = args.indexOf('--concurrency');
const CONC = concurrencyArg >= 0 ? Number(args[concurrencyArg + 1]) : 6;

function apiCfg() {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'gate.db'), { readOnly: true });
  const get = (k, d) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k); return r && r.value ? r.value : d; };
  const c = { apiKey: get('ai_api_key', ''), baseUrl: get('ai_base_url', 'https://api.deepseek.com').replace(/\/+$/, ''), model: get('ai_model', 'deepseek-chat') };
  db.close();
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callModel(cfg, messages, maxTokens = 5000) {
  const res = await fetch(cfg.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({ model: cfg.model, messages, temperature: 0.5, max_tokens: maxTokens, response_format: { type: 'json_object' } }),
    signal: AbortSignal.timeout(120000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
  const data = JSON.parse(text);
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('empty content');
  return JSON.parse(content);
}

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/[，。、；：！？“”‘’（）()【】,.!?;:'"]/g, '');
const normOpt = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/^[A-Da-d][.、．:：]/, '');

function mixOf(grade) {
  return grade <= 2 ? { choice: 4, judge: 2, fill: 7, short: 2 } : { choice: 4, judge: 2, fill: 5, short: 4 };
}

function buildMessages(t, lastErr) {
  const mix = mixOf(t.grade);
  const points = t.points.map((p, i) => `${i + 1}. ${p}`).join('\n');
  const sys = `你是小学数学老师，擅长按知识点出针对性练习（和差问题、鸡兔同笼、运算定律等）。只输出严格 JSON，不要解释或 markdown。计算数字必须准确。`;
  const user = `专题：${t.topic}（小学${t.grade}年级）\n核心考点与方法：\n${points}\n\n` +
    `请围绕这个专题出 15 道有针对性的练习题（由易到难），输出 JSON：{"questions":[...]}，要求：\n` +
    `1) ${mix.choice} 道选择题：type="choice"，options 恰好 4 个且互不相同，干扰项针对常见错误做法；answer 为正确选项下标(0-3)。\n` +
    `2) ${mix.judge} 道判断题：type="judge"，options 固定 ["对","错"]，answer 0(对)或1(错)，至少一对一错。\n` +
    `3) ${mix.fill} 道填空题：type="fill"，options 写 null，题干用 "______" 表示空，答案必须唯一且简短（数字/单位，1~10字），多种写法用 | 分隔。计算题要能直接算出结果。\n` +
    `4) ${mix.short} 道解答题：type="short"，options 写 null，题干是有情境的数学问题，answer 为参考答案（写清算式与结果，20~80字）。\n` +
    `每题都要有 explanation（1句话，说明思路或依据，40字以内）。题干不要出现“以上都对”类选项，15道题不要重复同一道题的数字。` +
    (t.grade <= 2 ? `\n低年级要求：数字在100以内，题干短、生字少，可加拼音。` : '') +
    (lastErr ? `\n\n注意：上次输出有问题（${lastErr}），请修正后重新输出完整 15 题。` : '');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

function validate(list, mix) {
  const errs = [];
  if (!Array.isArray(list)) return { errs: ['不是数组'] };
  const want = { ...mix };
  const have = { choice: 0, judge: 0, fill: 0, short: 0 };
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') { errs.push('元素不是对象'); continue; }
    const type = String(raw.type || '');
    if (!want[type]) { errs.push('未知题型 ' + type); continue; }
    const prompt = String(raw.prompt || raw.question || raw.stem || raw.title || '').trim();
    if (!prompt) { errs.push('空题干'); continue; }
    const explanation = String(raw.explanation || '').trim();
    if (type === 'choice') {
      const opts = Array.isArray(raw.options) ? raw.options.map((x) => String(x == null ? '' : x).trim()) : [];
      const ans = Number(raw.answer);
      if (opts.length !== 4 || opts.some((o) => !o)) { errs.push('选择题选项数不为4: ' + prompt.slice(0, 20)); continue; }
      if (new Set(opts.map(normOpt)).size !== 4) { errs.push('选择题选项重复: ' + prompt.slice(0, 20)); continue; }
      if (!Number.isInteger(ans) || ans < 0 || ans > 3) { errs.push('选择题答案下标异常: ' + prompt.slice(0, 20)); continue; }
      if (opts.some((o) => /以上都对|以上都不对|都对|都不对/.test(o))) { errs.push('出现以上都对类选项'); continue; }
      out.push({ type, prompt, options: opts, answer: String(ans), explanation });
      have.choice++;
    } else if (type === 'judge') {
      let ans = raw.answer;
      if (ans === true || ans === '对' || ans === '0' || ans === 0) ans = 0;
      else if (ans === false || ans === '错' || ans === '1' || ans === 1) ans = 1;
      else { errs.push('判断题答案异常'); continue; }
      out.push({ type, prompt, options: ['对', '错'], answer: String(ans), explanation });
      have.judge++;
    } else if (type === 'fill') {
      if (!/_{3,}|＿{2,}|（\s*）|\(\)/.test(prompt)) { errs.push('填空题没有空位: ' + prompt.slice(0, 20)); continue; }
      const ans = String(raw.answer == null ? '' : raw.answer).trim();
      if (!ans || ans.length > 20) { errs.push('填空题答案异常: ' + prompt.slice(0, 20)); continue; }
      out.push({ type, prompt, options: null, answer: ans, explanation });
      have.fill++;
    } else {
      const ans = String(raw.answer == null ? '' : raw.answer).trim();
      if (!ans) { errs.push('解答题无答案'); continue; }
      out.push({ type, prompt, options: null, answer: ans, explanation });
      have.short++;
    }
  }
  for (const k of Object.keys(want)) if (have[k] !== want[k]) errs.push(`${k} 数量应为 ${want[k]}，实际 ${have[k]}`);
  const seen = new Set();
  for (const q of out) { const k = norm(q.prompt); if (seen.has(k)) errs.push('题干重复: ' + q.prompt.slice(0, 20)); seen.add(k); }
  return { errs, rows: out };
}

async function genOne(cfg, t) {
  fs.mkdirSync(GEN_DIR, { recursive: true });
  const cache = path.join(GEN_DIR, t.key + '.json');
  if (!regen && fs.existsSync(cache)) {
    try { const c = JSON.parse(fs.readFileSync(cache, 'utf8')); if (c && c.rows && c.rows.length === 15) return c.rows; } catch { /* regen */ }
  }
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const data = await callModel(cfg, buildMessages(t, lastErr));
      const v = validate(data.questions, mixOf(t.grade));
      if (v.errs.length) { lastErr = v.errs.slice(0, 3).join('；'); await sleep(700); continue; }
      fs.writeFileSync(cache, JSON.stringify({ rows: v.rows }, null, 2));
      return v.rows;
    } catch (e) { lastErr = '请求失败 ' + String((e && e.message) || e).slice(0, 100); await sleep(1500 * attempt); }
  }
  throw new Error(`${t.key} ${t.topic} 生成失败：${lastErr}`);
}

(async () => {
  const cfg = apiCfg();
  if (!cfg.apiKey) { console.error('没找到 DeepSeek Key'); process.exit(1); }
  const topics = JSON.parse(fs.readFileSync(OUTLINE, 'utf8'));
  const list = target === 'all' ? topics : topics.filter((t) => t.key === target);
  let idx = 0; const failed = [];
  async function worker() {
    while (idx < list.length) {
      const t = list[idx++];
      try { await genOne(cfg, t); console.log(`✓ ${t.key} ${t.grade}年级 ${t.topic}`); }
      catch (e) { failed.push(t.key); console.error('✗', e.message); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONC, list.length) }, () => worker()));
  if (target !== 'all' || failed.length) {
    if (target !== 'all') { if (failed.length) process.exit(1); return; }
  }
  // 合并输出
  const out = [];
  for (const t of topics) {
    const cache = path.join(GEN_DIR, t.key + '.json');
    if (!fs.existsSync(cache)) throw new Error('缺缓存 ' + t.key);
    const rows = JSON.parse(fs.readFileSync(cache, 'utf8')).rows;
    for (const r of rows) out.push({ grade: t.grade, subject: '数学', type: r.type, prompt: r.prompt, options: r.options, answer: r.answer, explanation: r.explanation, unit: '数学专项', lesson: t.topic, term: null });
  }
  fs.writeFileSync(path.join(ROOT, 'src', 'math-special.json'), JSON.stringify(out, null, 1));
  console.log(`完成 ${out.length} 题 → src/math-special.json`);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
