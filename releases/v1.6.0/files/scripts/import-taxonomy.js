'use strict';

/**
 * 导入 cn-math-taxonomy 的题库（数学为主）
 *
 * 用法：
 *   node scripts/import-taxonomy.js <仓库数据目录> [--max-grade 6] [--dry]
 *
 * 目录里需要有：topics.json、questions.json（data/ 下那两个）
 * 数据来源：https://github.com/xiaoyang111222/cn-math-taxonomy （CC BY-NC 4.0）
 */

const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const maxGradeArg = args.indexOf('--max-grade');
const maxGrade = maxGradeArg >= 0 ? Number(args[maxGradeArg + 1]) : 6;
const dry = args.includes('--dry');

if (!dir) {
  console.error('用法: node scripts/import-taxonomy.js <数据目录> [--max-grade 6] [--dry]');
  process.exit(1);
}

const topicsPath = path.join(dir, 'topics.json');
const questionsPath = path.join(dir, 'questions.json');
for (const p of [topicsPath, questionsPath]) {
  if (!fs.existsSync(p)) {
    console.error('找不到文件：' + p);
    process.exit(1);
  }
}

console.log('读取 topics.json …');
const topics = JSON.parse(fs.readFileSync(topicsPath, 'utf8'));
console.log('读取 questions.json …');
const questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));

const topicMap = new Map();
for (const t of topics) topicMap.set(String(t.id), t);

const db = openDb();
const exists = db.prepare('SELECT 1 FROM question WHERE subject = ? AND grade = ? AND prompt = ? LIMIT 1');
const ins = db.prepare(
  'INSERT INTO question (grade, subject, type, prompt, options, answer, value, term, hint) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
);

let imported = 0;
let skipped = 0;
let outside = 0;
const byGrade = {};

for (const q of questions) {
  const t = topicMap.get(String(q.topicId));
  if (!t) {
    skipped += 1;
    continue;
  }
  const grade = Number(t.grade);
  if (!Number.isFinite(grade) || grade > maxGrade) {
    outside += 1;
    continue;
  }

  const subject = t.subject && /英语|物理/.test(t.subject) ? t.subject : '数学';
  const term = t.semester === '下' ? 'B' : t.semester === '上' ? 'A' : null;

  const criteria = Array.isArray(t.mastery_criteria) ? t.mastery_criteria.join('；') : '';
  const hint = criteria || t.description || null;

  let options = null;
  let answer = String(q.answer == null ? '' : q.answer).trim();

  if (q.type === 'choice') {
    const choices = Array.isArray(q.choices) ? q.choices : [];
    if (choices.length < 2) {
      skipped += 1;
      continue;
    }
    options = choices.map((c) => String(c.text));
    const idx = choices.findIndex((c) => String(c.key) === answer);
    if (idx < 0) {
      skipped += 1;
      continue;
    }
    answer = String(idx);
  } else if (!answer) {
    skipped += 1;
    continue;
  }

  if (exists.get(subject, grade, String(q.prompt))) {
    skipped += 1;
    continue;
  }

  if (!dry) {
    ins.run(grade, subject, q.type === 'choice' ? 'taxonomy_choice' : 'taxonomy_numeric',
      String(q.prompt), options ? JSON.stringify(options) : null, answer, 2, term, hint);
  }
  imported += 1;
  byGrade[grade] = (byGrade[grade] || 0) + 1;
}

console.log('');
console.log('---------------- 导入结果 ----------------');
console.log(`${dry ? '[预览] ' : ''}成功 ${imported} 题，跳过 ${skipped} 题，超出年级 ${outside} 题`);
console.log('按年级：', JSON.stringify(byGrade));
console.log('数据来源：cn-math-taxonomy（CC BY-NC 4.0），仅限家庭非商业使用');
