'use strict';

/**
 * 把 4、5 年级语文考点密卷整理的基础题（字词、字音、默写、课文理解）
 * 追加导入题库 question 表。
 *   node scripts/import-chinese.js [--dry] [--data-dir <目录>]
 *
 * 数据文件：src/chinese-mujuan-4.json、src/chinese-mujuan-5.json
 *  - 带 w 字段的是选择题（正确项 a + 干扰项 w，导入时打乱顺序）
 *  - 其余按 t 字段入库：fill=填空，short=简答（本地对不上时交给 AI 宽松判分）
 *  - 只追加、不删改，不改 content_version；按 年级+学科+题干 去重
 */

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const ddIdx = args.indexOf('--data-dir');
if (ddIdx >= 0 && args[ddIdx + 1]) process.env.STUDYGATE_DATA = path.resolve(args[ddIdx + 1]);

const { openDb } = require('../src/db');

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const norm = (s) => String(s || '').replace(/\s+/g, '');
const files = ['chinese-mujuan-4.json', 'chinese-mujuan-5.json'].map((f) => path.join(__dirname, '..', 'src', f));
const items = [];
for (const f of files) {
  const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const it of arr) items.push(it);
}

const db = openDb();
const exists = db.prepare('SELECT prompt FROM question WHERE grade = ? AND subject = ?');
const have = new Set();
for (const g of [4, 5]) for (const r of exists.all(g, '语文')) have.add(g + '|' + norm(r.prompt));

const ins = db.prepare(
  `INSERT INTO question (grade, subject, type, prompt, options, answer, value, passage, term, hint, explanation, topic_id, active)
   VALUES (?, '语文', ?, ?, ?, ?, 2, NULL, 'A', ?, ?, NULL, 1)`
);

let inserted = 0;
let skipped = 0;
const by = {};

db.exec('BEGIN');
try {
  for (const it of items) {
    const g = Number(it.g);
    const prompt = String(it.q || '').trim();
    const answerText = String(it.a || '').trim();
    if ((g !== 4 && g !== 5) || !prompt || !answerText) { skipped += 1; continue; }
    const key = g + '|' + norm(prompt);
    if (have.has(key)) { skipped += 1; continue; }

    let type = it.t || 'fill';
    let options = null;
    let answer = answerText;
    if (Array.isArray(it.w) && it.w.length) {
      type = 'choice';
      const opts = shuffle([answerText, ...it.w.filter((x) => x && x !== answerText)]);
      options = JSON.stringify(opts);
      answer = String(opts.indexOf(answerText));
    }
    const hint = it.u ? '第' + it.u + '单元 · ' + it.k : null;
    const exp = it.exp ? String(it.exp) : null;
    if (!dry) ins.run(g, type, prompt, options, answer, hint, exp);
    have.add(key);
    inserted += 1;
    const k = g + '|' + type;
    by[k] = (by[k] || 0) + 1;
  }
  if (!dry) db.exec('COMMIT');
} catch (e) {
  try { db.exec('ROLLBACK'); } catch { /* ignore */ }
  throw e;
}

console.log((dry ? '[dry-run] ' : '') + '语文基础题导入完成：新增 ' + inserted + '，跳过 ' + skipped);
console.log('新增分布：', by);
for (const g of [4, 5]) {
  const rows = db.prepare("SELECT type, COUNT(*) AS n FROM question WHERE grade = ? AND subject = '语文' AND active = 1 GROUP BY type").all(g);
  console.log(g + '年级语文：', rows.map((r) => r.type + '=' + r.n).join(' '));
}
