'use strict';

/**
 * 把 src/math-mulan.json（北大木兰 4/5 年级数学）追加导入题库 question 表。
 *   node scripts/import-mulan-math.js [--dry] [--data-dir <目录>]
 *
 * 说明：
 *  - 只追加、不删除，也不改 content_version（避免清空已有答题记录）
 *  - 按 年级 + 学科 + 题干（忽略空白）去重，重复运行安全
 *  - 纯算式题 type=calc，直接填答案；应用题 type=short，本地比对不上时交给 AI 宽松判分
 *  - term 留空（通用），hint 存「第N讲 讲次名」
 */

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const ddIdx = args.indexOf('--data-dir');
if (ddIdx >= 0 && args[ddIdx + 1]) process.env.STUDYGATE_DATA = path.resolve(args[ddIdx + 1]);

const { openDb } = require('../src/db');

const SRC = path.join(__dirname, '..', 'src', 'math-mulan.json');
const list = JSON.parse(fs.readFileSync(SRC, 'utf8'));

const db = openDb();

const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/[，。、；：？！]/g, (c) => c);
const exists = db.prepare('SELECT id, prompt FROM question WHERE grade = ? AND subject = ?');
const ins = db.prepare(
  `INSERT INTO question (grade, subject, type, prompt, options, answer, value, passage, term, hint, explanation, topic_id, active)
   VALUES (?, ?, ?, ?, NULL, ?, 2, NULL, NULL, ?, ?, NULL, 1)`
);

// 先把库里已有的题干建索引（同年级同学科）
const have = new Map(); // `${grade}|${normalizedPrompt}` -> id
for (const g of [4, 5]) {
  for (const r of exists.all(g, '数学')) have.set(g + '|' + norm(r.prompt), r.id);
}

let inserted = 0;
let skipped = 0;
const byKey = {};

const tx = db.exec('BEGIN');
try {
  for (const q of list) {
    const grade = Number(q.grade);
    if (grade !== 4 && grade !== 5) continue;
    const prompt = String(q.prompt || '').trim();
    const answer = String(q.answer || '').trim();
    if (!prompt || !answer) { skipped += 1; continue; }
    const key = grade + '|' + norm(prompt);
    if (have.has(key)) { skipped += 1; continue; }
    const hint = q.lesson ? `第${q.lesson}讲 ${q.lessonTitle || ''}`.trim() : q.lessonTitle || null;
    const explanation = q.explanation ? String(q.explanation).trim() : null;
    if (!dry) ins.run(grade, '数学', q.type, prompt, answer, hint, explanation);
    have.set(key, -1);
    inserted += 1;
    const k = grade + '|' + q.type;
    byKey[k] = (byKey[k] || 0) + 1;
  }
  if (!dry) db.exec('COMMIT');
} catch (e) {
  try { db.exec('ROLLBACK'); } catch { /* ignore */ }
  throw e;
}

console.log((dry ? '[dry-run] ' : '') + '导入完成：新增 ' + inserted + '，跳过(重复/无效) ' + skipped);
console.log('新增分布：', byKey);
for (const g of [4, 5]) {
  const rows = db.prepare('SELECT type, COUNT(*) AS n FROM question WHERE grade = ? AND subject = ? AND active = 1 GROUP BY type').all(g, '数学');
  console.log(g + '年级数学：', rows.map((r) => r.type + '=' + r.n).join(' '));
}
