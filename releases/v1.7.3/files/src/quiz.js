'use strict';

const crypto = require('node:crypto');
const { computeState, grantMinutes, shiftDate } = require('./policy');
const { DEFAULT_VALUE, peekValue } = require('./scoring');
const ai = require('./ai');

const QUESTION_VALUE = DEFAULT_VALUE; // 默认分值（兼容导出）；每题实际按 question.value 发
const REVIEW_GAP = 4; // 当天答错后，隔几道题再出现
const MAX_WRONG_PER_DAY = 3; // 同一题一天最多错几次，之后今天就不做了
const MASTERY_STREAK = 3; // 连续答对几次算掌握
const LOW_QUOTA = 8; // 剩余额度低于这个数时，优先清错题（够不到一道 5 分题）
const DEFAULT_LADDER = '1,3,30'; // 错后 / 第1次对后 / 第2次对后，间隔多少天

const SUBJECTS = ['语文', '数学', '英语', '科学', '道法'];

// 一次性作答凭证：题目下发时给 token，提交后立刻作废
const tokens = new Map();

function issueToken(data) {
  if (tokens.size > 2000) {
    const now = Date.now();
    for (const [k, v] of tokens) if (now > v.expires) tokens.delete(k);
  }
  const t = crypto.randomBytes(16).toString('hex');
  tokens.set(t, { ...data, expires: Date.now() + 30 * 60 * 1000 });
  return t;
}

function takeToken(t) {
  const v = tokens.get(t);
  if (!v) return null;
  tokens.delete(t);
  if (Date.now() > v.expires) return null;
  return v;
}

function ensureSeq(db, date) {
  db.prepare('INSERT OR IGNORE INTO quiz_state (date, seq) VALUES (?, 0)').run(date);
  return db.prepare('SELECT seq FROM quiz_state WHERE date = ?').get(date).seq;
}

function bumpSeq(db, date) {
  db.prepare('UPDATE quiz_state SET seq = seq + 1 WHERE date = ?').run(date);
  return db.prepare('SELECT seq FROM quiz_state WHERE date = ?').get(date).seq;
}

/** 当前学的是上册还是下册：9-12 月、1 月 = 上册，2-8 月 = 下册 */
function currentTerm(db, dateStr) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'term_mode'").get();
  const mode = row ? row.value : 'auto';
  if (mode === 'A' || mode === 'B') return mode;
  const m = new Date(dateStr + 'T00:00:00').getMonth() + 1;
  return m >= 9 || m === 1 ? 'A' : 'B';
}

/** 间隔阶梯：1,3,30 表示错后隔 1 天、第 1 次答对后隔 3 天、第 2 次答对后隔 30 天 */
function getLadder(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'spaced_intervals'").get();
  const raw = (row ? row.value : DEFAULT_LADDER) || DEFAULT_LADDER;
  const arr = raw
    .split(',')
    .map((x) => parseInt(x, 10))
    .filter((n) => Number.isFinite(n) && n >= 1);
  while (arr.length < 3) arr.push(arr.length ? arr[arr.length - 1] : 1);
  return arr.slice(0, 3);
}

/** 在阶梯基础上加一点抖动，避免总是同一天撞车 */
function nextDueDate(db, date, stepIndex) {
  const ladder = getLadder(db);
  const base = ladder[Math.min(stepIndex, ladder.length - 1)] || 1;
  const jittered = Math.max(1, Math.round(base * (0.9 + Math.random() * 0.2)));
  return shiftDate(date, jittered);
}

/** 某科当前年级题目的平均分值：用来估“还能做几题” */
function avgQuestionValue(db, subject, grade) {
  try {
    const row = grade
      ? db.prepare('SELECT AVG(value) AS v FROM question WHERE subject = ? AND grade = ? AND active = 1').get(subject, grade)
      : db.prepare('SELECT AVG(value) AS v FROM question WHERE subject = ? AND active = 1').get(subject);
    const v = row ? Number(row.v) : NaN;
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_VALUE;
  } catch {
    return DEFAULT_VALUE;
  }
}

function subjectStatus(db, date, state, subject, grade) {
  // 单科最多拿总上限的 1/4：五科都有题，逼着孩子每天至少动 4 科
  const subjectCap = Math.floor(state.earnCap / 4);
  const earned = db
    .prepare('SELECT COALESCE(SUM(granted), 0) AS n FROM quiz_log WHERE date = ? AND subject = ?')
    .get(date, subject).n;
  const answered = db
    .prepare('SELECT COUNT(*) AS n FROM quiz_log WHERE date = ? AND subject = ? AND is_review = 0')
    .get(date, subject).n;
  const reviewsUsed = db
    .prepare('SELECT COUNT(*) AS n FROM quiz_log WHERE date = ? AND subject = ? AND is_review = 1')
    .get(date, subject).n;

  // 旧题每天最多占当日题量的三分之一左右（按基础分值估题数）
  const perDay = Math.max(1, Math.floor(subjectCap / QUESTION_VALUE));
  const row = db.prepare("SELECT value FROM meta WHERE key = 'review_ratio'").get();
  const ratio = row ? Number(row.value) : 33;
  const reviewCap = state.unlimited ? 999 : Math.max(1, Math.round((perDay * ratio) / 100));

  const remainingEarn = Math.max(0, state.earnCap - state.earnedMinutes);
  const remaining = state.unlimited ? 999 : Math.max(0, Math.min(subjectCap - earned, remainingEarn));
  const avgValue = avgQuestionValue(db, subject, grade);
  return {
    subject,
    subjectCap,
    earned,
    answered,
    remaining,
    questionsLeft: state.unlimited ? 999 : Math.max(0, Math.ceil(remaining / avgValue)),
    avgValue,
    reviewCap,
    reviewsUsed
  };
}

function allSubjectStatus(db, date, state, grade) {
  return SUBJECTS.map((s) => subjectStatus(db, date, state, s, grade));
}

function publicQuestion(row, token, isReview) {
  return {
    token,
    questionId: row.id,
    type: row.type,
    prompt: row.prompt,
    options: row.options ? JSON.parse(row.options) : null,
    passage: row.passage || null,
    figure: row.figure || null,
    hint: row.hint || null,
    explanation: row.explanation || null,
    canReveal: row.subject === '语文' && !!row.passage,
    isReview,
    value: Number(row.value) || DEFAULT_VALUE
  };
}

/**
 * 出题优先级：
 *   1. 当天到期错题（隔了 4 道）
 *   2. 额度快用完时，把当天所有没过的错题提前
 *   3. 跨天到期的错题
 *   4. 新题
 *   5. 没有新题但还有没过的错题 → 提前拉出来
 */
function nextQuestion(db, date, subject, grade, topicId) {
  const state = computeState(db, date);
  const status = subjectStatus(db, date, state, subject, grade);
  const seq = ensureSeq(db, date);

  // 只要还有一点额度就能再做一题，最后一道按整题分值发（允许超出上限几分）
  if (!state.unlimited && status.remaining <= 0) {
    const totalLeft = state.earnCap - state.earnedMinutes;
    return {
      done: true,
      reason: totalLeft <= 0 ? '今日总时长已经赚满了' : '这科今天的额度已经用完，换一科吧',
      status,
      state
    };
  }

  // 专项练习：只在这个知识点里出题，跳过错题队列和间隔复习
  if (topicId) {
    const row = db
      .prepare(
        `SELECT * FROM question WHERE subject = ? AND active = 1 AND topic_id = ?
           AND id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)
         ORDER BY RANDOM() LIMIT 1`
      )
      .get(subject, topicId, date);
    if (!row) {
      return { done: true, reason: '这个知识点今天的题练完了', status, state };
    }
    const token = issueToken({ questionId: row.id, subject, isReview: false, queueId: null, seq });
    return { question: withKnowledge(db, publicQuestion(row, token, false), row), status, state };
  }

  const dueSQL = `SELECT q.*, qq.id AS queue_id FROM quiz_queue qq     JOIN question q ON q.id = qq.question_id
     WHERE qq.date = ? AND qq.subject = ? AND qq.resolved = 0 AND qq.due_seq <= ?
     ORDER BY qq.due_seq LIMIT 1`;
  const anySQL = `SELECT q.*, qq.id AS queue_id FROM quiz_queue qq
     JOIN question q ON q.id = qq.question_id
     WHERE qq.date = ? AND qq.subject = ? AND qq.resolved = 0
     ORDER BY qq.due_seq LIMIT 1`;
  const spacedSQL = `SELECT q.* FROM question_state s
     JOIN question q ON q.id = s.question_id
     WHERE s.mastered = 0 AND s.next_due_date <= ? AND q.subject = ? AND q.active = 1
       AND q.id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)
     ORDER BY s.next_due_date LIMIT 1`;
  const term = currentTerm(db, date);
  const freshSQL = `SELECT * FROM question
     WHERE grade = ? AND subject = ? AND active = 1
       AND (term IS NULL OR term = ?)
       AND id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)
       AND id NOT IN (SELECT question_id FROM quiz_queue WHERE date = ? AND resolved = 0)
       AND id NOT IN (SELECT question_id FROM question_state WHERE mastered = 1)
       AND id NOT IN (SELECT question_id FROM question_state WHERE mastered = 0 AND next_due_date > ?)
     ORDER BY RANDOM() LIMIT 1`;

  const wrap = (r, withQueue) => (r ? { row: r, queueId: withQueue ? r.queue_id : null } : null);
  const getAny = () => wrap(db.prepare(anySQL).get(date, subject), true);
  const getDue = () => wrap(db.prepare(dueSQL).get(date, subject, seq), true);
  const getSpaced = () => wrap(db.prepare(spacedSQL).get(date, subject, date), false);
  const getFresh = () => {
    // 专项练习：只在这个知识点里出题（不受学期和掌握度限制）
    if (topicId) {
      const r = db
        .prepare(
          `SELECT * FROM question WHERE grade = ? AND subject = ? AND active = 1 AND topic_id = ?
             AND id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)
           ORDER BY RANDOM() LIMIT 1`
        )
        .get(grade, subject, topicId, date);
      return wrap(r, false);
    }
    return wrap(db.prepare(freshSQL).get(grade, subject, term, date, date, date), false);
  };

  // 上一道是不是旧题：用来做新旧交替，避免连着几道旧题
  const lastRow = db
    .prepare('SELECT is_review FROM quiz_log WHERE date = ? ORDER BY seq DESC LIMIT 1')
    .get(date);
  const lastIsReview = !!(lastRow && lastRow.is_review);

  let pick = null;
  const canReview = status.reviewsUsed < status.reviewCap;

  // 1) 额度快用完：先把当天没过的错题清掉，免得拖到没钱可发
  if (canReview && !state.unlimited && status.remaining <= LOW_QUOTA) pick = getAny();

  // 2) 正常顺序：上一题是旧题就换新题打散，否则旧题优先
  if (!pick) {
    const order = !canReview
      ? [getFresh]
      : lastIsReview
        ? [getFresh, getDue, getSpaced]
        : [getDue, getSpaced, getFresh];
    for (const fn of order) {
      pick = fn();
      if (pick) break;
    }
  }

  // 3) 兜底：没有新题了，就把当天剩下的错题拉出来（仍受旧题上限约束）
  if (!pick && canReview) pick = getAny();

  if (!pick) {
    return {
      done: true,
      reason: canReview
        ? '这个年级的题今天刷完了'
        : `今天的旧题复习到上限了（${status.reviewCap} 道），明天继续`,
      status,
      state
    };
  }

  const row = pick.row;
  const queueId = pick.queueId;
  const isReview = !!queueId || wasWrongBefore(db, row.id);
  const token = issueToken({ questionId: row.id, subject, isReview, queueId: queueId || null, seq });
  return { question: withKnowledge(db, publicQuestion(row, token, isReview), row), status, state };
}

function wasWrongBefore(db, questionId) {
  const st = db.prepare('SELECT 1 FROM question_state WHERE question_id = ?').get(questionId);
  return !!st;
}

function normalize(s) {
  return String(s == null ? '' : s)
    .replace(/[＞>]/g, '>')
    .replace(/[＜<]/g, '<')
    .replace(/＝/g, '=')
    // 保留 > < = 等比较符号（数学「在○里填>、<或=」的答案就是这些符号）
    .replace(/[\s，。、；：！？""''（）《》…—·,.;:!?"'()]/g, '')
    .trim();
}

/** 英语答案比对：忽略大小写、标点和多余空格 */
function normEn(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[.,!?;:'"’“”\-]/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function check(question, answer) {
  // 对话自由回答：答案里用 | 存了多种可接受写法
  if (question.type === 'dialogue_input') {
    const given = normEn(answer);
    if (!given) return false;
    return String(question.answer)
      .split('|')
      .map(normEn)
      .some((a) => a && (given === a || given.includes(a)));
  }

  if (question.options) {
    const idx = Number(answer);
    return Number.isInteger(idx) && idx === Number(question.answer);
  }
  // 文本题：answer 里可以用 | 分隔多个可接受的写法（如数学 "x=3|3"，语文近义词）
  // 英语文本题忽略大小写和标点（孩子打 good morning / Good morning 都算对）
  const given = normalize(answer);
  const rawGiven = String(answer == null ? '' : answer).trim();
  // 纯标点答案（如填「：」「；」）归一化后会变成空串，按原文直接比对
  if (!given) {
    return String(question.answer)
      .split('|')
      .some((a) => { const x = String(a).trim(); return x && x === rawGiven; });
  }
  const en = question.subject === '英语';
  const g = en ? normEn(given) : given;
  return String(question.answer)
    .split('|')
    .map((x) => (en ? normEn(x) : normalize(x)))
    .some((a) => a && (g === a || g === a.replace(/[。.]$/, '')));
}

function expectedText(question) {
  if (question.type === 'match') return '全部配对';
  if (question.type === 'dialogue_input' || question.type === 'short') return String(question.answer).split('|')[0];
  if (question.options) {
    const opts = JSON.parse(question.options);
    return opts[Number(question.answer)];
  }
  return question.answer;
}

async function submitAnswer(db, date, { token, answer, mistakes, peeked }) {
  const t = takeToken(token);
  if (!t) return { error: '这道题已经交过了，或者已经过期', code: 409 };

  const question = db.prepare('SELECT * FROM question WHERE id = ?').get(t.questionId);
  if (!question) return { error: '题目不存在', code: 404 };

  // 连线题：按配错次数判定，错 0~1 对算通过
  let correct =
    question.type === 'match'
      ? Number.isFinite(Number(mistakes)) && Number(mistakes) <= 1
      : check(question, answer);
  let gradedBy = 'local';
  let aiReason = '';
  let aiFallback = false;

  // 主观题（填空 / 简答 / 阅读回答）：本地没对上时，交给 AI 宽松判分
  if (!correct && question.type === 'short') {
    const key = normalize(answer).toLowerCase().slice(0, 300);
    const ref = String(question.answer || '').split('|')[0];
    const cached = db.prepare('SELECT correct, reason FROM ai_judge WHERE question_id = ? AND answer_key = ?').get(question.id, key);
    if (cached) {
      correct = !!cached.correct;
      gradedBy = 'ai';
      aiReason = cached.reason || '';
    } else if (ai.configured(db)) {
      const r = await ai.judge(db, {
        subject: question.subject,
        prompt: question.prompt,
        passage: question.passage || '',
        reference: ref,
        given: String(answer == null ? '' : answer)
      });
      if (r.ok) {
        correct = !!r.correct;
        gradedBy = 'ai';
        aiReason = r.reason || '';
        try {
          db.prepare('INSERT OR REPLACE INTO ai_judge (question_id, answer_key, correct, reason, at) VALUES (?, ?, ?, ?, ?)').run(
            question.id,
            key,
            correct ? 1 : 0,
            aiReason,
            new Date().toISOString()
          );
        } catch {
          /* 缓存失败不影响判分 */
        }
      } else {
        // 没配 Key / 断网 / 超时：就算本地判错，孩子能看到参考答案
        gradedBy = 'fallback';
        aiFallback = true;
      }
    } else {
      gradedBy = 'fallback';
      aiFallback = true;
    }
  }
  const seq = bumpSeq(db, date);
  const state = computeState(db, date);
  const now = new Date().toISOString();
  const prev = db.prepare('SELECT * FROM question_state WHERE question_id = ?').get(question.id);

  let granted = 0;
  const qValue = Math.max(1, Number(question.value) || DEFAULT_VALUE);

  if (correct) {
    // 发放时长：按题目分值发（阅读/应用题 5 分等）；看原文只拿一半；
    // 只要这科、今天还有一点额度，就按整题分值发，允许超出上限几分
    const status = subjectStatus(db, date, state, t.subject, question.grade);
    const want = peeked ? peekValue(qValue) : qValue;
    if (status.remaining > 0) granted = grantMinutes(db, date, want, { allowOvershoot: true }).granted;

    if (prev && !prev.mastered) {
      const streak = prev.streak + 1;
      if (streak >= MASTERY_STREAK) {
        db.prepare(
          'UPDATE question_state SET streak = ?, mastered = 1, next_due_date = NULL, updated_at = ? WHERE question_id = ?'
        ).run(streak, now, question.id);
      } else {
        db.prepare(
          'UPDATE question_state SET streak = ?, next_due_date = ?, updated_at = ? WHERE question_id = ?'
        ).run(streak, nextDueDate(db, date, streak), now, question.id);
      }
    }

    if (t.queueId) {
      db.prepare('UPDATE quiz_queue SET resolved = 1 WHERE id = ?').run(t.queueId);
    }
    db.prepare(
      'INSERT INTO quiz_log (date, subject, question_id, correct, is_review, granted, seq, at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)'
    ).run(date, t.subject, question.id, t.isReview ? 1 : 0, granted, seq, now);

    const m = db.prepare('SELECT streak, mastered FROM question_state WHERE question_id = ?').get(question.id);
    return {
      correct: true,
      expected: expectedText(question),
      gradedBy,
      aiReason,
      granted,
      isReview: !!t.isReview,
      streak: m ? m.streak : 0,
      mastered: m ? !!m.mastered : false,
      seq,
      state: computeState(db, date),
      status: subjectStatus(db, date, computeState(db, date), t.subject, question.grade)
    };
  }

  // 答错：连胜清零，记一次错题
  const wrongCount = (prev ? prev.wrong_count : 0) + 1;
  const dueTomorrow = nextDueDate(db, date, 0);
  if (prev) {
    db.prepare(
      'UPDATE question_state SET wrong_count = ?, streak = 0, mastered = 0, next_due_date = ?, updated_at = ? WHERE question_id = ?'
    ).run(wrongCount, dueTomorrow, now, question.id);
  } else {
    db.prepare(
      'INSERT INTO question_state (question_id, wrong_count, streak, mastered, next_due_date, updated_at) VALUES (?, 1, 0, 0, ?, ?)'
    ).run(question.id, dueTomorrow, now);
  }

  const wrongToday =
    db
      .prepare('SELECT COUNT(*) AS n FROM quiz_log WHERE date = ? AND question_id = ? AND correct = 0')
      .get(date, question.id).n + 1;

  if (wrongToday >= MAX_WRONG_PER_DAY) {
    // 这题今天连错三次，收工，放到后面几天
    if (t.queueId) db.prepare('UPDATE quiz_queue SET resolved = 1 WHERE id = ?').run(t.queueId);
  } else if (t.queueId) {
    db.prepare('UPDATE quiz_queue SET attempts = attempts + 1, due_seq = ? WHERE id = ?').run(
      seq + REVIEW_GAP,
      t.queueId
    );
  } else {
    db.prepare(
      'INSERT INTO quiz_queue (date, question_id, subject, due_seq, attempts, resolved) VALUES (?, ?, ?, ?, 1, 0)'
    ).run(date, question.id, t.subject, seq + REVIEW_GAP);
  }

  db.prepare(
    'INSERT INTO quiz_log (date, subject, question_id, correct, is_review, granted, seq, at) VALUES (?, ?, ?, 0, ?, 0, ?, ?)'
  ).run(date, t.subject, question.id, t.isReview ? 1 : 0, seq, now);

  const m = db.prepare('SELECT streak, mastered FROM question_state WHERE question_id = ?').get(question.id);
  return {
    correct: false,
    expected: expectedText(question),
    gradedBy: gradedBy === 'ai' ? 'ai' : aiFallback ? 'fallback' : 'local',
    aiReason,
    granted: 0,
    isReview: !!t.isReview,
    streak: m ? m.streak : 0,
    mastered: false,
    wrongToday,
    stopToday: wrongToday >= MAX_WRONG_PER_DAY,
    prereq: findPrereq(db, question.topic_id),
    seq,
    state: computeState(db, date),
    status: subjectStatus(db, date, computeState(db, date), t.subject, question.grade)
  };
}

/**
 * 追根因：这道题对应的知识点，它的前置知识点是什么？
 * 只返回"我们有题可练"的那个，优先低年级（更基础）。
 */
function findPrereq(db, topicId) {
  if (!topicId) return null;
  const row = db
    .prepare(
      `SELECT p.prereq AS id, p.reason, t.name, t.grade, t.term, t.subject,
              (SELECT COUNT(*) FROM question q WHERE q.topic_id = p.prereq AND q.active = 1) AS n
       FROM topic_prereq p
       JOIN topic t ON t.id = p.prereq
       WHERE p.topic = ? AND (p.strength IS NULL OR p.strength = 'hard')
       ORDER BY n DESC, t.grade ASC
       LIMIT 1`
    )
    .get(topicId);
  if (!row || !row.n) return null;
  return row;
}


/**
 * 能不能看原文：
 * - 古诗：从 poem 表取全文
 * - 课外短文：直接给 passage
 * - 课文正文：没收录，返回标题让界面提示翻书
 */
function revealText(db, questionId) {
  const q = db.prepare('SELECT passage FROM question WHERE id = ?').get(questionId);
  if (!q || !q.passage) return { ok: false, reason: 'none' };

  const m = /^《(.+?)》/.exec(q.passage);
  if (m) {
    const title = m[1];
    const poem = db.prepare('SELECT lines FROM poem WHERE title = ?').get(title);
    if (poem) return { ok: true, kind: 'poem', title, text: poem.lines };
    return { ok: false, kind: 'textbook', title, reason: 'textbook' };
  }

  return { ok: true, kind: 'passage', text: q.passage };
}

/** 答完题给一张"知识点"卡片：这是考什么、怎么理解 */
function findKnowledge(db, topicId) {
  if (!topicId) return null;
  const t = db.prepare('SELECT name, description FROM topic WHERE id = ?').get(topicId);
  if (!t) return null;
  const desc = String(t.description || '');
  const generic = /本课|基本要求|自己可以怎样做|正确做法|良好的|应该怎样做/;
  return { name: t.name, description: desc && !generic.test(desc) ? desc : '' };
}

/** 给题目挂上知识点说明（孩子点"知识点"按钮时看） */
function withKnowledge(db, q, row) {
  const k = findKnowledge(db, row.topic_id);
  if (k) q.knowledge = k;
  return q;
}
module.exports = {
  SUBJECTS,
  QUESTION_VALUE,
  MAX_WRONG_PER_DAY,
  MASTERY_STREAK,
  subjectStatus,
  allSubjectStatus,
  nextQuestion,
  submitAnswer,
  expectedText,
  revealText,
  currentTerm
};







