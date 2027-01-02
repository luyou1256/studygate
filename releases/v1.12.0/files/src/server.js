'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const { todayStr, computeState, resolveDay } = require('./policy');
const { checkParentPassword, setParentPassword, DATA_DIR } = require('./db');
const quiz = require('./quiz');
const content = require('./content');
const enforcer = require('./enforcer');
const ai = require('./ai');
const github = require('./github');
const updater = require('./updater');
const { questionValue } = require('./scoring');
const { APP_VERSION, RELEASE_DATE, versionLabel } = require('./version');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

// 家长登录凭证：有效期 30 天，签名存在本机数据库里。
// 不用内存 Map：服务重启（包括更新重启）后浏览器里的登录态不会掉。
const TOKEN_TTL = 30 * 24 * 3600 * 1000;

// 学期：A 上册 / B 下册 / W 寒假衔接 / S 暑假衔接
const TERM_CODES = ['A', 'B', 'W', 'S'];
const TERM_LABEL = { A: '上册', B: '下册', W: '寒假衔接', S: '暑假衔接' };

function maskToken(t) {
  const s = String(t || '');
  if (!s) return '';
  return s.length <= 12 ? s.slice(0, 2) + '***' : s.slice(0, 7) + '…' + s.slice(-4);
}

function tokenSecret(db) {
  let row = db.prepare("SELECT value FROM meta WHERE key = 'parent_token_secret'").get();
  if (!row || !row.value) {
    const secret = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('parent_token_secret', ?)").run(secret);
    row = { value: secret };
  }
  return row.value;
}

function signToken(db, exp) {
  const body = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', tokenSecret(db)).update(body).digest('base64url');
  return body + '.' + sig;
}

function issueToken(db) {
  return signToken(db, Date.now() + TOKEN_TTL);
}

function validToken(db, t) {
  if (!t || !String(t).includes('.')) return false;
  const [body, sig] = String(t).split('.');
  const want = crypto.createHmac('sha256', tokenSecret(db)).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Number(payload.exp) > Date.now();
  } catch {
    return false;
  }
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

// ------------------------------------------------------------- 题库导入
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** 从表格文本里切行（Excel 复制过来是制表符分隔；也兼容逗号） */
function parseTabular(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => (l.includes('\t') ? l.split('\t') : l.split(',')).map((c) => String(c).trim()));
}

/** 一行 → 一道题；失败返回 { error } */
function rowToQuestion(row) {
  const cells = (row || []).map((c) => String(c == null ? '' : c).trim());
  let prompt = '';
  let opts = [];
  let answerCell = '';
  let value = 2;

  if (cells.length >= 6) {
    prompt = cells[0];
    opts = cells.slice(1, 5).filter(Boolean);
    answerCell = cells[5];
    if (cells[6]) value = Number(cells[6]) || 2;
  } else if (cells.length === 5) {
    prompt = cells[0];
    opts = cells.slice(1, 4).filter(Boolean);
    answerCell = cells[4];
  } else if (cells.length === 2) {
    prompt = cells[0];
    answerCell = cells[1];
  } else {
    return { error: '列数不对：填空要有「题干+答案」，选择要有「题干+A/B/C/D+答案」' };
  }

  if (!prompt) return { error: '题干是空的' };
  if (!answerCell) return { error: '答案是空的' };

  if (!opts.length) {
    return { question: { prompt, options: null, answer: answerCell, value } };
  }

  let idx = LETTERS.indexOf(answerCell.toUpperCase());
  if (idx < 0 || idx >= opts.length) idx = opts.indexOf(answerCell);
  if (idx < 0 || idx >= opts.length) {
    return { error: `答案「${answerCell}」既不是 A/B/C/D，也不是选项原文` };
  }
  return { question: { prompt, options: opts, answer: String(idx), value } };
}

// ------------------------------------------------------------- 审题
function parseQOptions(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function questionAnswerDisplay(row, options) {
  const opts = options === undefined ? parseQOptions(row.options) : options;
  if (Array.isArray(opts) && opts.length) {
    if (typeof opts[0] === 'string') {
      const idx = Number(row.answer);
      if (Number.isInteger(idx) && idx >= 0 && idx < opts.length) return LETTERS[idx] + '. ' + opts[idx];
      return String(row.answer);
    }
    return opts
      .map((o) => (o && typeof o === 'object' ? Object.values(o).join(' — ') : String(o)))
      .join('；');
  }
  const a = String(row.answer == null ? '' : row.answer);
  return a.includes('|') ? a.split('|').join(' 或 ') : a;
}

function aiViewFor(row, options) {
  const aiAns = String(row.ai_answer || '').trim();
  if (!aiAns) return { ai_display: '', ai_matches_current: null, ai_comparable: false };
  if (Array.isArray(options) && options.length && typeof options[0] === 'string') {
    const idx = ai.mapChoice(options, aiAns);
    if (idx < 0) return { ai_display: aiAns, ai_matches_current: null, ai_comparable: false };
    return { ai_display: LETTERS[idx] + '. ' + options[idx], ai_matches_current: idx === Number(row.answer), ai_comparable: true };
  }
  if (Array.isArray(options) && options.length && typeof options[0] !== 'string') {
    return { ai_display: aiAns, ai_matches_current: null, ai_comparable: false };
  }
  const cands = String(row.answer || '').split('|').map(ai.normAns).filter(Boolean);
  return { ai_display: aiAns, ai_matches_current: cands.includes(ai.normAns(aiAns)), ai_comparable: true };
}

function questionOut(row) {
  const options = parseQOptions(row.options);
  const aiView = aiViewFor(row, options);
  return {
    id: row.id,
    grade: row.grade,
    subject: row.subject,
    type: row.type,
    type_label: ai.QUESTION_TYPE_LABELS[row.type] || row.type,
    prompt: row.prompt,
    options,
    answer: row.answer,
    answer_display: questionAnswerDisplay(row, options),
    passage: row.passage || '',
    figure: row.figure || '',
    hint: row.hint || '',
    explanation: row.explanation || '',
    term: row.term || null,
    value: row.value,
    review_status: row.review_status || 'pending',
    ai_answer: row.ai_answer || '',
    ai_explanation: row.ai_explanation || '',
    ai_confidence: row.ai_confidence == null ? null : row.ai_confidence,
    ai_at: row.ai_at || '',
    reviewed_at: row.reviewed_at || '',
    ai_display: aiView.ai_display,
    ai_matches_current: aiView.ai_matches_current,
    ai_comparable: aiView.ai_comparable
  };
}

function getReviewQuestion(db, id) {
  return db
    .prepare(
      `SELECT q.*, r.status AS review_status, r.ai_answer, r.ai_explanation, r.ai_confidence, r.ai_at, r.reviewed_at
       FROM question q LEFT JOIN question_review r ON r.question_id = q.id WHERE q.id = ?`
    )
    .get(id);
}

/** 按 URL/请求里的 年级、科目、题型、关键词 拼 WHERE；skipType 用于统计"题型下拉" */
function buildQuestionWhere(src, skipType) {
  const get = (k) => {
    if (src && typeof src.searchParams !== 'undefined') return src.searchParams.get(k);
    return src ? src[k] : '';
  };
  const where = ['q.active = 1'];
  const args = [];
  const grade = Number(get('grade') || 0);
  const subject = String(get('subject') || '').trim();
  const type = String(get('type') || '').trim();
  const kw = String(get('q') || '').trim().slice(0, 60);
  if (Number.isInteger(grade) && grade >= 1 && grade <= 9) {
    where.push('q.grade = ?');
    args.push(grade);
  }
  if (subject) {
    where.push('q.subject = ?');
    args.push(subject);
  }
  if (!skipType && type) {
    where.push('q.type = ?');
    args.push(type);
  }
  if (kw) {
    where.push("q.prompt LIKE ? ESCAPE '\\'");
    args.push('%' + kw.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
  }
  return { where: where.join(' AND '), args };
}

function getQuestionMeta(db, src) {
  const { where, args } = buildQuestionWhere(src, false);
  const base = buildQuestionWhere(src, true);
  const counts = { all: 0, pending: 0, approved: 0, flagged: 0 };
  const stRows = db
    .prepare(
      `SELECT COALESCE(r.status, 'pending') AS st, COUNT(*) AS n
       FROM question q LEFT JOIN question_review r ON r.question_id = q.id
       WHERE ${where} GROUP BY st`
    )
    .all(...args);
  for (const r of stRows) {
    counts.all += r.n;
    if (counts[r.st] != null) counts[r.st] = r.n;
  }
  const types = db
    .prepare(
      `SELECT q.type AS type, COUNT(*) AS n
       FROM question q LEFT JOIN question_review r ON r.question_id = q.id
       WHERE ${base.where} GROUP BY q.type ORDER BY n DESC, q.type`
    )
    .all(...base.args)
    .map((t) => ({ type: t.type, label: ai.QUESTION_TYPE_LABELS[t.type] || t.type, n: t.n }));
  return { counts, types };
}

// ------------------------------------------------------------- 抄作文
function essayStatus(db, essayId) {
  const rows = db.prepare('SELECT status, feedback, submitted_at, reviewed_at, reward_date FROM essay_copy WHERE essay_id = ? ORDER BY id DESC').all(essayId);
  const done = rows.find((r) => r.status === 'approved');
  if (done) return { status: 'done', feedback: '', submittedAt: done.submitted_at, reviewedAt: done.reviewed_at };
  const pending = rows.find((r) => r.status === 'pending');
  if (pending) return { status: 'pending', feedback: '', submittedAt: pending.submitted_at };
  const rejected = rows.find((r) => r.status === 'rejected');
  if (rejected) return { status: 'rejected', feedback: rejected.feedback || '', submittedAt: rejected.submitted_at, reviewedAt: rejected.reviewed_at };
  return { status: 'todo', feedback: '' };
}

function parseEssay(row) {
  let paragraphs = [], notes = [], review = '';
  try { paragraphs = JSON.parse(row.paragraphs); } catch { /* ignore */ }
  try { notes = JSON.parse(row.notes); } catch { /* ignore */ }
  review = row.review || '';
  return {
    id: row.essay_id != null ? row.essay_id : row.id,
    grade: Number(row.grade) || 5,
    term: row.term === 'B' ? 'B' : 'A',
    unit: row.unit,
    unitTitle: row.unit_title || '',
    seq: row.seq,
    title: row.title,
    paragraphs,
    notes,
    review,
    minutes: row.minutes || 40,
    chars: paragraphs.join('').length
  };
}

// 孩子端与家长端共用的「立即更新」：下载校验后覆盖，必要时自动重启服务
async function applyUpdate(res, ctx) {
  const r = await updater.apply();
  if (!r.ok) {
    ctx.log('warn', '更新未完成：' + r.error);
    return json(res, 200, r);
  }
  ctx.log('info', '更新文件已写入：v' + r.previous + ' → v' + r.version + '，共 ' + r.count + ' 个文件' + (r.needRestart ? '，准备重启服务' : '，无需重启'));
  if (r.needRestart) {
    const will = await updater.scheduleRestart(2500);
    r.restarting = will;
    if (will) {
      setTimeout(() => {
        try {
          ctx.shutdownForRestart();
        } catch {
          process.exit(0);
        }
      }, 1200);
    }
  }
  return json(res, 200, r);
}

// ------------------------------------------------------------- 路由
async function handleApi(req, res, url, db, ctx) {
  const p = url.pathname;

  if (p === '/api/state' && req.method === 'GET') {
    return json(res, 200, {
      ...computeState(db, url.searchParams.get('date') || todayStr()),
      version: APP_VERSION,
      releaseDate: RELEASE_DATE,
      versionLabel: versionLabel()
    });
  }

  if (p === '/api/version' && req.method === 'GET') {
    return json(res, 200, { version: APP_VERSION, releaseDate: RELEASE_DATE, label: versionLabel() });
  }

  // 更新状态：孩子端轮询这个决定要不要弹"必须更新"遮罩（不联网，读缓存）
  if (p === '/api/update/status' && req.method === 'GET') {
    return json(res, 200, updater.status());
  }
  // 孩子端/家长端刷新检查（只查不改）
  if (p === '/api/update/check' && req.method === 'POST') {
    return json(res, 200, await updater.check({ force: true }));
  }
  // 孩子端可点「立即更新」：只覆盖程序文件，不碰 data，不需要家长登录
  if (p === '/api/update/apply' && req.method === 'POST') {
    return applyUpdate(res, ctx);
  }

  if (p === '/api/agent/ping' && req.method === 'POST') {
    if (ctx.markAgentPing) ctx.markAgentPing();
    return json(res, 200, { ok: true });
  }

  // 助手在用户会话里看到的窗口标题，服务用它识别模拟器里的游戏
  if (p === '/api/agent/windows' && req.method === 'POST') {
    if (ctx.markAgentPing) ctx.markAgentPing();
    const body = await readBody(req);
    if (ctx.markWindows) ctx.markWindows(body && body.windows);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/notices' && req.method === 'GET') {
    // head=1：只问"当前最新一条是几号"，助手启动时用它对齐，避免把历史提示重放一遍
    if (url.searchParams.get('head') === '1') {
      const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM notice').get();
      return json(res, 200, { maxId: row.maxId });
    }
    const since = Number(url.searchParams.get('since') || 0);
    const rows = db
      .prepare('SELECT id, at, level, text FROM notice WHERE id > ? ORDER BY id LIMIT 50')
      .all(since);
    const max = db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM notice').get().maxId;
    const lastId = rows.length ? rows[rows.length - 1].id : since;
    return json(res, 200, { notices: rows, maxId: max, more: lastId < max });
  }

  if (p === '/api/quiz/subjects' && req.method === 'GET') {
    const date = todayStr();
    const state = computeState(db, date);
    const grade = Number(ctx.getMeta('grade', '4'));
    const term = quiz.currentTerm(db, date, grade);
    const bridge = quiz.bridgePools(term, grade);
    const countPool = (g, t, s) =>
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM question WHERE grade = ? AND subject = ? AND active = 1 AND (term IS NULL OR term = ?)'
        )
        .get(g, s, t).n;
    const bankCounts = {};
    for (const s of quiz.SUBJECTS) {
      // 衔接模式：这科可出的题 = 温故池 + 知新池
      bankCounts[s] = bridge
        ? countPool(bridge.review.grade, bridge.review.term, s) + countPool(bridge.preview.grade, bridge.preview.term, s)
        : countPool(grade, term, s);
    }
    return json(res, 200, {
      term,
      termLabel: TERM_LABEL[term] || '上册',
      date,
      grade,
      childName: ctx.getMeta('child_name', ''),
      setupDone: ctx.getMeta('setup_done', '0') === '1',
      state,
      subjects: quiz.allSubjectStatus(db, date, state, grade),
      bankCounts,
      questionValue: quiz.QUESTION_VALUE
    });
  }

  if (p === '/api/quiz/reveal' && req.method === 'GET') {
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id)) return json(res, 400, { error: '题目不对' });
    return json(res, 200, quiz.revealText(db, id));
  }

  if (p === '/api/quiz/next' && req.method === 'GET') {
    const subject = url.searchParams.get('subject') || '语文';
    if (!quiz.SUBJECTS.includes(subject)) return json(res, 400, { error: '科目不对' });
    const grade = Number(ctx.getMeta('grade', '4'));
    const topicId = url.searchParams.get('topic') || null;
    const skip = String(url.searchParams.get('skip') || '')
      .split(',')
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0);
    return json(res, 200, quiz.nextQuestion(db, todayStr(), subject, grade, topicId, skip));
  }

  if (p === '/api/quiz/answer' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.token) return json(res, 400, { error: '缺少答题凭证，请刷新页面' });
    const r = await quiz.submitAnswer(db, todayStr(), {
      token: body.token,
      answer: body.answer,
      mistakes: body.mistakes,
      peeked: body.peeked
    });
    if (r.error) return json(res, r.code || 400, r.needAi ? { error: r.error, needAi: true } : { error: r.error });
    return json(res, 200, r);
  }

  // ---------------- 家长端 ----------------
  if (p === '/api/parent/login' && req.method === 'POST') {
    const body = await readBody(req);
    if (!checkParentPassword(db, String(body.password || ''))) {
      return json(res, 401, { error: '密码不对' });
    }
    return json(res, 200, { token: issueToken(db) });
  }

  const needAuth = p.startsWith('/api/parent/');
  if (needAuth && p !== '/api/parent/login') {
    const token = req.headers['x-parent-token'];
    if (!validToken(db, token)) return json(res, 401, { error: '未登录或登录已过期' });
  }

  // 家长端：检查更新 / 立即更新（下载校验后覆盖，必要时自动重启服务）
  if (p === '/api/parent/update/check' && req.method === 'POST') {
    const r = await updater.check({ force: true });
    ctx.log('info', r.ok ? '检查更新：当前 v' + r.current + '，最新 v' + r.latest + (r.hasUpdate ? '（有新版）' : '（已是最新）') : '检查更新失败：' + r.error);
    return json(res, 200, r);
  }
  if (p === '/api/parent/update/apply' && req.method === 'POST') {
    return applyUpdate(res, ctx);
  }

  if (p === '/api/parent/lan' && req.method === 'GET') {
    const port = (ctx && ctx.port) || Number(process.env.STUDYGATE_PORT || 8787);
    const hostname = os.hostname();
    const addrs = [];
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      for (const it of ifs[name] || []) {
        if (it.family === 'IPv4' && !it.internal) {
          addrs.push({ name, ip: it.address, url: 'http://' + it.address + ':' + port + '/parent' });
        }
      }
    }
    return json(res, 200, { hostname, port, addrs, mdnsUrl: 'http://' + hostname + '.local:' + port + '/parent' });
  }

  // ---------------- AI 配置（判分 / 识别进程） ----------------
  if (p === '/api/parent/ai' && req.method === 'GET') {
    const c = ai.cfg(db);
    return json(res, 200, { configured: !!c.apiKey, key_hint: ai.keyHint(c.apiKey), model: c.model, base_url: c.baseUrl });
  }

  if (p === '/api/parent/ai' && req.method === 'PUT') {
    const body = await readBody(req);
    if (body.api_key != null) {
      const k = String(body.api_key || '').trim();
      if (k && !/^[A-Za-z0-9_\-]{10,}$/.test(k)) return json(res, 400, { error: 'Key 格式不对，应是 sk- 开头的一串字符' });
      ctx.setMeta('ai_api_key', k);
    }
    if (body.base_url != null && String(body.base_url).trim()) ctx.setMeta('ai_base_url', String(body.base_url).trim());
    if (body.model != null && String(body.model).trim()) ctx.setMeta('ai_model', String(body.model).trim());
    const c = ai.cfg(db);
    const had = !!body.api_key && !!String(body.api_key).trim();
    if (had) ctx.log('info', 'AI 配置已更新');
    return json(res, 200, { ok: true, configured: !!c.apiKey, key_hint: ai.keyHint(c.apiKey) });
  }

  // ---------------- GitHub 上报 Token（可选，服务是 SYSTEM 读不到用户级 gh 登录） ----------------
  if (p === '/api/parent/github' && req.method === 'GET') {
    const t = ctx.getMeta('github_token', '');
    return json(res, 200, { configured: !!t, token_hint: maskToken(t) });
  }

  if (p === '/api/parent/github' && req.method === 'PUT') {
    const body = await readBody(req);
    const t = String(body.token || '').trim();
    if (t) {
      if (!/^[A-Za-z0-9_]{20,}$/.test(t)) {
        return json(res, 400, { error: 'Token 格式不对，应是 ghp_… 或 github_pat_… 开头的一串字符' });
      }
      let login = '';
      try {
        const r = await fetch('https://api.github.com/user', {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: 'Bearer ' + t,
            'User-Agent': 'StudyGate'
          },
          signal: AbortSignal.timeout(12000)
        });
        if (r.status === 401) return json(res, 400, { error: 'Token 无效或已过期（GitHub 返回 401）' });
        if (r.ok) {
          const d = await r.json().catch(() => ({}));
          login = d.login || '';
        }
      } catch {
        /* 网络暂时不通也先保存，等有网时上报再用 */
      }
      ctx.setMeta('github_token', t);
      ctx.log('info', 'GitHub 上报 Token 已更新' + (login ? '（' + login + '）' : ''));
      return json(res, 200, { ok: true, configured: true, token_hint: maskToken(t), login });
    }
    ctx.setMeta('github_token', '');
    ctx.log('info', 'GitHub 上报 Token 已清除');
    return json(res, 200, { ok: true, configured: false, token_hint: '' });
  }

  if (p === '/api/parent/overview' && req.method === 'GET') {
    // 中断提醒点过「关闭」后记下当时最大的记录 id，只显示比它新的
    const tamperAckId = Number(ctx.getMeta('tamper_ack_id', '0')) || 0;
    const ovGrade = Number(ctx.getMeta('grade', '4'));
    const ovToday = todayStr();
    const storedMode = ctx.getMeta('term_mode', '');
    // 老库里的 auto/空值折算成当前按日期的上册/下册；六年级不保留暑假衔接
    let ovMode = TERM_CODES.includes(storedMode) ? storedMode : quiz.autoTerm(ovToday);
    if (ovMode === 'S' && ovGrade >= 6) ovMode = quiz.autoTerm(ovToday);
    return json(res, 200, {
      grade: ovGrade,
      childName: ctx.getMeta('child_name', ''),
      setupDone: ctx.getMeta('setup_done', '0') === '1',
      policies: db.prepare('SELECT * FROM policy').all(),
      calendar: db.prepare('SELECT * FROM calendar_override ORDER BY start_date').all(),
      games: db.prepare('SELECT * FROM game ORDER BY id').all(),
      config: {
        grace_seconds: Number(ctx.getMeta('grace_seconds', '120')),
        logout_after_seconds: Number(ctx.getMeta('logout_after_seconds', '60')),
        spaced_intervals: ctx.getMeta('spaced_intervals', '1,3,30'),
        review_ratio: Number(ctx.getMeta('review_ratio', '33')),
        term_mode: ovMode
      },
      term: ovMode,
      termLabel: TERM_LABEL[ovMode] || '上册',
      today: computeState(db, todayStr()),
      recentTamper: db.prepare('SELECT * FROM tamper WHERE id > ? ORDER BY id DESC LIMIT 5').all(tamperAckId),
      tamperTotal: db.prepare('SELECT COUNT(*) AS n FROM tamper').get().n,
      diagnostics: ctx.getDiagnostics ? ctx.getDiagnostics() : null,
      pauseUntil: ctx.getMeta('pause_until', ''),
      enforce: ctx.enforce,
      elevated: enforcer.isElevated(),
      version: APP_VERSION,
      releaseDate: RELEASE_DATE,
      versionLabel: versionLabel()
    });
  }

  // 总览页一次性要的统计：周用量、题库、作文、今日答题。
  // 单独一个接口，首页只发一个请求，不会把 6 个接口串起来等
  if (p === '/api/parent/home' && req.method === 'GET') {
    const date = todayStr();
    const weekRows = db.prepare('SELECT * FROM daily ORDER BY date DESC LIMIT 7').all();
    const usedSec = weekRows.reduce((s, r) => s + (r.used_seconds || 0), 0);
    const earned = weekRows.reduce((s, r) => s + (r.earned_minutes || 0), 0);
    const bank = db.prepare('SELECT COUNT(*) AS n FROM question WHERE active = 1').get().n;
    const wrong = db.prepare('SELECT COUNT(*) AS n FROM question_state WHERE mastered = 0').get().n;
    const writing = db.prepare("SELECT COUNT(*) AS n FROM essay_copy WHERE status = 'pending'").get().n;
    const q = db
      .prepare(
        'SELECT COUNT(*) AS attempts, SUM(correct) AS correct, SUM(granted) AS granted FROM quiz_log WHERE date = ?'
      )
      .get(date);
    return json(res, 200, {
      week: {
        days: weekRows.length,
        usedMinutes: Math.round(usedSec / 60),
        earnedMinutes: earned,
        avgMinutes: weekRows.length ? Math.round(usedSec / 60 / weekRows.length) : 0
      },
      bank: { total: bank, wrongPending: wrong },
      writing: { pending: writing },
      quizToday: { attempts: q.attempts || 0, correct: q.correct || 0, granted: q.granted || 0 }
    });
  }

  if (p === '/api/parent/pause' && req.method === 'POST') {
    const body = await readBody(req);
    const minutes = Math.max(0, Math.min(1440, Number(body.minutes) || 0));
    const value = minutes === 0 ? 'manual' : new Date(Date.now() + minutes * 60000).toISOString();
    ctx.setMeta('pause_until', value);
    ctx.log('info', minutes === 0 ? '监控已暂停（手动恢复）' : `监控已暂停 ${minutes} 分钟`);
    return json(res, 200, { ok: true, pauseUntil: value });
  }

  if (p === '/api/parent/resume' && req.method === 'POST') {
    ctx.setMeta('pause_until', '');
    ctx.log('info', '监控已恢复');
    return json(res, 200, { ok: true });
  }

  // 家长端「立即关闭」：先看当前命中列表（只读），再决定关全部还是只关其中某几个
  if (p === '/api/parent/monitored-now' && req.method === 'GET') {
    if (!ctx.listMonitoredNow) return json(res, 500, { error: '当前版本不支持立即关闭，请先更新程序' });
    const r = await ctx.listMonitoredNow();
    if (!r.ok) return json(res, 500, r);
    return json(res, 200, r);
  }

  // 家长端「立即关闭」：只关当前命中的受监控游戏/软件/受监控网页的浏览器窗口，不等额度用完
  // body.pids 传数组 → 只关这几个；不传或空 → 关全部
  if (p === '/api/parent/close-now' && req.method === 'POST') {
    if (!ctx.closeMonitoredNow) return json(res, 500, { error: '当前版本不支持立即关闭，请先更新程序' });
    const body = await readBody(req);
    let pids = null;
    if (body && body.pids != null) {
      if (!Array.isArray(body.pids) || !body.pids.length) return json(res, 400, { error: '要关闭的对象不对' });
      pids = body.pids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (pids.length !== body.pids.length) return json(res, 400, { error: '要关闭的对象不对' });
    }
    const r = await ctx.closeMonitoredNow(pids);
    if (!r.ok) return json(res, 500, r);
    return json(res, 200, r);
  }

  if (p === '/api/parent/tamper' && req.method === 'GET') {
    const rows = db.prepare('SELECT * FROM tamper ORDER BY id DESC LIMIT 50').all();
    return json(res, 200, { events: rows });
  }

  // 关闭首页红条：记住当前最新一条已读，以后只有新的中断记录才会再显示
  if (p === '/api/parent/tamper/ack' && req.method === 'POST') {
    const max = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM tamper').get().id;
    ctx.setMeta('tamper_ack_id', String(max));
    return json(res, 200, { ok: true, ackId: max });
  }

  // 清空中断记录：首页红条和周报里的历史一起清掉
  if (p === '/api/parent/tamper/clear' && req.method === 'POST') {
    const n = db.prepare('DELETE FROM tamper').run().changes;
    ctx.setMeta('tamper_ack_id', '0');
    ctx.log('info', `家长清空了保护程序中断记录（${n} 条）`);
    return json(res, 200, { ok: true, cleared: n });
  }

  if (p === '/api/parent/config' && req.method === 'PUT') {
    const body = await readBody(req);
    if (body.logout_after_seconds != null) {
      const v = Math.min(3600, Math.max(0, Math.round(Number(body.logout_after_seconds))));
      ctx.setMeta('logout_after_seconds', String(v));
    }
    if (body.grace_seconds != null) {
      const v = Math.min(600, Math.max(0, Math.round(Number(body.grace_seconds))));
      ctx.setMeta('grace_seconds', String(v));
    }
    if (body.spaced_intervals != null) {
      const parts = String(body.spaced_intervals)
        .split(',')
        .map((x) => parseInt(x, 10))
        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365);
      if (parts.length !== 3) return json(res, 400, { error: '间隔要写三个数字，比如 1,3,30' });
      ctx.setMeta('spaced_intervals', parts.join(','));
    }
    if (body.review_ratio != null) {
      const v = Math.min(100, Math.max(0, Math.round(Number(body.review_ratio))));
      ctx.setMeta('review_ratio', String(v));
    }
    // 旧版页面可能还在发 exempt_users / exempt_admins：直接忽略，不再写入（功能已移除）
    if (body.term_mode != null) {
      const v = String(body.term_mode);
      if (!TERM_CODES.includes(v)) return json(res, 400, { error: '学期只能选 上册 / 下册 / 寒假衔接 / 暑假衔接' });
      if (v === 'S' && Number(ctx.getMeta('grade', '4')) >= 6) {
        return json(res, 400, { error: '六年级不做暑假衔接，请选上册或下册' });
      }
      ctx.setMeta('term_mode', v);
    }
    return json(res, 200, { ok: true });
  }

  // ---------------- 抄作文（孩子端） ----------------
  if (p === '/api/essays' && req.method === 'GET') {
    const grade = Number(ctx.getMeta('grade', '4'));
    const rows = db
      .prepare("SELECT id, grade, term, unit, unit_title, seq, title, paragraphs, notes, review, minutes FROM essay WHERE active = 1 AND grade = ? ORDER BY CASE WHEN term = 'B' THEN 1 ELSE 0 END, unit, seq, id")
      .all(grade);
    const copies = db.prepare('SELECT essay_id, status, feedback, submitted_at, reviewed_at FROM essay_copy ORDER BY id').all();
    const byEssay = new Map();
    for (const c of copies) {
      if (!byEssay.has(c.essay_id)) byEssay.set(c.essay_id, []);
      byEssay.get(c.essay_id).push(c);
    }
    const groups = [];
    let done = 0, pending = 0;
    for (const r of rows) {
      const list = byEssay.get(r.id) || [];
      let status = 'todo', feedback = '';
      const ok = list.find((c) => c.status === 'approved');
      const wait = list.find((c) => c.status === 'pending');
      const bad = [...list].reverse().find((c) => c.status === 'rejected');
      if (ok) { status = 'done'; done++; }
      else if (wait) { status = 'pending'; pending++; }
      else if (bad) { status = 'rejected'; feedback = bad.feedback || ''; }
      const e = parseEssay(r);
      let g = groups[groups.length - 1];
      if (!g || g.term !== e.term || g.unit !== e.unit) { g = { term: e.term, unit: e.unit, unitTitle: e.unitTitle, items: [] }; groups.push(g); }
      g.items.push({ id: e.id, seq: e.seq, title: e.title, chars: e.chars, minutes: e.minutes, status, feedback });
    }
    return json(res, 200, { grade, groups, total: rows.length, done, pending, minutes: 40 });
  }

  if (p.startsWith('/api/essays/') && p.endsWith('/submit') && req.method === 'POST') {
    const id = Number(p.split('/')[3]);
    const row = db.prepare('SELECT * FROM essay WHERE id = ? AND active = 1').get(id);
    if (!row) return json(res, 404, { error: '找不到这篇范文' });
    const st = essayStatus(db, id);
    if (st.status === 'done') return json(res, 400, { error: '这篇已经抄过了，换一篇吧' });
    if (st.status === 'pending') return json(res, 400, { error: '这篇已经交给家长了，等检查完再说' });
    const now = new Date().toISOString();
    const info = db
      .prepare("INSERT INTO essay_copy (essay_id, date, status, minutes, submitted_at) VALUES (?, ?, 'pending', ?, ?)")
      .run(id, todayStr(), row.minutes || 40, now);
    ctx.log('info', `抄作文提交：《${row.title}》`);
    return json(res, 200, { ok: true, id: Number(info.lastInsertRowid), minutes: row.minutes || 40 });
  }

  if (p.startsWith('/api/essays/') && req.method === 'GET') {
    const id = Number(p.split('/').pop());
    const row = db.prepare('SELECT * FROM essay WHERE id = ? AND active = 1').get(id);
    if (!row) return json(res, 404, { error: '找不到这篇范文' });
    const e = parseEssay(row);
    const st = essayStatus(db, id);
    return json(res, 200, { essay: e, status: st.status, feedback: st.feedback || '', submittedAt: st.submittedAt || null, reviewedAt: st.reviewedAt || null });
  }

  // ---------------- 抄作文（家长端审核） ----------------
  if (p === '/api/parent/essay-copies' && req.method === 'GET') {
    const status = url.searchParams.get('status') || 'pending';
    const rows = db
      .prepare(
        `SELECT c.id, c.essay_id, c.date, c.status, c.minutes, c.submitted_at, c.reviewed_at, c.reward_date, c.feedback,
                e.grade, e.term, e.unit, e.unit_title, e.seq, e.title, e.paragraphs, e.notes, e.review
         FROM essay_copy c JOIN essay e ON e.id = c.essay_id
         WHERE c.status = ? ORDER BY c.id DESC LIMIT 100`
      )
      .all(status);
    return json(res, 200, {
      rows: rows.map((r) => ({
        ...parseEssay(r),
        copyId: r.id,
        date: r.date,
        status: r.status,
        minutes: r.minutes,
        submittedAt: r.submitted_at,
        reviewedAt: r.reviewed_at,
        rewardDate: r.reward_date,
        feedback: r.feedback || ''
      }))
    });
  }

  if (p.startsWith('/api/parent/essay-copies/') && req.method === 'POST') {
    const id = Number(p.split('/').pop());
    const body = await readBody(req);
    const row = db
      .prepare('SELECT c.*, e.title FROM essay_copy c JOIN essay e ON e.id = c.essay_id WHERE c.id = ?')
      .get(id);
    if (!row) return json(res, 404, { error: '找不到这条记录' });
    if (row.status !== 'pending') return json(res, 400, { error: '这条已经处理过了' });

    const approve = body.action === 'approve';
    const feedback = String(body.feedback || '').slice(0, 500);
    const now = new Date().toISOString();

    if (approve) {
      // 奖励记在「审核通过当天」，不占答题额度（抄作文是单独奖励）
      const today = todayStr();
      computeState(db, today); // 确保 daily 行存在
      db.prepare('UPDATE daily SET earned_minutes = earned_minutes + ? WHERE date = ?').run(row.minutes || 40, today);
      db.prepare("UPDATE essay_copy SET status = 'approved', feedback = ?, reviewed_at = ?, reward_date = ? WHERE id = ?").run(
        feedback,
        now,
        today,
        id
      );
      try {
        db.prepare('INSERT INTO notice (at, level, text) VALUES (?, ?, ?)').run(
          now,
          'info',
          `抄作文《${row.title}》检查通过，获得 ${row.minutes || 40} 分钟`
        );
      } catch {
        /* 忽略 */
      }
      ctx.log('info', `抄作文通过：《${row.title}》（${row.minutes || 40} 分钟，记入 ${today}）`);
      return json(res, 200, { ok: true, status: 'approved', rewardDate: today });
    }

    db.prepare("UPDATE essay_copy SET status = 'rejected', feedback = ?, reviewed_at = ? WHERE id = ?").run(feedback, now, id);
    ctx.log('info', `抄作文退回：《${row.title}》${feedback ? '（' + feedback + '）' : ''}`);
    return json(res, 200, { ok: true, status: 'rejected' });
  }

  if (p === '/api/parent/questions/stats' && req.method === 'GET') {
    const rows = db
      .prepare(
        `SELECT grade, subject, COUNT(*) AS n,
                SUM(CASE WHEN options IS NULL THEN 1 ELSE 0 END) AS fills
         FROM question WHERE active = 1
         GROUP BY grade, subject ORDER BY grade, subject`
      )
      .all();
    return json(res, 200, { rows });
  }

  if (p === '/api/parent/questions/import' && req.method === 'POST') {
    const body = await readBody(req);
    const grade = Math.min(9, Math.max(1, Math.round(Number(body.grade) || 4)));
    const subject = String(body.subject || '语文').slice(0, 10);
    const list = Array.isArray(body.items) ? body.items : parseTabular(body.text);

    if (!list.length) return json(res, 400, { error: '没有可导入的内容' });

    const exists = db.prepare('SELECT 1 FROM question WHERE grade = ? AND subject = ? AND prompt = ? LIMIT 1');
    const ins = db.prepare(
      'INSERT INTO question (grade, subject, type, prompt, options, answer, value) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );

    let imported = 0;
    let skipped = 0;
    const errors = [];

    list.forEach((row, i) => {
      const r = rowToQuestion(Array.isArray(row) ? row : [row]);
      if (r.error) {
        errors.push({ line: i + 1, msg: r.error });
        return;
      }
      const q = r.question;
      if (exists.get(grade, subject, q.prompt)) {
        skipped += 1;
        return;
      }
      const type = q.options ? 'choice' : 'fill';
      const val = q.value && q.value !== 2 ? q.value : questionValue({ subject, type });
      ins.run(
        grade,
        subject,
        type,
        q.prompt,
        q.options ? JSON.stringify(q.options) : null,
        q.answer,
        val
      );
      imported += 1;
    });

    ctx.log('info', `题库导入：成功 ${imported}、重复跳过 ${skipped}、错误 ${errors.length}`);
    return json(res, 200, { imported, skipped, errors: errors.slice(0, 30), total: list.length });
  }

  // ---------------- 题库审题 ----------------
  if (p === '/api/parent/questions/list' && req.method === 'GET') {
    const meta = getQuestionMeta(db, url);
    const { where, args } = buildQuestionWhere(url, false);
    const size = Math.min(100, Math.max(10, Math.round(Number(url.searchParams.get('size') || 30))));
    const page = Math.max(1, Math.round(Number(url.searchParams.get('page') || 1)));
    const status = String(url.searchParams.get('status') || 'all');
    let w2 = where;
    const a2 = args.slice();
    if (status === 'pending' || status === 'approved' || status === 'flagged') {
      w2 += " AND COALESCE(r.status, 'pending') = ?";
      a2.push(status);
    }
    const total = status === 'all' ? meta.counts.all : meta.counts[status] || 0;
    const pages = Math.max(1, Math.ceil(total / size));
    const safePage = Math.min(page, pages);
    const rows = db
      .prepare(
        `SELECT q.*, r.status AS review_status, r.ai_answer, r.ai_explanation, r.ai_confidence, r.ai_at, r.reviewed_at
         FROM question q LEFT JOIN question_review r ON r.question_id = q.id
         WHERE ${w2} ORDER BY q.grade, q.subject, q.id LIMIT ? OFFSET ?`
      )
      .all(...a2, size, (safePage - 1) * size);
    return json(res, 200, {
      total,
      page: safePage,
      size,
      pages,
      counts: meta.counts,
      types: meta.types,
      rows: rows.map(questionOut)
    });
  }

  if (p === '/api/parent/questions/review-stats' && req.method === 'GET') {
    const meta = getQuestionMeta(db, url);
    return json(res, 200, meta);
  }

  if (p === '/api/parent/questions/random' && req.method === 'GET') {
    const meta = getQuestionMeta(db, url);
    const { where, args } = buildQuestionWhere(url, false);
    const row = db
      .prepare(
        `SELECT q.*, r.status AS review_status, r.ai_answer, r.ai_explanation, r.ai_confidence, r.ai_at, r.reviewed_at
         FROM question q LEFT JOIN question_review r ON r.question_id = q.id
         WHERE ${where} AND COALESCE(r.status, 'pending') <> 'approved'
         ORDER BY RANDOM() LIMIT 1`
      )
      .get(...args);
    if (!row) return json(res, 200, { done: true, counts: meta.counts });
    return json(res, 200, { done: false, question: questionOut(row), counts: meta.counts });
  }

  if (p === '/api/parent/questions/review-reset' && req.method === 'POST') {
    const body = await readBody(req);
    const { where, args } = buildQuestionWhere(body, false);
    const info = db
      .prepare(`DELETE FROM question_review WHERE question_id IN (SELECT q.id FROM question q WHERE ${where})`)
      .run(...args);
    ctx.log('info', `审题记录重置：${info.changes} 题（范围：${body.grade || '全部年级'} / ${body.subject || '全部科目'}）`);
    return json(res, 200, { ok: true, removed: info.changes });
  }

  const qAction = p.match(/^\/api\/parent\/questions\/(\d+)\/(review|ai-answer|ai-adopt)$/);
  if (qAction) {
    const id = Number(qAction[1]);
    const act = qAction[2];
    const row0 = db.prepare('SELECT * FROM question WHERE id = ? AND active = 1').get(id);
    if (!row0) return json(res, 404, { error: '题目不存在' });

    if (act === 'review' && req.method === 'POST') {
      const body = await readBody(req);
      const st = String(body.status || '');
      const now = new Date().toISOString();
      if (st === 'pending') {
        db.prepare('DELETE FROM question_review WHERE question_id = ?').run(id);
        return json(res, 200, { ok: true, status: 'pending' });
      }
      if (st !== 'approved' && st !== 'flagged') return json(res, 400, { error: '状态只能是 approved / flagged / pending' });
      db.prepare(
        `INSERT INTO question_review (question_id, status, reviewed_at) VALUES (?, ?, ?)
         ON CONFLICT(question_id) DO UPDATE SET status = excluded.status, reviewed_at = excluded.reviewed_at`
      ).run(id, st, now);
      if (st === 'flagged') ctx.log('info', `审题存疑 #${id}`);
      return json(res, 200, { ok: true, status: st });
    }

    if (act === 'ai-answer' && req.method === 'POST') {
      if (!ai.configured(db)) {
        return json(res, 200, { ok: false, error: 'no_key', message: '还没填 DeepSeek API Key，请到「设置 → AI 判分」里填写后再试' });
      }
      const r = await ai.solveQuestion(db, row0);
      if (!r.ok) {
        const msg =
          r.error === 'bad_response'
            ? 'AI 返回的内容格式不对，稍后再点一次「存疑」重试'
            : r.error === 'timeout'
              ? 'AI 想太久超时了，稍后再试一次'
              : 'AI 调用失败：' + r.error;
        return json(res, 200, { ok: false, error: r.error, message: msg });
      }
      const options = parseQOptions(row0.options);
      const hasStrOpts = Array.isArray(options) && options.length > 0 && typeof options[0] === 'string';
      const isObjOpts = Array.isArray(options) && options.length > 0 && typeof options[0] !== 'string';
      const mappedIndex = hasStrOpts ? r.mapped_index : null;
      let comparable = !isObjOpts;
      let matches = false;
      if (hasStrOpts) {
        if (mappedIndex == null || mappedIndex < 0) comparable = false;
        else matches = mappedIndex === Number(row0.answer);
      } else if (!isObjOpts) {
        const candidates = String(row0.answer || '')
          .split('|')
          .map(ai.normAns)
          .filter(Boolean);
        matches = candidates.includes(ai.normAns(r.answer));
      }
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO question_review (question_id, status, ai_answer, ai_explanation, ai_confidence, ai_at, reviewed_at)
         VALUES (?, 'flagged', ?, ?, ?, ?, ?)
         ON CONFLICT(question_id) DO UPDATE SET
           status = 'flagged', ai_answer = excluded.ai_answer, ai_explanation = excluded.ai_explanation,
           ai_confidence = excluded.ai_confidence, ai_at = excluded.ai_at, reviewed_at = excluded.reviewed_at`
      ).run(id, r.answer, r.explanation, r.confidence, now, now);
      const aiDisplay =
        hasStrOpts && mappedIndex != null && mappedIndex >= 0
          ? LETTERS[mappedIndex] + '. ' + options[mappedIndex]
          : r.answer;
      ctx.log('info', `AI 重算 #${id}：${matches ? '与现有答案一致' : '与现有答案不一致'}（${r.answer.slice(0, 40)}）`);
      return json(res, 200, {
        ok: true,
        ai_answer: r.answer,
        ai_display: aiDisplay,
        ai_explanation: r.explanation,
        ai_confidence: r.confidence,
        ai_note: r.note,
        ai_at: now,
        comparable,
        mapped_index: mappedIndex,
        matches_current: matches,
        ai_matches_current: matches,
        ai_comparable: comparable,
        current_display: questionAnswerDisplay(row0, options)
      });
    }

    if (act === 'ai-adopt' && req.method === 'POST') {
      const row = getReviewQuestion(db, id);
      const aiAns = String(row.ai_answer || '').trim();
      if (!aiAns) return json(res, 200, { ok: false, error: '这道题还没有 AI 重算结果' });
      const options = parseQOptions(row.options);
      if (Array.isArray(options) && options.length && typeof options[0] !== 'string') {
        return json(res, 200, { ok: false, error: '连线题不支持自动采纳，请点「编辑」手动改' });
      }
      let newAnswer = aiAns;
      if (Array.isArray(options) && options.length) {
        const idx = ai.mapChoice(options, aiAns);
        if (idx < 0) return json(res, 200, { ok: false, error: 'AI 答案和选项对不上，请点「编辑」手动改' });
        newAnswer = String(idx);
      } else {
        newAnswer = aiAns.slice(0, 800);
      }
      db.prepare('UPDATE question SET answer = ? WHERE id = ?').run(newAnswer, id);
      db.prepare('DELETE FROM ai_judge WHERE question_id = ?').run(id);
      db.prepare('DELETE FROM question_review WHERE question_id = ?').run(id);
      const fresh = getReviewQuestion(db, id);
      ctx.log('info', `采纳 AI 答案 #${id}：${questionAnswerDisplay(fresh, options).slice(0, 60)}，已改回未审`);
      return json(res, 200, { ok: true, status: 'pending', question: questionOut(fresh) });
    }
  }

  const qEdit = p.match(/^\/api\/parent\/questions\/(\d+)$/);
  if (qEdit && req.method === 'PUT') {
    const id = Number(qEdit[1]);
    const exist = db.prepare('SELECT * FROM question WHERE id = ? AND active = 1').get(id);
    if (!exist) return json(res, 404, { error: '题目不存在' });
    const body = await readBody(req);
    const prompt = String(body.prompt == null ? exist.prompt : body.prompt).trim();
    if (!prompt) return json(res, 400, { error: '题干不能为空' });
    if (prompt.length > 2000) return json(res, 400, { error: '题干太长了（最多 2000 字）' });

    let options = null;
    if (Array.isArray(body.options) && body.options.length) {
      const cleaned = body.options
        .map((x) => (typeof x === 'string' ? x.trim() : x))
        .filter((x) => (typeof x === 'string' ? x.length > 0 : !!x));
      if (cleaned.length > 8) return json(res, 400, { error: '选项最多 8 个' });
      if (cleaned.every((x) => typeof x === 'string') && cleaned.some((x) => x.length > 300)) {
        return json(res, 400, { error: '单个选项最多 300 字' });
      }
      options = cleaned;
    }
    let answer = String(body.answer == null ? '' : body.answer).trim();
    if (!answer) return json(res, 400, { error: '答案不能为空' });
    if (options && typeof options[0] === 'string') {
      const idx = ai.mapChoice(options, answer);
      if (idx < 0) return json(res, 400, { error: '答案和选项对不上：请填选项字母（A/B/C/D）或选项原文' });
      answer = String(idx);
    } else {
      answer = answer.slice(0, 800);
    }
    const hint = String(body.hint == null ? exist.hint || '' : body.hint).trim().slice(0, 500);
    const explanation = String(body.explanation == null ? exist.explanation || '' : body.explanation).trim().slice(0, 2000);
    const passage = String(body.passage == null ? exist.passage || '' : body.passage).trim().slice(0, 5000);
    const optionsJson = options ? JSON.stringify(options) : null;
    const now = new Date().toISOString();
    db.prepare('UPDATE question SET prompt = ?, options = ?, answer = ?, hint = ?, explanation = ?, passage = ? WHERE id = ?').run(
      prompt,
      optionsJson,
      answer,
      hint || null,
      explanation || null,
      passage || null,
      id
    );
    db.prepare('DELETE FROM ai_judge WHERE question_id = ?').run(id);
    // 按约定：编辑保存后直接标记为「已审」
    db.prepare(
      `INSERT INTO question_review (question_id, status, reviewed_at) VALUES (?, 'approved', ?)
       ON CONFLICT(question_id) DO UPDATE SET status = 'approved', reviewed_at = excluded.reviewed_at`
    ).run(id, now);
    const fresh = getReviewQuestion(db, id);
    ctx.log('info', `题库编辑 #${id} 并标记已审`);
    return json(res, 200, { ok: true, status: 'approved', question: questionOut(fresh) });
  }

  if (p === '/api/parent/identity' && req.method === 'PUT') {
    const body = await readBody(req);
    const name = String(body.child_name || '').trim().slice(0, 20);
    const grade = Math.min(9, Math.max(1, Math.round(Number(body.grade) || 4)));
    if (!name) return json(res, 400, { error: '给孩子起个名字，用来区分两台电脑' });
    const tm = body.term_mode == null ? '' : String(body.term_mode);
    if (tm && !TERM_CODES.includes(tm)) return json(res, 400, { error: '学期只能选 上册 / 下册 / 寒假衔接 / 暑假衔接' });
    if (tm === 'S' && grade >= 6) return json(res, 400, { error: '六年级不做暑假衔接，请选上册或下册' });
    ctx.setMeta('child_name', name);
    ctx.setMeta('grade', String(grade));
    ctx.setMeta('setup_done', '1');
    if (tm) ctx.setMeta('term_mode', tm);
    else if (grade >= 6 && ctx.getMeta('term_mode', '') === 'S') {
      // 年级改成六年级、原来选着暑假衔接：自动退回按日期的上册/下册
      ctx.setMeta('term_mode', quiz.autoTerm(todayStr()));
    }
    return json(res, 200, { ok: true, child_name: name, grade });
  }

  if (p === '/api/parent/export' && req.method === 'GET') {
    return json(res, 200, {
      app: 'StudyGate',
      version: 1,
      exported_at: new Date().toISOString(),
      policy: db.prepare('SELECT day_type, base_minutes, earn_cap, carryover_cap FROM policy').all(),
      calendar: db
        .prepare('SELECT start_date, end_date, override_type, base_minutes, note FROM calendar_override')
        .all(),
      games: db.prepare('SELECT label, exe_name, exe_path, kind, enabled FROM game').all(),
      config: {
        grace_seconds: Number(ctx.getMeta('grace_seconds', '120')),
        logout_after_seconds: Number(ctx.getMeta('logout_after_seconds', '60')),
        spaced_intervals: ctx.getMeta('spaced_intervals', '1,3,30'),
        review_ratio: Number(ctx.getMeta('review_ratio', '33'))
      }
    });
  }

  if (p === '/api/parent/import' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body || body.app !== 'StudyGate') return json(res, 400, { error: '不是有效的 StudyGate 配置文件' });

    if (Array.isArray(body.policy)) {
      const st = db.prepare('UPDATE policy SET base_minutes = ?, earn_cap = ?, carryover_cap = ? WHERE day_type = ?');
      for (const r of body.policy) {
        st.run(
          Math.max(0, Number(r.base_minutes) || 0),
          Math.max(0, Number(r.earn_cap) || 0),
          Math.max(0, Number(r.carryover_cap) || 0),
          r.day_type
        );
      }
    }

    if (Array.isArray(body.calendar)) {
      db.exec('DELETE FROM calendar_override');
      const ins = db.prepare(
        'INSERT INTO calendar_override (start_date, end_date, override_type, base_minutes, note) VALUES (?, ?, ?, ?, ?)'
      );
      for (const c of body.calendar) {
        if (!c.start_date || !c.end_date) continue;
        ins.run(c.start_date, c.end_date, c.override_type, c.base_minutes == null ? null : Number(c.base_minutes), c.note || '');
      }
    }

    if (Array.isArray(body.games)) {
      for (const g of body.games) {
        if (!g.label || !g.exe_name) continue;
        const row = db.prepare('SELECT id FROM game WHERE label = ?').get(g.label);
        if (row) {
          db.prepare('UPDATE game SET exe_name = ?, exe_path = ?, kind = ?, enabled = ? WHERE id = ?').run(
            g.exe_name,
            g.exe_path || null,
            g.kind || 'game',
            g.enabled ? 1 : 0,
            row.id
          );
        } else {
          db.prepare('INSERT INTO game (label, exe_name, exe_path, kind, enabled) VALUES (?, ?, ?, ?, ?)').run(
            g.label,
            g.exe_name,
            g.exe_path || null,
            g.kind || 'game',
            g.enabled ? 1 : 0
          );
        }
      }
    }

    if (body.config && typeof body.config === 'object') {
      const c = body.config;
      if (c.grace_seconds != null) ctx.setMeta('grace_seconds', String(Math.min(600, Math.max(0, Math.round(Number(c.grace_seconds))))));
      if (c.logout_after_seconds != null) ctx.setMeta('logout_after_seconds', String(Math.min(3600, Math.max(0, Math.round(Number(c.logout_after_seconds))))));
      if (c.spaced_intervals != null) ctx.setMeta('spaced_intervals', String(c.spaced_intervals).slice(0, 40));
      if (c.review_ratio != null) ctx.setMeta('review_ratio', String(Math.min(100, Math.max(0, Math.round(Number(c.review_ratio))))));
      // exempt_* 已移除：旧配置文件里带着也不导进来
    }

    // 注意：导入不改本机的孩子姓名和年级，两台电脑要各自设置
    return json(res, 200, { ok: true });
  }

  if (p === '/api/parent/policy' && req.method === 'PUT') {
    const body = await readBody(req);
    const stmt = db.prepare('UPDATE policy SET base_minutes = ?, earn_cap = ?, carryover_cap = ? WHERE day_type = ?');
    for (const type of ['weekday', 'weekend', 'holiday']) {
      const v = body[type];
      if (!v) continue;
      stmt.run(
        Math.max(0, Number(v.base_minutes) || 0),
        Math.max(0, Number(v.earn_cap) || 0),
        Math.max(0, Number(v.carryover_cap) || 0),
        type
      );
    }
    return json(res, 200, { ok: true });
  }

  if (p === '/api/parent/calendar' && req.method === 'POST') {
    const body = await readBody(req);
    const { start_date, end_date, override_type } = body;
    if (!start_date || !end_date || !/^\d{4}-\d{2}-\d{2}$/.test(start_date) || !/^\d{4}-\d{2}-\d{2}$/.test(end_date) || !['holiday', 'school_day', 'friday', 'weekend', 'free'].includes(override_type)) {
      return json(res, 400, { error: '参数不对' });
    }
    if (end_date < start_date) return json(res, 400, { error: '结束日期早于开始日期' });
    // 新范围覆盖旧记录：只切掉重叠的那一段，旧记录两边剩下的日期继续保留
    // （例如先设了整段寒假，再单独把某个周六设成补课，寒假其它日子不受影响）
    const shiftDate = (d, n) => {
      const [y, m, dd] = d.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
    };
    const base = body.base_minutes == null || body.base_minutes === '' ? null : Number(body.base_minutes);
    const note = body.note || '';
    const olds = db.prepare('SELECT * FROM calendar_override WHERE start_date <= ? AND end_date >= ?').all(end_date, start_date);
    const insert = db.prepare('INSERT INTO calendar_override (start_date, end_date, override_type, base_minutes, note) VALUES (?, ?, ?, ?, ?)');
    const del = db.prepare('DELETE FROM calendar_override WHERE id = ?');
    let id = null;
    db.exec('BEGIN');
    try {
      for (const o of olds) {
        if (o.start_date < start_date) insert.run(o.start_date, shiftDate(start_date, -1), o.override_type, o.base_minutes, o.note);
        if (o.end_date > end_date) insert.run(shiftDate(end_date, 1), o.end_date, o.override_type, o.base_minutes, o.note);
        del.run(o.id);
      }
      const info = insert.run(start_date, end_date, override_type, base, note);
      id = Number(info.lastInsertRowid);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return json(res, 200, { id });
  }

  if (p.startsWith('/api/parent/calendar/') && req.method === 'DELETE') {
    const id = Number(p.split('/').pop());
    db.prepare('DELETE FROM calendar_override WHERE id = ?').run(id);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/parent/games' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.exe_name) return json(res, 400, { error: '缺少进程名' });
    const info = db
      .prepare('INSERT INTO game (label, exe_name, exe_path, kind, enabled) VALUES (?, ?, ?, ?, 1)')
      .run(body.label || body.exe_name, body.exe_name, body.exe_path || null, ['game', 'app', 'emulator', 'launcher', 'site', 'ignore', 'anticheat'].includes(body.kind) ? body.kind : 'game');
    return json(res, 200, { id: Number(info.lastInsertRowid) });
  }

  if (p === '/api/parent/games/scan' && req.method === 'GET') {
    const procs = await enforcer.listProcesses();
    const seen = new Map();
    for (const pr of procs) {
      // 没有路径的多半是系统/驱动进程，列出来也没法当监控规则
      if (!pr.path) continue;
      let e = seen.get(pr.name);
      if (!e) {
        e = { name: pr.name, path: pr.path, pids: 0, titles: [], cmdlines: [], hasWindow: false };
        seen.set(pr.name, e);
      }
      e.pids++;
      if (pr.title && !e.titles.includes(pr.title)) {
        e.titles.push(pr.title);
        e.hasWindow = true;
      }
      if (pr.cmdline && e.cmdlines.length < 2 && !e.cmdlines.includes(pr.cmdline)) e.cmdlines.push(pr.cmdline);
    }
    const processes = [...seen.values()]
      .map((e) => ({
        name: e.name,
        path: e.path,
        pids: e.pids,
        hasWindow: e.hasWindow,
        title: e.titles[0] || '',
        titles: e.titles.slice(0, 4),
        cmdline: e.cmdlines[0] || '',
        cmdlines: e.cmdlines
      }))
      .sort((a, b) => Number(b.hasWindow) - Number(a.hasWindow) || a.name.localeCompare(b.name));
    const existing = db.prepare('SELECT id, label, exe_name, kind FROM game').all();
    return json(res, 200, { processes, existing, scannedAt: new Date().toISOString() });
  }

  // AI 识别可疑进程：返回 game/launcher/emulator/anticheat 候选
  if (p === '/api/parent/games/ai-identify' && req.method === 'POST') {
    if (!ai.configured(db)) {
      return json(res, 400, { error: '还没配置 AI Key，请先到「设置」里填写 DeepSeek API Key' });
    }
    const procs = await enforcer.listProcesses();
    const winDir = /^[a-z]:\\windows\\/i;
    const picked = new Map();
    for (const pr of procs) {
      if (!pr.path || winDir.test(pr.path)) continue;
      if (!pr.title && !pr.cmdline) continue;
      let e = picked.get(pr.name);
      if (!e) {
        e = { index: picked.size, name: pr.name, path: pr.path, title: '', cmdline: '' };
        picked.set(pr.name, e);
      }
      if (!e.title && pr.title) e.title = String(pr.title).slice(0, 60);
      if (!e.cmdline && pr.cmdline) e.cmdline = String(pr.cmdline).slice(0, 160);
    }
    // 有窗口标题的优先，最多 70 条，控制 token
    const items = [...picked.values()]
      .sort((a, b) => Number(!!b.title) - Number(!!a.title) || a.name.localeCompare(b.name))
      .slice(0, 70)
      .map((e, i) => ({ ...e, index: i }));
    const r = await ai.identifyProcesses(
      db,
      items.map((e) => ({
        index: e.index,
        name: e.name,
        title: e.title,
        cmdline: e.cmdline,
        dir: String(e.path).split(/[\\/]/).slice(-3, -1).join('/')
      }))
    );
    if (!r.ok) {
      const msg =
        r.error === 'network' ? 'AI 请求失败（网络或超时）' : r.error && r.error.startsWith('http_') ? 'AI 接口报错：' + r.error : 'AI 返回格式不对，请重试';
      return json(res, 502, { error: msg, detail: r.error });
    }
    const validKind = ['game', 'launcher', 'emulator', 'anticheat'];
    const out = [];
    for (const it of r.items || []) {
      const src = items.find((x) => Number(x.index) === Number(it.index)) || items[Number(it.index)];
      if (!src) continue;
      const rule = String(it.exe_name || '').trim().slice(0, 120);
      if (!rule) continue;
      // 规则里引用的进程名必须真实存在，防止 AI 编一个不存在的规则
      const base = rule.startsWith('title:') || rule.startsWith('path:') ? rule.slice(rule.indexOf(':') + 1) : rule.split('|')[0];
      const kind = validKind.includes(it.kind) ? it.kind : 'game';
      out.push({
        index: src.index,
        processName: src.name,
        processPath: src.path,
        processTitle: src.title,
        label: String(it.label || src.name).slice(0, 40),
        exe_name: rule,
        kind,
        confidence: Math.max(0, Math.min(1, Number(it.confidence) || 0)),
        reason: String(it.reason || '').slice(0, 60),
        baseRuleOk: !!(base && (base.toLowerCase() === src.name.toLowerCase() || rule.startsWith('title:') || rule.startsWith('path:')))
      });
    }
    out.sort((a, b) => b.confidence - a.confidence);
    return json(res, 200, { items: out, scanned: items.length });
  }

  // 上报监控规则：本机记一份 jsonl，同时到 GitHub 建 issue
  if (p === '/api/parent/games/report' && req.method === 'POST') {
    const body = await readBody(req);
    const exe_name = String(body.exe_name || '').trim().slice(0, 120);
    const label = String(body.label || exe_name).trim().slice(0, 60);
    if (!exe_name || !label) return json(res, 400, { error: '缺少规则或名称' });
    const kind = ['game', 'launcher', 'emulator', 'anticheat'].includes(body.kind) ? body.kind : 'game';
    const reason = String(body.reason || '').trim().slice(0, 300);
    const note = String(body.note || '').trim().slice(0, 500);
    const title = '[监控上报] ' + label + '（' + exe_name + '）';
    const md = [
      '### 程序名称',
      label,
      '',
      '### 建议监控规则',
      '规则：' + exe_name,
      '',
      '### 类型',
      kind,
      '',
      '### 识别依据 / 备注',
      reason || '（无）',
      note ? '\n' + note : '',
      '',
      '---',
      '- 来源：StudyGate 家长端「上报」按钮',
      '- 版本：' + versionLabel(),
      '- 时间：' + new Date().toISOString()
    ].join('\n');
    try {
      fs.appendFileSync(
        path.join(DATA_DIR, 'game-reports.jsonl'),
        JSON.stringify({ at: new Date().toISOString(), exe_name, label, kind, reason, note, source: body.source || 'manual' }) + '\n'
      );
    } catch {
      /* 本地记录失败不影响上报 */
    }
    const r = await github.createIssue(db, { title, body: md });
    if (r.ok) {
      ctx.log('info', '监控上报已提交 GitHub issue：' + label + '（' + exe_name + '）' + (r.url ? ' ' + r.url : ''));
      return json(res, 200, { ok: true, url: r.url, number: r.number, title, body: md });
    }
    ctx.log('warn', '监控上报失败：' + r.error);
    return json(res, 502, {
      ok: false,
      error: r.error,
      title,
      body: md,
      prefill_url: (r.fallback && r.fallback.prefillUrl) || github.prefillUrl(title, md)
    });
  }

  if (p.startsWith('/api/parent/games/') && req.method === 'DELETE') {
    const id = Number(p.split('/').pop());
    db.prepare('DELETE FROM game WHERE id = ?').run(id);
    return json(res, 200, { ok: true });
  }

  if (p.startsWith('/api/parent/games/') && req.method === 'PATCH') {
    const id = Number(p.split('/').pop());
    const body = await readBody(req);
    if (body.enabled != null) {
      db.prepare('UPDATE game SET enabled = ? WHERE id = ?').run(body.enabled ? 1 : 0, id);
    }
    // 允许把某一项改成"不计时"（白名单），孩子用的东西不该被算成娱乐
    if (body.kind != null) {
      const kind = String(body.kind);
      const allowed = ['game', 'app', 'emulator', 'launcher', 'site', 'ignore', 'anticheat'];
      if (!allowed.includes(kind)) return json(res, 400, { error: '类型不对' });
      db.prepare('UPDATE game SET kind = ? WHERE id = ?').run(kind, id);
    }
    return json(res, 200, { ok: true });
  }

  if (p === '/api/parent/grade' && req.method === 'PUT') {
    const body = await readBody(req);
    const g = Math.min(9, Math.max(1, Number(body.grade) || 4));
    ctx.setMeta('grade', String(g));
    return json(res, 200, { grade: g });
  }

  if (p === '/api/parent/password' && req.method === 'PUT') {
    const body = await readBody(req);
    if (String(body.password || '').length < 4) return json(res, 400, { error: '密码至少 4 位' });
    setParentPassword(db, String(body.password));
    return json(res, 200, { ok: true });
  }

  if (p === '/api/parent/report' && req.method === 'GET') {
    const days = Math.min(30, Number(url.searchParams.get('days')) || 7);
    const rows = db
      .prepare('SELECT * FROM daily ORDER BY date DESC LIMIT ?')
      .all(days)
      .map((r) => ({
        date: r.date,
        dayType: r.day_type,
        base: r.base_minutes,
        earned: r.earned_minutes,
        usedMinutes: Math.round(r.used_seconds / 60),
        carryIn: r.carry_in
      }));
    const tasks = db
      .prepare(
        `SELECT date, COUNT(*) AS attempts, SUM(correct) AS correct, SUM(granted) AS granted
         FROM quiz_log GROUP BY date ORDER BY date DESC LIMIT ?`
      )
      .all(days);

    // 今日分科目明细：能看出是不是只在刷某一科
    const todayDetail = db
      .prepare(
        `SELECT subject,
                COUNT(*) AS attempts,
                SUM(correct) AS correct,
                SUM(is_review) AS reviews,
                SUM(granted) AS granted
         FROM quiz_log WHERE date = ?
         GROUP BY subject`
      )
      .all(todayStr());

    const wrongPending = db
      .prepare('SELECT COUNT(*) AS n FROM question_state WHERE mastered = 0')
      .get().n;

    return json(res, 200, { days: rows, tasks, todayDetail, wrongPending });
  }

  if (p === '/api/parent/calendar/preview' && req.method === 'GET') {
    const d = url.searchParams.get('date') || todayStr();
    return json(res, 200, resolveDay(db, d));
  }

  return json(res, 404, { error: 'not found' });
}

function serveStatic(req, res, url) {
  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  if (rel === '/parent') rel = '/parent.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404');
  }
  const ext = path.extname(file);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

function createServer(db, ctx) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url, db, ctx);
      } else {
        serveStatic(req, res, url);
      }
    } catch (err) {
      ctx.log('error', `${req.method} ${url.pathname} -> ${err.message}`);
      json(res, 500, { error: err.message });
    }
  });
}

module.exports = { createServer };








