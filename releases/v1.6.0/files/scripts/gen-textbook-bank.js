'use strict';

/**
 * 按教材考点大纲批量生成同步题（调用本机 data 库里的 DeepSeek Key）。
 * 用法：
 *   node scripts/gen-textbook-bank.js kexue-4a            # 生成一册
 *   node scripts/gen-textbook-bank.js all                 # 生成全部
 *   node scripts/gen-textbook-bank.js kexue-4a --regen    # 忽略缓存重跑
 *   node scripts/gen-textbook-bank.js kexue-4a --only 0   # 只跑第 0 课（调试）
 * 生成结果：_gen/textbook/<book>/<lessonIndex>.json（缓存，可断点续跑）
 * 最终合并：src/textbook-<book>.json
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const OUTLINE_DIR = path.join(__dirname, 'textbook-outlines');
const GEN_DIR = path.join(ROOT, '_gen', 'textbook');
const BOOKS = ['kexue-4a', 'kexue-5a', 'daofa-4a', 'daofa-5a'];

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--')) || 'all';
const regen = args.includes('--regen');
const onlyIdx = args.indexOf('--only') >= 0 ? Number(args[args.indexOf('--only') + 1]) : null;
const concurrencyArg = args.indexOf('--concurrency');
const CONCURRENCY = concurrencyArg >= 0 ? Number(args[concurrencyArg + 1]) : 5;

function apiCfg() {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'gate.db'), { readOnly: true });
  const get = (k, d) => {
    const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k);
    return r && r.value ? r.value : d;
  };
  const c = {
    apiKey: get('ai_api_key', ''),
    baseUrl: get('ai_base_url', 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: get('ai_model', 'deepseek-chat')
  };
  db.close();
  return c;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callModel(cfg, messages, maxTokens = 4000) {
  const res = await fetch(cfg.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      temperature: 0.5,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' }
    }),
    signal: AbortSignal.timeout(120000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
  const data = JSON.parse(text);
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('empty content');
  return JSON.parse(content);
}

function buildMessages(book, unit, lesson, lastErr) {
  const points = lesson.points.map((p, i) => `${i + 1}. ${p}`).join('\n');
  const sys =
    `你是小学${book.subject}教研老师，负责按教材考点出同步练习。` +
    `只输出严格的 JSON 对象，不要任何解释或 markdown。事实必须准确，不得超出给定考点范围。`;
  const user = `教材：${book.subject} ${book.book}（2026年秋新教材）\n单元：${unit}\n课题：${lesson.title}\n\n教材考点：\n${points}\n\n` +
    `请围绕本课考点出 12 道题，输出 JSON：{"questions":[ ... ]}，要求：\n` +
    `1) 5 道选择题：type="choice"，options 恰好 4 个选项且互不相同，干扰项要似是而非（符合小学生常见错误认知），不要搞笑、低幼或一眼就错；answer 为正确选项下标（0-3 的整数）。\n` +
    `2) 4 道判断题：type="judge"，options 固定为 ["对","错"]，answer 为 0（对）或 1（错）；其中至少 1 道正确表述、1 道错误表述。\n` +
    `3) 2 道填空题：type="fill"，没有 options（写 null），题干中用 "______" 表示空，答案唯一且简短（1~8 个字或数字），answer 为答案字符串；有多种可接受写法时用 | 分隔（如 "氧气|O₂"）。\n` +
    `4) 1 道简答题：type="short"，没有 options（写 null），提问要具体，answer 为参考答案要点（20~50 字）。\n` +
    `每题都要有 explanation（1 句话，40 字以内，说明依据）。\n` +
    `题干要简洁、贴近小学生生活；不要出现“以上都对/以上都不对”这类选项；12 道题不重复考同一个点。\n` +
    `输出格式示例：{"questions":[{"type":"choice","prompt":"...","options":["...","...","...","..."],"answer":2,"explanation":"..."}]}` +
    (lastErr ? `\n\n注意：上次输出有问题（${lastErr}），请修正后重新输出完整 12 题。` : '');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ];
}

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/[，。、；：！？“”‘’（）()【】,.!?;:'"]/g, '');

function validateAndClean(list, ctx) {
  const errs = [];
  if (!Array.isArray(list)) return { errs: ['不是数组'] };
  const out = [];
  const want = { choice: 5, judge: 4, fill: 2, short: 1 };
  const have = { choice: 0, judge: 0, fill: 0, short: 0 };
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') { errs.push('元素不是对象'); continue; }
    const type = String(raw.type || '');
    if (!want[type]) { errs.push('未知题型 ' + type); continue; }
    const prompt = String(raw.prompt || '').trim();
    if (!prompt) { errs.push('空题干'); continue; }
    const explanation = String(raw.explanation || '').trim();
    if (type === 'choice') {
      const opts = Array.isArray(raw.options) ? raw.options.map((x) => String(x == null ? '' : x).trim()) : [];
      const ans = Number(raw.answer);
      if (opts.length !== 4 || opts.some((o) => !o)) { errs.push('选择题选项数不为4: ' + prompt.slice(0, 20)); continue; }
      if (new Set(opts.map(norm)).size !== 4) { errs.push('选择题选项重复: ' + prompt.slice(0, 20)); continue; }
      if (!Number.isInteger(ans) || ans < 0 || ans > 3) { errs.push('选择题答案下标异常: ' + prompt.slice(0, 20)); continue; }
      if (opts.some((o) => /以上都对|以上都不对|都对|都不对/.test(o))) { errs.push('出现以上都对类选项: ' + prompt.slice(0, 20)); continue; }
      out.push({ type, prompt, options: opts, answer: String(ans), explanation });
      have.choice++;
    } else if (type === 'judge') {
      let ans = raw.answer;
      if (ans === true || ans === '对' || ans === '0' || ans === 0) ans = 0;
      else if (ans === false || ans === '错' || ans === '1' || ans === 1) ans = 1;
      else { errs.push('判断题答案异常: ' + prompt.slice(0, 20)); continue; }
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
      if (!ans) { errs.push('简答题无答案: ' + prompt.slice(0, 20)); continue; }
      out.push({ type, prompt, options: null, answer: ans, explanation });
      have.short++;
    }
  }
  for (const k of Object.keys(want)) {
    if (have[k] !== want[k]) errs.push(`${k} 数量应为 ${want[k]}，实际 ${have[k]}`);
  }
  // 题干去重
  const seen = new Set();
  for (const q of out) {
    const key = norm(q.prompt);
    if (seen.has(key)) errs.push('题干重复: ' + q.prompt.slice(0, 20));
    seen.add(key);
  }
  return { errs, rows: out };
}

async function genLesson(cfg, book, unit, lesson, idx, bookKey) {
  const dir = path.join(GEN_DIR, bookKey);
  fs.mkdirSync(dir, { recursive: true });
  const cacheFile = path.join(dir, idx + '.json');
  if (!regen && fs.existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached && cached.rows && cached.rows.length === 12) return cached.rows;
    } catch { /* 损坏就重生成 */ }
  }
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const data = await callModel(cfg, buildMessages(book, unit, lesson, lastErr));
      const v = validateAndClean(data.questions, { book: bookKey, idx });
      if (v.errs.length) {
        lastErr = v.errs.slice(0, 3).join('；');
        await sleep(600);
        continue;
      }
      fs.writeFileSync(cacheFile, JSON.stringify({ rows: v.rows }, null, 2));
      return v.rows;
    } catch (e) {
      lastErr = '请求失败 ' + (e && e.message ? e.message.slice(0, 80) : e);
      await sleep(1500 * attempt);
    }
  }
  throw new Error(`生成失败 ${bookKey} 第${idx}课 ${lesson.title}：${lastErr}`);
}

async function runBook(cfg, bookKey) {
  const book = JSON.parse(fs.readFileSync(path.join(OUTLINE_DIR, bookKey + '.json'), 'utf8'));
  const flat = [];
  for (const u of book.units) for (const l of u.lessons) flat.push({ unit: u.title, lesson: l });
  const targets = flat.map((x, i) => ({ ...x, i })).filter((x) => onlyIdx == null || x.i === onlyIdx);
  console.log(`[${bookKey}] ${book.subject} ${book.book}：${flat.length} 课，本次生成 ${targets.length} 课`);
  let done = 0;
  let cursor = 0;
  async function worker() {
    while (cursor < targets.length) {
      const cur = targets[cursor++];
      const rows = await genLesson(cfg, book, cur.unit, cur.lesson, cur.i, bookKey);
      done++;
      if (done % 4 === 0 || done === targets.length) process.stdout.write(`  ${bookKey} ${done}/${targets.length}\n`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));

  // 合并（只在没有 --only 时写正式文件）
  if (onlyIdx != null) return;
  const out = [];
  for (let i = 0; i < flat.length; i++) {
    const f = path.join(GEN_DIR, bookKey, i + '.json');
    if (!fs.existsSync(f)) throw new Error('缺课程缓存：' + f);
    const rows = JSON.parse(fs.readFileSync(f, 'utf8')).rows;
    for (const r of rows) {
      out.push({
        grade: book.grade,
        subject: book.subject,
        type: r.type,
        prompt: r.prompt,
        options: r.options,
        answer: r.answer,
        explanation: r.explanation,
        unit: flat[i].unit,
        lesson: flat[i].lesson.title,
        term: book.term
      });
    }
  }
  // 全册去重检查
  const dup = [];
  const seen = new Map();
  for (const r of out) {
    const k = norm(r.prompt);
    if (seen.has(k)) dup.push(`${r.lesson} ↔ ${seen.get(k)}：${r.prompt.slice(0, 30)}`);
    else seen.set(k, r.lesson);
  }
  const file = path.join(ROOT, 'src', `textbook-${bookKey}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`[${bookKey}] 完成 ${out.length} 题 → ${path.relative(ROOT, file)}${dup.length ? '；重复 ' + dup.length + ' 条：\n  ' + dup.slice(0, 8).join('\n  ') : ''}`);
}

(async () => {
  const cfg = apiCfg();
  if (!cfg.apiKey) {
    console.error('没找到 DeepSeek Key（data 库 meta.ai_api_key）');
    process.exit(1);
  }
  const list = target === 'all' ? BOOKS : [target];
  for (const b of list) await runBook(cfg, b);
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
