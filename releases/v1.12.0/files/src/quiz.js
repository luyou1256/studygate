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

/** 按日期算的默认学期：9-12 月、1 月 = 上册，2-8 月 = 下册 */
function autoTerm(dateStr) {
  const m = new Date(dateStr + 'T00:00:00').getMonth() + 1;
  return m >= 9 || m === 1 ? 'A' : 'B';
}

/**
 * 当前学期：A 上册 / B 下册 / W 寒假衔接（上册→下册）/ S 暑假衔接（下册→下一年级上册）。
 * 家长端手选，不再有「自动」；老库里残留的 auto 或空值按日期算。
 * 六年级没有暑假衔接（没有七年级上册题库），选了 S 也退回按日期的上册/下册。
 */
function currentTerm(db, dateStr, grade) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'term_mode'").get();
  const mode = row ? row.value : '';
  if (mode === 'W') return 'W';
  if (mode === 'S') return Number(grade) >= 6 ? autoTerm(dateStr) : 'S';
  if (mode === 'A' || mode === 'B') return mode;
  return autoTerm(dateStr);
}

/** 衔接模式抽题的两个池子：温故（已学完的那册）和知新（下一册） */
function bridgePools(term, grade) {
  const g = Number(grade) || 4;
  if (term === 'W') return { review: { grade: g, term: 'A' }, preview: { grade: g, term: 'B' } };
  if (term === 'S') return { review: { grade: g, term: 'B' }, preview: { grade: g + 1, term: 'A' } };
  return null;
}

/** 今天这科在衔接模式下已经出了几道新题 */
function bridgePicks(db, date, subject) {
  const r = db.prepare('SELECT picks FROM bridge_pick WHERE date = ? AND subject = ?').get(date, subject);
  return r ? Number(r.picks) || 0 : 0;
}

function bumpBridgePicks(db, date, subject) {
  db.prepare(
    'INSERT INTO bridge_pick (date, subject, picks) VALUES (?, ?, 1) ON CONFLICT(date, subject) DO UPDATE SET picks = picks + 1'
  ).run(date, subject);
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
    value: Number(row.value) || DEFAULT_VALUE,
    needsAi: requiresAi(row)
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
function nextQuestion(db, date, subject, grade, topicId, skipIds) {
  const skips = (Array.isArray(skipIds) ? skipIds : [])
    .map((x) => Number(x))
    .filter((x) => Number.isInteger(x) && x > 0)
    .slice(0, 50);
  const skipQ = skips.length ? ` AND q.id NOT IN (${skips.join(',')})` : '';
  const skipP = skips.length ? ` AND id NOT IN (${skips.join(',')})` : '';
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
           AND id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)${skipP}
         ORDER BY RANDOM() LIMIT 1`
      )
      .get(subject, topicId, date);
    if (!row) {
      return { done: true, reason: '这个知识点今天的题练完了', status, state };
    }
    const token = issueToken({ questionId: row.id, subject, isReview: false, queueId: null, seq });
    return { question: withKnowledge(db, publicQuestion(row, token, false), row), status, state, aiConfigured: ai.configured(db) };
  }

  const dueSQL = `SELECT q.*, qq.id AS queue_id FROM quiz_queue qq     JOIN question q ON q.id = qq.question_id
     WHERE qq.date = ? AND qq.subject = ? AND qq.resolved = 0 AND qq.due_seq <= ?${skipQ}
     ORDER BY qq.due_seq LIMIT 1`;
  const anySQL = `SELECT q.*, qq.id AS queue_id FROM quiz_queue qq
     JOIN question q ON q.id = qq.question_id
     WHERE qq.date = ? AND qq.subject = ? AND qq.resolved = 0${skipQ}
     ORDER BY qq.due_seq LIMIT 1`;
  const spacedSQL = `SELECT q.* FROM question_state s
     JOIN question q ON q.id = s.question_id
     WHERE s.mastered = 0 AND s.next_due_date <= ? AND q.subject = ? AND q.active = 1
       AND q.id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)${skipQ}
     ORDER BY s.next_due_date LIMIT 1`;
  const term = currentTerm(db, date, grade);
  const bridge = bridgePools(term, grade);
  // 新题：指定年级 + 册次，排除今天已做、队列里、已掌握的
  const freshFrom = (g, t, hintOnly) => {
    const hintSql = hintOnly ? " AND hint IS NOT NULL AND hint <> ''" : '';
    const sql = `SELECT * FROM question
     WHERE grade = ? AND subject = ? AND active = 1
       AND (term IS NULL OR term = ?)${hintSql}
       AND id NOT IN (SELECT question_id FROM quiz_log WHERE date = ?)
       AND id NOT IN (SELECT question_id FROM quiz_queue WHERE date = ? AND resolved = 0)
       AND id NOT IN (SELECT question_id FROM question_state WHERE mastered = 1)
       AND id NOT IN (SELECT question_id FROM question_state WHERE mastered = 0 AND next_due_date > ?)${skipP}
     ORDER BY RANDOM() LIMIT 1`;
    return db.prepare(sql).get(g, subject, t, date, date, date);
  };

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
    if (bridge) {
      // 假期衔接：温故 3 : 知新 1，每 4 道里前 3 道温故、第 4 道知新
      const prev = bridgePicks(db, date, subject);
      const order = prev % 4 === 3 ? ['preview', 'review'] : ['review', 'preview'];
      for (const phase of order) {
        const pool = bridge[phase];
        // 优先挑带知识点提示的题（知新题先看提示再动笔）
        const r = freshFrom(pool.grade, pool.term, true) || freshFrom(pool.grade, pool.term, false);
        if (r) {
          bumpBridgePicks(db, date, subject);
          return wrap(r, false);
        }
      }
      return null;
    }
    return wrap(freshFrom(grade, term, false), false);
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
      needAi: skips.length > 0,
      reason: skips.length
        ? '剩下的题需要家长配置 AI 判分后才能做'
        : canReview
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
  return { question: withKnowledge(db, publicQuestion(row, token, isReview), row), status, state, aiConfigured: ai.configured(db) };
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

/** 英语缩写展开（don't → do not、I'm → I am 等），两种写法视为等价 */
function expandEn(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bshan't\b/g, 'shall not')
    .replace(/n't\b/g, ' not')
    .replace(/'re\b/g, ' are')
    .replace(/'ve\b/g, ' have')
    .replace(/'ll\b/g, ' will')
    .replace(/'m\b/g, ' am')
    .replace(/\blet's\b/g, 'let us')
    .replace(/\b(it|that|what|he|she|there|here|who|where|how)'s\b/g, '$1 is');
}

/** 英语答案比对：忽略大小写、标点和多余空格；缩写与全称算同一种写法 */
function normEn(s) {
  return expandEn(s)
    .replace(/[.,!?;:'"“”\-]/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/** 英语题是否明确要求注意大小写 / 标点（这些题从严比对） */
function isStrictEn(q) {
  const p = String(q.prompt || '');
  if (/首字母已给/.test(p)) return false;
  return /大小写|规范书写|正确写法|首字母大写|注意首字母|注意标点|标点/.test(p);
}

function normStrictEn(s) {
  return String(s == null ? '' : s)
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ');
}

function strictEnMatch(given, alt) {
  const g = normStrictEn(given);
  const a = normStrictEn(alt);
  if (!g || !a) return false;
  if (g === a) return true;
  // 正确答案本身没有句末标点时，孩子多打了句号/感叹号也算对
  if (!/[.!?]$/.test(a) && g.replace(/[.!?]+$/, '') === a) return true;
  return false;
}

/** 数学写法归一：全角运算符 → 半角，× 与 * 同义，÷ 与 / 同义，比值 ∶ 与 : 同义 */
function normMath(s) {
  return String(s == null ? '' : s)
    .replace(/＋/g, '+')
    .replace(/[－−–—]/g, '-')
    .replace(/[×✕✖·⋅]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[／]/g, '/')
    .replace(/＝/g, '=')
    .replace(/[．。]/g, '.')
    .replace(/％/g, '%')
    .replace(/[∶：]/g, ':')
    .replace(/[＞〉]/g, '>')
    .replace(/[＜〈]/g, '<')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/[、，,]/g, '')
    .replace(/\s+/g, '');
}

/** 孩子用键盘上的 x 表示乘号：只在数字/括号之间才当成乘号，避免误伤方程里的 x */
function starX(s) {
  return s.replace(/([\d)])[xX](?=[\d(])/g, '$1*');
}

/** 单位/量词后缀（去掉后再比数值，如 3元 认 3，90° 认 90） */
const UNIT_TAIL = /(?:平方厘米|平方分米|平方米|平方千米|立方厘米|立方分米|立方米|厘米|毫米|分米|千米|千克|毫升|分钟|小时|公顷|吨|米|克|升|秒|度|°|℃|元|角|分|天|年|月|日|岁|倍|个|只|条|本|页|人|棵|朵|辆|箱|袋|盒|支|把|张|块|件|套|组|排|层|次|头|匹|台|部|幅|首|篇|段|句|周|圈|格)$/;

const RAT = {
  add: (a, b) => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d }),
  mul: (a, b) => ({ n: a.n * b.n, d: a.d * b.d }),
  eq: (a, b) => a.n * b.d === b.n * a.d
};

function parseDec(str) {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(str).trim());
  if (!m || (!m[2] && !m[3])) return null;
  const neg = m[1] === '-';
  const intPart = m[2] || '0';
  const fracPart = m[3] || '';
  let n = BigInt(intPart + fracPart);
  if (neg) n = -n;
  return { n, d: 10n ** BigInt(fracPart.length) };
}

/** 把各种数值写法（整数、小数、分数、带分数、百分数、中文数字、几万）转成有理数 */
function parseNumeric(str) {
  const raw = String(str == null ? '' : str).trim();
  if (!raw) return null;
  const s = raw.replace(/\s+/g, '');
  let m;
  if ((m = /^([+-]?\d+(?:\.\d+)?)%$/.exec(s))) {
    const p = parseDec(m[1]);
    return p ? RAT.mul(p, { n: 1n, d: 100n }) : null;
  }
  if ((m = /^([+-]?\d+)又(\d+)\/(\d+)$/.exec(s))) {
    const w = parseDec(m[1]);
    const dd = BigInt(m[3]);
    if (!w || dd === 0n) return null;
    const frac = { n: BigInt(m[2]) * (w.n < 0n ? -1n : 1n), d: dd };
    return RAT.add(w, frac);
  }
  if ((m = /^([+-]?\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(raw))) {
    const w = parseDec(m[1]);
    const dd = BigInt(m[3]);
    if (!w || dd === 0n) return null;
    const frac = { n: BigInt(m[2]) * (w.n < 0n ? -1n : 1n), d: dd };
    return RAT.add(w, frac);
  }
  if ((m = /^([+-]?\d+)\/([+-]?\d+)$/.exec(s))) {
    const dd = BigInt(m[2]);
    if (dd === 0n) return null;
    return { n: BigInt(m[1]), d: dd };
  }
  if ((m = /^([+-]?(?:\d+\.?\d*|\.\d+))万$/.exec(s))) {
    const p = parseDec(m[1]);
    return p ? RAT.mul(p, { n: 10000n, d: 1n }) : null;
  }
  if ((m = /^([+-]?(?:\d+\.?\d*|\.\d+))$/.exec(s))) return parseDec(m[1]);
  if (/^[零〇一二三四五六七八九十百千万两]+$/.test(s)) {
    const v = cnToNum(s);
    return v == null ? null : { n: BigInt(v), d: 1n };
  }
  return null;
}

/** 中文数字转整数（支持 十/十二/二十/七十二/一百零五/十万 等常见写法） */
function cnToNum(s) {
  const digit = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const unit = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in digit) {
      num = digit[ch];
      seen = true;
    } else if (ch in unit) {
      const u = unit[ch];
      if (u === 10000) {
        section = (section + num) * u;
        total += section;
        section = 0;
        num = 0;
      } else {
        if (num === 0 && !seen && u === 10) num = 1;
        section += (num || 1) * u;
        num = 0;
      }
      seen = true;
    } else {
      return null;
    }
  }
  return total + section + num;
}

/** 金额写法：1元2角 → 1.2 元；1元2角3分 → 1.23 元 */
function parseCurrency(str) {
  const m = /^(\d+)元(?:(\d+)角)?(?:(\d+)分)?$/.exec(String(str == null ? '' : str).trim().replace(/\s+/g, ''));
  if (!m) return null;
  const fen = BigInt(m[1]) * 100n + BigInt(m[2] || 0) * 10n + BigInt(m[3] || 0);
  return { n: fen, d: 100n };
}

/** 竖式余数写法：9……3 / 9...3 / 9余3 视为同一种 */
function parseRemainder(str) {
  const m = /^(\d+(?:\.\d+)?)\s*(?:\.{2,}|…+|余)\s*(\d+(?:\.\d+)?)/.exec(String(str == null ? '' : str).trim());
  return m ? m[1] + '余' + m[2] : null;
}

function numVariants(str) {
  const out = [];
  const raw = String(str == null ? '' : str).trim();
  if (!raw) return out;
  const direct = parseNumeric(raw);
  if (direct) out.push(direct);
  const core = normMath(raw).replace(UNIT_TAIL, '');
  if (core && core !== normMath(raw)) {
    const p = parseNumeric(core);
    if (p) out.push(p);
  }
  const cur = parseCurrency(raw);
  if (cur) out.push(cur);
  return out;
}

/** 题目是否明确要求某种书写格式（此时不做分数/小数/百分数互认，避免把「用分数表示」写成小数也判对） */
function isFormatStrict(q) {
  const p = String(q.prompt || '');
  return /用分数表示|用小数表示|用百分数表示|化成|最简|约成|约分|写成|改写成|用带分数|填上合适.*单位|填上单位|用字母表示|列式|列方程|写出算式|比较大小|按顺序|从小到大|从大到小|保留.*位|精确到|省略.*尾数|取近似值/.test(p);
}

function mathAltMatch(alt, given, q) {
  const a = normMath(alt);
  const g = normMath(given);
  if (!g || !a) return false;
  if (a === g || starX(a) === starX(g)) return true;
  const ra = parseRemainder(alt);
  const rg = parseRemainder(given);
  if (ra && rg && ra === rg) return true;
  if (isFormatStrict(q)) return false;
  const na = numVariants(alt);
  const ng = numVariants(given);
  for (const x of na) for (const y of ng) if (RAT.eq(x, y)) return true;
  return false;
}

/** 单个备选答案 vs 孩子答案（不考虑多空拆分） */
function singleTextMatch(q, alt, given) {
  if (q.subject === '英语') {
    if (isStrictEn(q)) return strictEnMatch(given, alt);
    const a = normEn(alt);
    const g = normEn(given);
    return !!(a && g && (g === a || g === a.replace(/[。.]$/, '')));
  }
  const rawGiven = String(given == null ? '' : given).trim();
  if (q.subject === '数学') {
    if (mathAltMatch(alt, given, q)) return true;
  }
  const g = normalize(given);
  if (!g) {
    // 纯标点答案（如填「：」「；」）：归一化后是空串，按原文比对，全半角标点互认
    const mapPunct = (x) => String(x).trim().replace(/;/g, '；').replace(/,/g, '，').replace(/:/g, '：').replace(/\?/g, '？').replace(/!/g, '！');
    return !!rawGiven && mapPunct(rawGiven) === mapPunct(alt);
  }
  const a = normalize(alt);
  return !!(a && (g === a || g === a.replace(/[。.]$/, '')));
}

/** 找出题干里的空，返回每个空在题干中的位置（英语里相邻的「______ ______」算一个短语空） */
function blankSpans(prompt, mergeAdjacent) {
  const p = String(prompt || '');
  const re = /（\s*）|\(\s*\)|_{2,}|＿{2,}/g;
  const ms = [...p.matchAll(re)];
  const out = [];
  let cur = null;
  for (const m of ms) {
    const start = m.index;
    const end = start + m[0].length;
    if (cur && mergeAdjacent && /^[ \t]+$/.test(p.slice(cur.end, start))) {
      cur.end = end;
    } else {
      cur = { start, end };
      out.push(cur);
    }
  }
  return out;
}

/** 解析多空题的答案结构：能拆成「每空一组可接受答案」就拆，拆不了标记 ambiguous（交给 AI） */
function multiModel(q) {
  const spans = blankSpans(q.prompt, q.subject === '英语');
  const n = spans.length;
  if (n < 2) return { n, spans, groups: null, ambiguous: false };
  const raw = String(q.answer == null ? '' : q.answer).trim();
  if (/[；;]/.test(raw)) {
    const segs = raw
      .split(/[；;]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (segs.length === n) {
      const groups = segs.map((g) => g.split('|').map((x) => x.trim()).filter(Boolean));
      if (groups.every((g) => g.length)) return { n, spans, groups, ambiguous: false };
    }
  }
  const parts = raw.split('|').map((x) => x.trim()).filter(Boolean);
  if (parts.length === n) {
    const disq = /[+\-*=×÷<>()（）:∶\s]/;
    if (parts.every((p) => !disq.test(p))) {
      return { n, spans, groups: parts.map((p) => [p]), ambiguous: false };
    }
    // 答案本身是完整写法（如「6×4」「4:3」）：用两个空之间的符号拆开
    if (n === 2) {
      const gapRaw = String(q.prompt || '').slice(spans[0].end, spans[1].start).trim();
      if (gapRaw && gapRaw.length <= 3) {
        const splitAll = parts.map((p) => {
          const idx = p.indexOf(gapRaw);
          if (idx > 0 && idx + gapRaw.length < p.length && p.indexOf(gapRaw, idx + 1) === -1) {
            return [p.slice(0, idx).trim(), p.slice(idx + gapRaw.length).trim()];
          }
          return null;
        });
        if (splitAll.every((x) => x && x[0] && x[1])) {
          const groups = [0, 1].map((i) => [...new Set(splitAll.map((x) => x[i]))]);
          return { n, spans, groups, ambiguous: false };
        }
      }
    }
  }
  return { n, spans, groups: null, ambiguous: true };
}

function splitParts(given, n) {
  const s = String(given == null ? '' : given).trim();
  if (!s) return null;
  const parts = s
    .split(/[，,、；;|｜\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return parts.length === n ? parts : null;
}

function multiMatch(q, given, groups) {
  const n = groups.length;
  // 1) 按分隔符分成 n 份、逐空比对
  const parts = splitParts(given, n);
  if (parts) {
    let ok = true;
    for (let i = 0; i < n; i++) {
      if (!groups[i].some((alt) => singleTextMatch(q, alt, parts[i]))) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  // 2) 不带分隔符：把每空答案拼起来整体比（中文「竹叶梅花」、英语「inforest」）
  let combos = [''];
  for (const alts of groups) {
    const next = [];
    for (const c of combos) for (const a of alts) next.push(c + a);
    if (next.length > 400) return false;
    combos = next;
  }
  const stripAllPunct = (x) => normEn(x).replace(/[；，。、：！？]/g, '');
  const whole = stripAllPunct(given);
  const pnorm = (x) =>
    String(x == null ? '' : x)
      .replace(/\s+/g, '')
      .replace(/;/g, '；')
      .replace(/,/g, '，');
  if (!whole) {
    // 纯标点答案（如两个空都填分号）：归一化后是空串，按标点原文比
    const gp = pnorm(given);
    return !!gp && combos.some((c) => pnorm(c) === gp);
  }
  for (const c of combos) if (stripAllPunct(c) === whole) return true;
  // 数学多空允许每空数值等价：枚举每组按数值归一后的拼接（常见 2 空，组合很少）
  if (q.subject === '数学' && combos.length <= 64) {
    const normGroups = groups.map((alts) => alts.map((a) => normMath(a)));
    let combos2 = [''];
    for (const alts of normGroups) {
      const next = [];
      for (const c of combos2) for (const a of alts) next.push(c + a);
      combos2 = next;
    }
    const gn = normMath(given);
    if (combos2.includes(gn)) return true;
  }
  return false;
}

/**
 * 本地判题（不调 AI）。
 * 返回 true = 本地确认答对；false = 本地没对上（是否交给 AI 由 submitAnswer 决定）。
 */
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

  const q = question;
  const rawAns = String(q.answer == null ? '' : q.answer);

  // 英语题要求注意大小写/标点：从严比对
  if (q.subject === '英语' && isStrictEn(q)) {
    return rawAns.split('|').some((a) => strictEnMatch(answer, a));
  }

  const model = multiModel(q);
  if (model.n >= 2) {
    if (model.groups) return multiMatch(q, answer, model.groups);
    // 多空但答案结构拆不开（备选是把两个空一起写出来的整句）：只认带分隔符的整句备选，
    // 避免「只填一个空」也被判对；其它情况返回 false，交给 AI
    const whole = rawAns.split('|').filter((a) => /[、，,；;\s]/.test(a.trim()));
    if (whole.some((a) => singleTextMatch(q, a, answer))) return true;
    return false;
  }

  return rawAns.split('|').some((a) => singleTextMatch(q, a, answer));
}

/** 本地判不出来时，这题能不能交给 AI 宽松判 */
function needsAiJudge(question) {
  if (question.type === 'short') return true;
  if (question.options) return false;
  if (question.type === 'dialogue_input' || question.type === 'match') return false;
  const m = multiModel(question);
  if (m.n >= 2 && m.ambiguous) return true;
  return isOpenEnded(question);
}

/** 开放式作答（仿写、写词语、谈感受、长句问答等）：本地对不上时交给 AI 宽松判 */
function isOpenEnded(q) {
  if (q.type === 'short') return true;
  if (q.options) return false;
  const p = String(q.prompt || '');
  const a = String(q.answer || '');
  if (/答案不唯一|合理即可|言之有理|意思对即可|酌情|示例|^略$/.test(a)) return true;
  if (
    /照样子|仿写|仿照|写几个|再写|你还能|还可以|补充句子|把句子补充|把句子写|造句|任选|自选|举例|举一个例子|你的感受|体会|懂得|明白了|说明了|你认为|你觉得|为什么|说说|谈一谈|谈谈|描述|想象|意思是|指的是|比喻|形容/.test(
      p
    )
  ) {
    return true;
  }
  if (['语文', '科学', '道法'].includes(q.subject) && a.replace(/\|.*/, '').length >= 10) return true;
  if (q.subject === '英语' && a.replace(/\|.*/, '').trim().split(/\s+/).length >= 4) return true;
  return false;
}

/** 这道题是不是必须先有 AI 才能判（简答题、多空结构拆不开的题） */
function requiresAi(question) {
  if (question.type === 'short') return true;
  if (question.options) return false;
  if (question.type === 'dialogue_input' || question.type === 'match') return false;
  const m = multiModel(question);
  return !!(m.n >= 2 && m.ambiguous);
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
  const peekedToken = tokens.get(token);
  if (!peekedToken || Date.now() > peekedToken.expires) return { error: '这道题已经交过了，或者已经过期', code: 409 };
  const peekQ = db.prepare('SELECT * FROM question WHERE id = ?').get(peekedToken.questionId);
  if (!peekQ) return { error: '题目不存在', code: 404 };
  // 必须先 AI 判分的题（简答 / 多空拆不开的题），家长没配 AI 时不让作答
  if (requiresAi(peekQ) && !ai.configured(db)) {
    return { needAi: true, error: '这道题需要 AI 判分。请让家长在家长端「设置 → AI 配置」里填上 API Key，再来做这道题。', code: 428 };
  }
  const t = takeToken(token);
  if (!t) return { error: '这道题已经交过了，或者已经过期', code: 409 };

  const question = peekQ;

  // 连线题：按配错次数判定，错 0~1 对算通过
  let correct =
    question.type === 'match'
      ? Number.isFinite(Number(mistakes)) && Number(mistakes) <= 1
      : check(question, answer);
  let gradedBy = 'local';
  let aiReason = '';
  let aiFallback = false;

  // 主观题（简答 / 开放填空）：本地没对上时，交给 AI 宽松判分
  if (!correct && needsAiJudge(question)) {
    if (!ai.configured(db)) {
      // 开放题本地没对上、又没配 AI：不判错也不扣记录，把凭证放回去，提示家长先配 AI
      tokens.set(token, t);
      return { needAi: true, error: '这道题需要 AI 判分。请让家长在家长端「设置 → AI 配置」里填上 API Key，再来做这道题。', code: 428 };
    }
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
  currentTerm,
  autoTerm,
  bridgePools,
  _judge: { check, needsAiJudge, requiresAi, isOpenEnded, multiModel, normalize, normEn, normMath, compareRationals: RAT.eq, parseNumeric, cnToNum }
};







