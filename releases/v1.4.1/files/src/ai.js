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

module.exports = { cfg, configured, keyHint, judge, chat, identifyProcesses };
