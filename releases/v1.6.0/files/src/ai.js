'use strict';

/**
 * AI 判分（语文主观题：填空、简答）。
 * Key 只存本机 data 数据库的 meta 表里，不写进代码、不进部署包。
 * 判分原则：宽松 —— 答到参考答案的主要意思 / 要点就算对。
 * 任何失败（没配 Key、断网、超时、返回不是 JSON）都返回 { ok:false }，
 * 由调用方降级成"显示参考答案对照"，不阻塞孩子做题。
 */

const DEFAULT_BASE = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-chat';
const TIMEOUT_MS = 15000;

function cfg(db) {
  const get = (k, d) => {
    const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k);
    return r && r.value != null && r.value !== '' ? r.value : d;
  };
  return {
    apiKey: get('ai_api_key', ''),
    baseUrl: get('ai_base_url', DEFAULT_BASE).replace(/\/+$/, ''),
    model: get('ai_model', DEFAULT_MODEL)
  };
}

function configured(db) {
  return !!cfg(db).apiKey;
}

function keyHint(key) {
  if (!key) return '';
  return key.slice(0, 5) + '***' + key.slice(-3);
}

function cleanJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

async function chat(db, messages, maxTokens = 80, timeoutMs = TIMEOUT_MS) {
  const c = cfg(db);
  if (!c.apiKey) return { ok: false, error: 'no_key' };
  try {
    const res = await fetch(c.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.apiKey },
      body: JSON.stringify({
        model: c.model,
        messages,
        temperature: 0,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: 'http_' + res.status + ' ' + body.slice(0, 120) };
    }
    const data = await res.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    return { ok: true, content: String(content || '') };
  } catch (e) {
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'network: ' + (e && e.message ? e.message : e) };
  }
}

/** 宽松判分：给定题目、参考答案、孩子的答案，返回 { ok, correct, reason } */
async function judge(db, { subject, prompt, passage, reference, given }) {
  const sys = [
    '你是一位小学语文老师，在判断孩子的填空题/简答题答案对不对。',
    '判分要宽松：',
    '1) 意思对、答到参考答案的主要意思或关键要点就算对，不要求和参考答案一字不差。',
    '2) 错别字、标点不同、语序不同、多写少写修饰词、同义替换，都算对。',
    '3) 只写了关键词但方向正确，算对。',
    '4) 答非所问、写的是另一个知识点、或者与参考答案明显矛盾，才算错。',
    '只输出 JSON，不要解释：{"correct": true 或 false, "reason": "不超过20字的原因"}'
  ].join('\n');
  const user = [
    subject ? '学科：' + subject : '',
    passage ? '阅读材料：\n' + String(passage).slice(0, 1200) : '',
    '题目：' + prompt,
    '参考答案：' + reference,
    '孩子答案：' + given
  ]
    .filter(Boolean)
    .join('\n');

  const r = await chat(db, [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ]);
  if (!r.ok) return { ok: false, error: r.error };
  const obj = cleanJson(r.content);
  if (!obj || typeof obj.correct !== 'boolean') return { ok: false, error: 'bad_response' };
  return { ok: true, correct: obj.correct === true, reason: String(obj.reason || '').slice(0, 60) };
}

/** 让 AI 识别进程可能是什么（家长端"AI 识别"按钮用） */
async function identifyProcesses(db, items) {
  const sys = [
    '你是 Windows 进程识别助手。给你一批正在运行的进程（进程名、窗口标题、路径、命令行、文件描述、公司名）。',
    '请判断哪些可能是游戏、游戏启动器、安卓模拟器，或与游戏相关的进程（反作弊、加速器等）。',
    '注意：浏览器、输入法、聊天软件、办公软件、系统组件、驱动工具不要列出来。',
    '对每个可疑进程给出：label（中文游戏/程序名，尽量具体，如"我的世界 Java 版"）、exe_name（建议的监控规则，能用 进程名|命令行关键字 就用这种写法，如 javaw.exe|minecraft；若只能靠窗口标题则写 title:关键字）、kind（game/launcher/emulator/anticheat 四选一）、confidence（0-1）、reason（不超过30字）。',
    '只输出 JSON 数组，不要解释： [{"index": 数字, "label": "", "exe_name": "", "kind": "", "confidence": 0.8, "reason": ""}]'
  ].join('\n');
  const r = await chat(
    db,
    [
      { role: 'system', content: sys },
      { role: 'user', content: JSON.stringify(items) }
    ],
    1500,
    60000
  );
  if (!r.ok) return { ok: false, error: r.error };
  let t = String(r.content || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const a = t.indexOf('[');
  const b = t.lastIndexOf(']');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try {
    const arr = JSON.parse(t);
    if (!Array.isArray(arr)) return { ok: false, error: 'bad_response' };
    return { ok: true, items: arr };
  } catch {
    return { ok: false, error: 'bad_response' };
  }
}

const QUESTION_TYPE_LABELS = {
  choice: '选择题',
  judge: '判断题',
  fill: '填空题',
  calc: '计算题',
  mental_math: '口算题',
  short: '解答题/简答题',
  reading: '阅读理解',
  text: '填空题（基础）',
  dialogue: '补全对话',
  dialogue_input: '情景问答',
  en_word: '英语单词',
  en_meaning: '英语词义',
  formula_choice: '公式选择',
  formula_text: '公式应用',
  grammar: '语法选择',
  idiom_choice: '成语选择',
  idiom_fill: '成语补全',
  match: '连线题',
  poem_fill: '古诗默写',
  word_choice: '字音字形选择',
  word_meaning: '词语理解'
};

/** 去掉空白与常见标点，只用来比意思是否相同 */
function normAns(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[\s，。、；：！？,.!?;:"'“”‘’()（）\[\]【】]/g, '')
    .trim();
}

/** 把 AI 写的答案（字母 / "B. 原文" / 选项原文）对到选项下标，对不上返回 -1 */
function mapChoice(options, ans) {
  if (!Array.isArray(options) || !options.length) return -1;
  if (typeof options[0] !== 'string') return -1;
  let t = String(ans == null ? '' : ans).trim();
  if (!t) return -1;
  t = t.replace(/^(?:正确答案|答案|选)\s*[：:]\s*/, '').trim();
  const m = t.match(/^[（(]?([A-H])[）).、:：]?\s*(.*)$/i);
  if (m) {
    const idx = m[1].toUpperCase().charCodeAt(0) - 65;
    const rest = String(m[2] || '').trim();
    if (!rest) return idx < options.length ? idx : -1;
    const restNorm = normAns(rest);
    const hit = options.findIndex((o) => normAns(o) === restNorm);
    if (hit >= 0) return hit;
    return idx < options.length ? idx : -1;
  }
  const n = normAns(t);
  return options.findIndex((o) => normAns(o) === n);
}

function parseOptionsSafe(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * 让 AI 独立重算一道题的答案（家长端"审题模式 → 存疑"用）。
 * 只返回建议，不写 question 表；采纳由家长手动点。
 */
async function solveQuestion(db, q) {
  const options = parseOptionsSafe(q.options);
  const typeLabel = QUESTION_TYPE_LABELS[q.type] || q.type || '题目';
  const letters = 'ABCDEFGH';
  let optLines = '';
  if (Array.isArray(options) && options.length) {
    optLines = options
      .map((o, i) => {
        if (typeof o === 'string') return letters[i] + '. ' + o;
        if (o && typeof o === 'object') return letters[i] + '. ' + Object.values(o).join(' — ');
        return letters[i] + '. ' + String(o);
      })
      .join('\n');
  }
  const sys = [
    '你是一位认真、严谨的小学老师，在帮家长核对题库里的标准答案是否正确。',
    '请独立把题做一遍：先自己得出答案，再给出简短解题依据。不要猜"题库大概想考什么"就随便附和。',
    '不同题型的回答格式：',
    '1) 有选项的题（选择、判断等）：answer 填"选项字母 + 选项原文"，例如 "B. 钢笔"。',
    '2) 计算题、口算题、填空题：answer 只填最终结果（填空题按空依次写，多个空用 / 隔开），不要写算式过程。',
    '3) 解答题、简答题、阅读理解：answer 写简洁的参考答案（要点齐全，不超过 80 字），不要写"略"。',
    '4) 连线题：answer 写出配对结果，用 ；隔开每一对。',
    '题目若本身有错误、条件不完整或明显歧义，请在 note 里直接指出。',
    '只输出 JSON，不要 markdown，不要多余解释：',
    '{"answer":"最终答案","explanation":"简短解题过程，不超过150字","confidence":0到1的小数,"note":"不超过25字，说明是否确定或题目是否有问题"}'
  ].join('\n');
  const user = [
    '年级：' + q.grade + ' 年级',
    '学科：' + q.subject,
    '题型：' + typeLabel,
    q.passage ? '阅读/背景材料：\n' + String(q.passage).slice(0, 1500) : '',
    '题目：\n' + String(q.prompt || '').slice(0, 1200),
    optLines ? '选项：\n' + optLines : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  const r = await chat(
    db,
    [
      { role: 'system', content: sys },
      { role: 'user', content: user }
    ],
    700,
    45000
  );
  if (!r.ok) return { ok: false, error: r.error };
  const obj = cleanJson(r.content);
  if (!obj || obj.answer == null || String(obj.answer).trim() === '') return { ok: false, error: 'bad_response' };
  const answer = String(obj.answer).trim().slice(0, 500);
  let confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) confidence = null;
  else confidence = Math.max(0, Math.min(1, confidence));
  return {
    ok: true,
    answer,
    explanation: String(obj.explanation || '').trim().slice(0, 600),
    confidence,
    note: String(obj.note || '').trim().slice(0, 80),
    mapped_index: mapChoice(options, answer)
  };
}

module.exports = { cfg, configured, keyHint, judge, chat, identifyProcesses, solveQuestion, mapChoice, normAns, QUESTION_TYPE_LABELS };
