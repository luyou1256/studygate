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
const BOOKS = ['yuwen-1a', 'yuwen-1b', 'yuwen-2a', 'yuwen-2b', 'yuwen-3a', 'yuwen-3b', 'yuwen-4a', 'yuwen-4b', 'yuwen-5a', 'yuwen-5b', 'yuwen-6a', 'yuwen-6b', 'shuxue-1a', 'shuxue-1b', 'shuxue-2a', 'shuxue-2b', 'shuxue-3a', 'shuxue-3b', 'shuxue-4a', 'shuxue-4b', 'shuxue-5a', 'shuxue-5b', 'shuxue-6a', 'shuxue-6b', 'yingyu-3a', 'yingyu-3b', 'yingyu-4a', 'yingyu-4b', 'yingyu-5a', 'yingyu-5b', 'yingyu-6a', 'yingyu-6b', 'kexue-1a', 'kexue-1b', 'kexue-2a', 'kexue-2b', 'kexue-3a', 'kexue-3b', 'kexue-4a', 'kexue-4b', 'kexue-5a', 'kexue-5b', 'kexue-6a', 'kexue-6b', 'daofa-1a', 'daofa-1b', 'daofa-2a', 'daofa-2b', 'daofa-3a', 'daofa-3b', 'daofa-4a', 'daofa-4b', 'daofa-5a', 'daofa-5b', 'daofa-6a', 'daofa-6b'];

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


// 各科题型配比与课后练习出题风格
const STYLES = {
  语文: {
    mix: { choice: 4, judge: 2, fill: 4, short: 2 },
    guide:
      '按语文课后练习题/课时练习样式出题：选择题考字音、字形、字义、词语运用、课文内容理解；判断题考读音/写法/课文内容说法的正误；' +
      '填空题考看拼音写词语（题干写成“读拼音，写词语：guān cháo（______）”这种样式，拼音可不带声调，答案必须是本课要求会写的词语）、词语搭配、近反义词、按课文内容或古诗默写填空；' +
      '简答题考句子仿写、按要求写句子、课文理解简答，参考答案 20~50 字。题干用字要贴合年级，生僻字可注音。'
  },
  数学: {
    mix: { choice: 3, judge: 2, fill: 5, short: 2 },
    guide:
      '按数学课后练习（做一做/练习课）样式出题：选择题考概念辨析和易错点；判断题考概念、计算规律的正误；' +
      '填空题中至少 2 道是直接写得数（口算），至少 1 道是竖式或脱式计算填结果（如“用竖式计算：356×24＝______”），其余为概念、单位换算、规律填空；' +
      '简答题是解决问题（应用题），要有生活情境，参考答案写清算式和答句（如“12×3=36（元），答：一共36元。”），数字必须算对；' +
      '计算数据要适合本年级，不能超纲，不需要画图就能作答。'
  },
  英语: {
    mix: { choice: 4, judge: 2, fill: 4, short: 2 },
    guide:
      '按英语课时练习样式出题：题干指令用简短中文，题目内容用英文。选择题考词汇、语法、功能句、情景选择；判断题给英文句子判断正误（对/错）；' +
      '填空题考单词拼写、词形变化、用所给词的适当形式填空、根据中文补全单词或句子（答案唯一且简短，英文小写，多种写法用 | 分隔）；' +
      '简答题考情景问答、连词成句、翻译句子，参考答案给完整英文句子。单词和句型不超出本课及已学范围。'
  },
  科学: {
    mix: { choice: 5, judge: 4, fill: 2, short: 1 },
    guide: '按科学课后练习题样式出题：选择、判断考概念和实验现象辨析；填空考关键科学名词和结论；简答考实验操作、现象解释或生活应用。'
  },
  道法: {
    mix: { choice: 5, judge: 4, fill: 2, short: 1 },
    guide: '按道法课后练习题样式出题：选择、判断考生活情境中的正确做法、规则与常识；填空考关键概念、行为规范；简答考情境做法或理由说明。'
  }
};

function buildMessages(book, unit, lesson, lastErr) {
  const st = STYLES[book.subject] || STYLES['科学'];
  const low = book.grade <= 2 && (book.subject === '语文' || book.subject === '数学');
  const lowTip = low ? '\n低年级提示：题干要短、用字简单，语文的拼音/识字题可以用拼音标注；数学计算数不要太大，填空答案控制在 1~6 个字。' : '';
  const points = lesson.points.map((p, i) => `${i + 1}. ${p}`).join('\n');
  const sys =
    `你是小学${book.subject}教研老师，负责按教材考点出同步练习。` +
    `只输出严格的 JSON 对象，不要任何解释或 markdown。事实必须准确，不得超出给定考点范围。`;
  const user = `教材：${book.subject} ${book.book}（${book.edition || '现行教材'}）\n单元：${unit}\n课题：${lesson.title}\n\n教材考点：\n${points}\n\n` +
    `请围绕本课考点出 12 道题（按课时练习/课后练习题样式），输出 JSON：{"questions":[ ... ]}，要求：\n` +
    `1) ${st.mix.choice} 道选择题：type="choice"，options 恰好 4 个选项且互不相同，干扰项要似是而非（符合小学生常见错误认知），不要搞笑、低幼或一眼就错；answer 为正确选项下标（0-3 的整数）。\n` +
    `2) ${st.mix.judge} 道判断题：type="judge"，options 固定为 ["对","错"]，answer 为 0（对）或 1（错）；其中至少 1 道正确表述、1 道错误表述。\n` +
    `3) ${st.mix.fill} 道填空题：type="fill"，没有 options（写 null），题干中用 "______" 表示空，答案唯一且简短（1~12 个字或数字），answer 为答案字符串；有多种可接受写法时用 | 分隔（如 "氧气|O₂"）。\n` +
    `4) ${st.mix.short} 道简答题：type="short"，没有 options（写 null），提问要具体，answer 为参考答案（20~60 字）。\n` +
    `每题都要有 explanation（1 句话，40 字以内，说明依据）。\n` +
    `出题风格：${st.guide}${lowTip}\n` +
    `题干要简洁、贴近小学生生活；不要出现“以上都对/以上都不对”这类选项；12 道题不重复考同一个点。\n` +
    `输出格式示例：{"questions":[{"type":"choice","prompt":"...","options":["...","...","...","..."],"answer":2,"explanation":"..."}]}` +
    (lastErr ? `\n\n注意：上次输出未通过校验（${lastErr}）。请重新输出完整 12 题，务必做到：同一题的 4 个选项文字/数字互不相同；12 道题的题干互不重复（不同题型也不要用同一句题干），每道题干要带上具体的词句或情境以便区分。` : '');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ];
}

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/[，。、；：！？“”‘’（）()【】,.!?;:'"]/g, '');
// 选项比较：只去空白和选项序号前缀，保留小数点/逗号/标点等有意义字符（避免 3.6 与 36 被误判重复）
const normOpt = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/^[A-Da-d][.、．:：]/, '');

function validateAndClean(list, ctx) {
  const errs = [];
  if (!Array.isArray(list)) return { errs: ['不是数组'] };
  const out = [];
  const want = ctx.mix || { choice: 5, judge: 4, fill: 2, short: 1 };
  const have = { choice: 0, judge: 0, fill: 0, short: 0 };
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') { errs.push('元素不是对象'); continue; }
    const type = String(raw.type || '');
    if (!want[type]) { errs.push('未知题型 ' + type); continue; }
    const prompt = String(raw.prompt || raw.question || raw.stem || '').trim();
    if (!prompt) { errs.push('空题干'); continue; }
    const explanation = String(raw.explanation || '').trim();
    if (type === 'choice') {
      const opts = Array.isArray(raw.options) ? raw.options.map((x) => String(x == null ? '' : x).trim()) : [];
      const ans = Number(raw.answer);
      if (opts.length !== 4 || opts.some((o) => !o)) { errs.push('选择题选项数不为4: ' + prompt.slice(0, 20)); continue; }
      if (new Set(opts.map(normOpt)).size !== 4) { errs.push('选择题选项重复: ' + prompt.slice(0, 20)); continue; }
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
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const data = await callModel(cfg, buildMessages(book, unit, lesson, lastErr), 5000);
      const mix = (STYLES[book.subject] || STYLES['科学']).mix;
      const v = validateAndClean(data.questions, { book: bookKey, idx, mix });
      if (v.errs.length) {
        lastErr = v.errs.slice(0, 8).join('；');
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
  const isSection = (t) => /^(阅读|习作|口语交际|综合性学习)$/.test(String(t || '').trim());
  const targets = flat.map((x, i) => ({ ...x, i })).filter((x) => !isSection(x.lesson.title) && (onlyIdx == null || x.i === onlyIdx));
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
  const seenPrompt = new Set();
  let dupSkipped = 0;
  for (let i = 0; i < flat.length; i++) {
    // 目录里的板块名（如新教材语文「阅读」）不是课时，跳过
    if (isSection(flat[i].lesson.title)) continue;
    const f = path.join(GEN_DIR, bookKey, i + '.json');
    if (!fs.existsSync(f)) throw new Error('缺课程缓存：' + f);
    const rows = JSON.parse(fs.readFileSync(f, 'utf8')).rows;
    for (const r of rows) {
      const pk = norm(r.prompt);
      if (seenPrompt.has(pk)) { dupSkipped++; continue; }
      seenPrompt.add(pk);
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
  console.log(`[${bookKey}] 完成 ${out.length} 题 → ${path.relative(ROOT, file)}${dupSkipped ? `；跳过重复 ${dupSkipped} 题` : ''}${dup.length ? '；重复 ' + dup.length + ' 条：\n  ' + dup.slice(0, 8).join('\n  ') : ''}`);
}

(async () => {
  const cfg = apiCfg();
  if (!cfg.apiKey) {
    console.error('没找到 DeepSeek Key（data 库 meta.ai_api_key）');
    process.exit(1);
  }
  const list = target === 'all' ? BOOKS : [target];
  const failed = [];
  for (const b of list) {
    try {
      await runBook(cfg, b);
    } catch (e) {
      failed.push(b);
      console.error(`[${b}] 失败：${e.message}`);
    }
  }
  if (failed.length) { console.error('失败册：' + failed.join(', ')); process.exitCode = 1; }
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
