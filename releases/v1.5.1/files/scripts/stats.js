'use strict';
// 题库统计：node scripts/stats.js
const path = require('node:path');
process.env.STUDYGATE_DATA = process.env.STUDYGATE_DATA || path.join(__dirname, '..', 'data');

const { openDb } = require('../src/db');
const db = openDb();

const rows = db
  .prepare('SELECT grade, COUNT(*) AS n FROM question WHERE active = 1 GROUP BY grade ORDER BY grade')
  .all();

console.log('各年级题目数：');
let total = 0;
for (const r of rows) {
  total += r.n;
  const types = db
    .prepare('SELECT type, COUNT(*) AS n FROM question WHERE grade = ? AND active = 1 GROUP BY type ORDER BY n DESC')
    .all(r.grade)
    .map((t) => `${t.type}=${t.n}`)
    .join(' ');
  console.log(`  ${r.grade} 年级：${r.n} 题   ${types}`);
}
console.log(`合计：${total} 题`);

const topics = db.prepare('SELECT COUNT(*) AS n FROM writing_topic WHERE active = 1').get().n;
console.log(`作文题目：${topics} 个`);
