// 分析 cn-math-taxonomy 数据集
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2] || 'D:/Study/cn-math-taxonomy-main/data';
const topics = JSON.parse(fs.readFileSync(path.join(dir, 'topics.json'), 'utf8'));
const questions = JSON.parse(fs.readFileSync(path.join(dir, 'questions.json'), 'utf8'));

console.log('知识点总数:', topics.length);
console.log('题目总数:', questions.length);
console.log('');
console.log('topic 字段:', Object.keys(topics[0]).join(', '));
console.log('question 字段:', Object.keys(questions[0]).join(', '));

const count = (arr, fn) => {
  const m = {};
  for (const x of arr) {
    const k = fn(x);
    m[k] = (m[k] || 0) + 1;
  }
  return m;
};

console.log('');
console.log('=== 按 subject ===');
console.log(JSON.stringify(count(topics, (t) => t.subject || '(无)'), null, 0));

console.log('');
console.log('=== 按 grade ===');
const byGrade = count(topics, (t) => t.grade);
console.log(JSON.stringify(byGrade));

console.log('');
console.log('=== 按 semester ===');
console.log(JSON.stringify(count(topics, (t) => t.semester || '(无)')));

console.log('');
console.log('=== 题目类型 ===');
console.log(JSON.stringify(count(questions, (q) => q.type)));
console.log('=== 题目难度 ===');
console.log(JSON.stringify(count(questions, (q) => q.difficulty)));

// 按年级统计题量（通过 topicId 关联）
const tmap = new Map(topics.map((t) => [String(t.id), t]));
const qByGrade = {};
const qBySubject = {};
let orphan = 0;
for (const q of questions) {
  const t = tmap.get(String(q.topicId));
  if (!t) {
    orphan += 1;
    continue;
  }
  qByGrade[t.grade] = (qByGrade[t.grade] || 0) + 1;
  const s = t.subject || '数学';
  qBySubject[s] = (qBySubject[s] || 0) + 1;
}
console.log('');
console.log('=== 题目按年级 ===');
console.log(JSON.stringify(qByGrade));
console.log('=== 题目按学科 ===');
console.log(JSON.stringify(qBySubject));
console.log('孤儿题（找不到知识点）:', orphan);

// 小学部分（grade <= 6）
let primary = 0;
for (const q of questions) {
  const t = tmap.get(String(q.topicId));
  if (t && Number(t.grade) <= 6) primary += 1;
}
console.log('小学 1-6 年级题目:', primary);

// 样本
console.log('');
console.log('=== 一条小学题（含解析） ===');
const sample = questions.find((q) => {
  const t = tmap.get(String(q.topicId));
  return t && Number(t.grade) <= 6 && q.explanation;
});
console.log(JSON.stringify(sample, null, 1));

console.log('');
console.log('=== 随机一个 topic ===');
console.log(JSON.stringify(topics.find((t) => Number(t.grade) === 5), null, 1));
