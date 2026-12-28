'use strict';

/**
 * 给 textbook-outlines/*.json 补「每课考点 points」；只有单元名、没有课时的单元（数学新教材、PEP 新教材等）
 * 先按教材实际课时拆出 2~4 课再补考点。调用 data/gate.db 里的 DeepSeek Key。
 * 用法：node scripts/enrich-textbook-outlines.js [bookKey|all] [--force]
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const OUT = path.join(__dirname, 'textbook-outlines');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--')) || 'all';
const force = args.includes('--force');
const CONC = 5;

function apiCfg() {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'gate.db'), { readOnly: true });
  const get = (k, d) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k); return r && r.value ? r.value : d; };
  const c = { apiKey: get('ai_api_key', ''), baseUrl: get('ai_base_url', 'https://api.deepseek.com').replace(/\/+$/, ''), model: get('ai_model', 'deepseek-chat') };
  db.close();
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callModel(cfg, messages, maxTokens = 8000) {
  const res = await fetch(cfg.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({ model: cfg.model, messages, temperature: 0.4, max_tokens: maxTokens, response_format: { type: 'json_object' } }),
    signal: AbortSignal.timeout(180000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
  const data = JSON.parse(text);
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('empty content');
  return JSON.parse(content);
}

const sys = '你是经验丰富的小学教研老师，熟悉现行教材、教师用书和课后练习题。只输出严格 JSON，不要 markdown 或解释。';

async function pointsForLessons(cfg, book, unitTitle, lessons /* [{title}] */) {
  const list = lessons.map((l, i) => `${i + 1}. ${l.title}`).join('\n');
  const user = `教材：${book.subject} ${book.book}（${book.edition || ''}）\n单元：${unitTitle}\n课时列表：\n${list}\n\n` +
    `请为上面每一课写 4~6 条「本课考点/易错点」，要求：\n` +
    `- 紧扣该课教材内容和课后练习常考内容（字词/概念/公式/句型/实验/法律常识等），不要写题目，不要泛泛而谈；\n` +
    `- 每条是一句短句（不超过 28 个字），具体到知识点或易错点；\n` +
    `- 符合 ${book.grade} 年级学生认知水平；\n` +
    `- 按课时顺序返回，课名 keep 原样，不增不减。\n` +
    `输出 JSON：{"lessons":[{"title":"原课名","points":["...","..."]}]}`;
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const data = await callModel(cfg, [{ role: 'system', content: sys }, { role: 'user', content: user + (lastErr ? `\n\n注意：上次输出有问题（${lastErr}），请修正。` : '') }]);
      const arr = data.lessons;
      if (!Array.isArray(arr) || arr.length !== lessons.length) { lastErr = `课时数应为 ${lessons.length}，实际 ${Array.isArray(arr) ? arr.length : typeof arr}`; await sleep(700); continue; }
      const out = [];
      let ok = true;
      for (let i = 0; i < lessons.length; i++) {
        const a = arr.find((x) => String(x.title || '').replace(/\s+/g, '') === lessons[i].title.replace(/\s+/g, '')) || arr[i];
        const pts = Array.isArray(a.points) ? a.points.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 6) : [];
        if (pts.length < 2) { ok = false; lastErr = `第 ${i + 1} 课考点不足：${lessons[i].title.slice(0, 20)}`; break; }
        out.push(pts);
      }
      if (!ok) { await sleep(700); continue; }
      return out;
    } catch (e) { lastErr = '请求失败 ' + String((e && e.message) || e).slice(0, 100); await sleep(1200 * attempt); }
  }
  throw new Error(`考点生成失败 ${book.subject}${book.grade} ${unitTitle}：${lastErr}`);
}

async function expandUnit(cfg, book, unitTitle) {
  const user = `教材：${book.subject} ${book.book}（${book.edition || ''}）\n单元：${unitTitle}\n\n` +
    `这个单元在目录里只有单元名，请按现行教材该单元的实际课时安排，把它拆成 2~4 个课时（Revision/Recycle/总复习/数学广角等可拆 1~3 个课时；低年级内容少的拆 1~2 个课时），并为每个课时写 4~6 条考点/易错点。\n` +
    `要求：课时名要具体（如“小数乘整数”“Unit 2 Part A 词汇与对话”），考点短句不超过 28 字、紧扣教材，不写题目。\n` +
    `输出 JSON：{"lessons":[{"title":"课时名","points":["...","..."]}]}`;
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const data = await callModel(cfg, [{ role: 'system', content: sys }, { role: 'user', content: user + (lastErr ? `\n\n注意：上次输出有问题（${lastErr}），请修正。` : '') }]);
      const arr = data.lessons;
      if (!Array.isArray(arr) || arr.length < 1 || arr.length > 6) { lastErr = '课时数应为 1~6'; await sleep(700); continue; }
      const out = [];
      let ok = true;
      for (const a of arr) {
        const t = String((a && a.title) || '').trim();
        const pts = Array.isArray(a && a.points) ? a.points.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 6) : [];
        if (!t || pts.length < 2) { ok = false; lastErr = '课时缺标题或考点不足'; break; }
        out.push({ title: t, points: pts });
      }
      if (!ok) { await sleep(700); continue; }
      return out;
    } catch (e) { lastErr = '请求失败 ' + String((e && e.message) || e).slice(0, 100); await sleep(1200 * attempt); }
  }
  throw new Error(`单元拆分失败 ${book.subject}${book.grade} ${unitTitle}：${lastErr}`);
}

function needsEnrich(book) {
  for (const u of book.units) {
    if (!u.lessons.length) return true;
    for (const l of u.lessons) {
      if (!Array.isArray(l.points) || l.points.length < 2) return true;
      if (!force) { /* 已有 points 视为完成 */ }
    }
  }
  return false;
}

async function enrichBook(cfg, key) {
  const file = path.join(OUT, key + '.json');
  const book = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!force && !needsEnrich(book)) { console.log(`— 跳过已完整 ${key}`); return; }
  let changed = false;
  for (const u of book.units) {
    if (u.lessons.length) {
      const todo = u.lessons.filter((l) => force || !Array.isArray(l.points) || l.points.length < 2);
      // revision 自动建的那类课也需要补
      if (todo.length) {
        const pts = await pointsForLessons(cfg, book, u.title, todo);
        todo.forEach((l, i) => { l.points = pts[i]; });
        changed = true;
      }
    } else {
      u.lessons = await expandUnit(cfg, book, u.title);
      changed = true;
      console.log(`  ${key} 拆课时 ${u.title} → ${u.lessons.map((l) => l.title).join(' / ')}`);
    }
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(book, null, 1));
  const n = book.units.reduce((a, u) => a + u.lessons.length, 0);
  console.log(`✓ ${key} ${book.subject}${book.grade}${book.term} 考点完成，共 ${n} 课`);
}

async function runPool(items, fn, limit) {
  let idx = 0; const errors = [];
  async function worker() {
    while (idx < items.length) {
      const it = items[idx++];
      try { await fn(it); } catch (e) { errors.push(it + ': ' + e.message); console.error('✗', it, e.message); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return errors;
}

(async () => {
  const cfg = apiCfg();
  if (!cfg.apiKey) { console.error('没找到 DeepSeek Key'); process.exit(1); }
  let list = fs.readdirSync(OUT).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();
  if (target !== 'all') list = [target];
  // 4 个已精修大纲跳过
  const curated = new Set(['kexue-4a', 'kexue-5a', 'daofa-4a', 'daofa-5a']);
  list = list.filter((k) => !curated.has(k));
  const errors = await runPool(list, (k) => enrichBook(cfg, k), CONC);
  console.log(errors.length ? `\n有 ${errors.length} 册失败：\n` + errors.join('\n') : '\n全部完成');
  process.exit(errors.length ? 1 : 0);
})();
