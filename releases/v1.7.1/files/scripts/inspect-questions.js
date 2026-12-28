'use strict';
// 用法: node scripts/inspect-questions.js [年级]
const path = require('node:path');
process.env.STUDYGATE_DATA = process.env.STUDYGATE_DATA || path.join(__dirname, '..', 'data');

const { openDb } = require('../src/db');
const db = openDb();
const grade = Number(process.argv[2] || 4);

const rows = db.prepare('SELECT subject, COUNT(*) AS n FROM question WHERE grade = ? GROUP BY subject').all(grade);
console.log(`年级 ${grade} 题库：`);
for (const r of rows) console.log(`  ${r.subject}  ${r.n} 题`);

const sample = db
  .prepare('SELECT * FROM question WHERE grade = ? ORDER BY RANDOM() LIMIT 5')
  .all(grade);
console.log('\n随机抽样：');
for (const q of sample) {
  const opts = q.options ? JSON.parse(q.options) : null;
  console.log(`  [${q.subject}] ${q.prompt}`);
  if (opts) console.log(`      ${opts.map((o, i) => `${i}) ${o}`).join('  ')}`);
  console.log(`      答案：${opts ? opts[Number(q.answer)] : q.answer}`);
}
