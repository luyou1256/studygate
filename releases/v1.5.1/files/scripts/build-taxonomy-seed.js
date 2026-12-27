'use strict';
/**
 * 从 cn-math-taxonomy 生成本项目用的种子文件
 * 用法：node scripts/build-taxonomy-seed.js <数据目录>
 * 输出：
 *   src/seed-taxonomy.json  —— 题库（1-6 年级 · 语数英科道）
 *   src/seed-topics.json    —— 知识点 + 先修关系
 */
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2] || 'D:/Study/cn-math-taxonomy-main/data';
const topics = JSON.parse(fs.readFileSync(path.join(dir, 'topics.json'), 'utf8'));
const questions = JSON.parse(fs.readFileSync(path.join(dir, 'questions.json'), 'utf8'));
const deps = JSON.parse(fs.readFileSync(path.join(dir, 'dependencies.json'), 'utf8'));

const tmap = new Map(topics.map((t) => [String(t.id), t]));

const SUBJECT_MAP = { chinese: '语文', english: '英语', science: '科学', morality: '道法' };
function subjectOf(t) {
  if (!t.subject) return '数学';
  return SUBJECT_MAP[t.subject] || null;
}

// 带图/表的题：数据里没有图片，去掉，否则孩子看不懂
const FIGURE_RE = /如图|下图|上图|看图|图中|如图所示|如下图|如右图|阴影部分/;
// 空话型提示，显示出来反而误导
const GENERIC_HINT = /本课|基本要求|自己可以怎样做|正确做法|良好的|应该怎样做/;

/** 把 ①②③ 拆成多行，题目更好读 */
function tidyPrompt(p) {
  return String(p)
    .replace(/[ \t]*([①②③④⑤⑥⑦⑧⑨⑩])/g, '\n$1')
    .replace(/[。；]\s*(其中|请问|那么|以上|下列)/g, '。\n$1')
    .replace(/\n+/g, '\n')
    .trim();
}

const rows = [];
const stat = {};
let skippedGrade = 0;
let skippedSubject = 0;
let skippedFigure = 0;
let droppedHint = 0;

for (const q of questions) {
  const t = tmap.get(String(q.topicId));
  if (!t) continue;

  const grade = Number(t.grade);
  if (!(grade >= 1 && grade <= 6)) {
    skippedGrade += 1;
    continue;
  }
  const subject = subjectOf(t);
  if (!subject) {
    skippedSubject += 1;
    continue;
  }
  if (q.type !== 'choice' && q.type !== 'numeric') continue;
  if (FIGURE_RE.test(q.prompt || '')) {
    skippedFigure += 1;
    continue;
  }

  const term = t.semester === '下' ? 'B' : t.semester === '上' ? 'A' : null;

  const crit = Array.isArray(t.mastery_criteria) ? t.mastery_criteria.join('；') : '';
  const desc = String(t.description || '');
  let hint = null;
  if (crit && !GENERIC_HINT.test(crit)) hint = crit;
  else if (desc && !GENERIC_HINT.test(desc)) hint = desc;
  else droppedHint += 1;

  // 出处：语文给课文名，其他科给章节
  const chapter = String(t.chapter || '');
  let passage = null;
  if (subject === '语文') {
    const m = /(?:课文|古诗|习作)·(.+)$/.exec(chapter);
    if (m) passage = `《${m[1]}》　${grade}年级${t.semester}册`;
  } else if (chapter) {
    passage = chapter;
  }

  let options = null;
  let answer = String(q.answer == null ? '' : q.answer).trim();
  if (q.type === 'choice') {
    const choices = Array.isArray(q.choices) ? q.choices : [];
    if (choices.length < 2) continue;
    const idx = choices.findIndex((c) => String(c.key) === answer);
    if (idx < 0) continue;
    options = choices.map((c) => String(c.text));
    answer = String(idx);
  } else if (!answer) {
    continue;
  }

  rows.push([
    grade,
    subject,
    q.type === 'choice' ? 'choice' : 'text',
    tidyPrompt(q.prompt),
    options,
    answer,
    term,
    hint,
    q.explanation || null,
    String(t.id),
    passage
  ]);

  const k = subject + grade;
  stat[k] = (stat[k] || 0) + 1;
}

const outQ = path.join(__dirname, '..', 'src', 'seed-taxonomy.json');
fs.writeFileSync(outQ, JSON.stringify(rows));

// ---- 知识点 + 先修 ----
const keep = new Set();
for (const t of topics) {
  const grade = Number(t.grade);
  if (!(grade >= 1 && grade <= 6)) continue;
  if (!subjectOf(t)) continue;
  keep.add(String(t.id));
}

const topicRows = [];
for (const id of keep) {
  const t = tmap.get(id);
  const term = t.semester === '下' ? 'B' : t.semester === '上' ? 'A' : null;
  topicRows.push([id, t.name, Number(t.grade), term, subjectOf(t), t.chapter || null, t.description || null]);
}

const edgeRows = [];
for (const d of deps) {
  const a = String(d.topicId);
  const b = String(d.prerequisiteId);
  if (!keep.has(a) || !keep.has(b)) continue;
  edgeRows.push([a, b, d.strength || 'hard', d.reason || null]);
}

const outT = path.join(__dirname, '..', 'src', 'seed-topics.json');
fs.writeFileSync(outT, JSON.stringify({ topics: topicRows, edges: edgeRows }));

console.log('题库导出:', rows.length, '题');
console.log('知识点:', topicRows.length, '个；先修边:', edgeRows.length, '条');
console.log('去掉带图的题:', skippedFigure, '道');
console.log('提示为空（原文就是空话）:', droppedHint, '道');
console.log('分布:', JSON.stringify(stat));

