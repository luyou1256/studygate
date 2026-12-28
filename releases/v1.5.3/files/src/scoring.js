'use strict';

/**
 * 题目分值（分钟）。
 * 规则集中在这里：题库 question.value 按题型统一重算，发时长时直接读 question.value。
 *  - 5 分：语文阅读理解（带短文材料）、数学解答题/应用题
 *  - 3 分：数学公式应用、脱式计算；英语连线、情景问答
 *  - 2 分：其余选择、判断、口算、基础填空、默写、单词等
 */
const DEFAULT_VALUE = 2;

function questionValue(q) {
  const subject = String((q && q.subject) || '');
  const type = String((q && q.type) || '');
  if (subject === '语文' && type === 'reading') return 5;
  if (subject === '数学' && type === 'short') return 5;
  if (subject === '数学' && (type === 'formula_text' || type === 'calc')) return 3;
  if (subject === '英语' && (type === 'match' || type === 'dialogue_input')) return 3;
  return DEFAULT_VALUE;
}

/** 看原文后答对只能拿一半（5 分 -> 2 分，3 分 -> 1 分，2 分 -> 1 分） */
function peekValue(value) {
  const v = Math.max(1, Number(value) || DEFAULT_VALUE);
  return Math.max(1, Math.floor(v / 2));
}

/** 把题库里所有题的分值按规则重算；只更新不一致的行，每次启动跑一遍也没开销 */
function applyQuestionValues(db) {
  const rows = db.prepare('SELECT id, subject, type, value FROM question').all();
  const upd = db.prepare('UPDATE question SET value = ? WHERE id = ?');
  let changed = 0;
  for (const r of rows) {
    const v = questionValue(r);
    if (Number(r.value) !== v) {
      upd.run(v, r.id);
      changed += 1;
    }
  }
  return changed;
}

module.exports = { DEFAULT_VALUE, questionValue, peekValue, applyQuestionValues };
