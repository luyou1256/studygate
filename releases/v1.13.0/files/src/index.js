'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openDb, DATA_DIR } = require('./db');
const { todayStr, computeState, addUsedSeconds } = require('./policy');
const { createServer } = require('./server');
const { nextWarning } = require('./warn');
const { detectGap, describeGap } = require('./tamper');
const enforcer = require('./enforcer');
const mdns = require('./mdns');
const updater = require('./updater');
const { APP_VERSION, versionLabel } = require('./version');

const args = new Set(process.argv.slice(2));
const ENFORCE = args.has('--enforce');
const SEED_ONLY = args.has('--seed-only');
const SELF_CHECK = args.has('--self-check');
const PORT = Number(process.env.STUDYGATE_PORT || 8787);
const HOST = process.env.STUDYGATE_HOST || '0.0.0.0';
const TICK_MS = Number(process.env.STUDYGATE_TICK_MS || 20000);

const db = openDb();

// 启动时检查上次是不是被强制中断的（正常关机 / 重启不算）
// 安装、修复脚本主动停服务前会写 data/restart.flag，启动看到它就不算中断
const RESTART_FLAG = path.join(DATA_DIR, 'restart.flag');
function takeRestartFlag() {
  try {
    const st = fs.statSync(RESTART_FLAG);
    fs.unlinkSync(RESTART_FLAG);
    // 标记太旧（超过 10 分钟）不算，避免脚本停完没启动、隔很久再开被当成正常重启
    return Date.now() - st.mtimeMs < 10 * 60 * 1000;
  } catch {
    return false;
  }
}

(function checkTamperOnBoot() {
  if (takeRestartFlag()) {
    try {
      db.prepare("DELETE FROM meta WHERE key = 'last_heartbeat'").run();
    } catch {
      /* 忽略 */
    }
    return;
  }
  const last = db.prepare("SELECT value FROM meta WHERE key = 'last_heartbeat'").get();
  const gap = detectGap(last ? last.value : null, Date.now(), 120000);
  if (!gap) return;

  const bootTime = enforcer.getLastBootTime();
  const lastMs = Date.parse(gap.lastSeen);

  // 上次心跳早于本次开机时间 → 中间关过机，不是被拆
  if (bootTime && lastMs < bootTime) return;
  // 隔了太久（超过 4 小时）也当作关机处理，避免误报
  if (gap.gapSeconds > 4 * 3600) return;

  try {
    db.prepare('INSERT INTO tamper (at, kind, detail) VALUES (?, ?, ?)').run(
      new Date().toISOString(),
      'stopped',
      `服务中断 ${describeGap(gap.gapSeconds)}`
    );
  } catch {
    /* 记录失败不影响启动 */
  }
})();

const meta = {
  get(key, fallback = null) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : fallback;
  },
  set(key, value) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
  }
};

const LOG_PATH = path.join(DATA_DIR, 'study-gate.log');

function log(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}`;
  console.log(line);
  try {
    db.prepare('INSERT INTO event_log (at, level, message) VALUES (?, ?, ?)').run(
      new Date().toISOString(),
      level,
      message
    );
  } catch {
    /* 日志失败不影响主流程 */
  }
  // 同时写文件：服务是隐藏运行的，出问题时这是唯一能看到的东西
  try {
    fs.appendFileSync(LOG_PATH, line + '\r\n');
    if (fs.statSync(LOG_PATH).size > 2 * 1024 * 1024) {
      // Windows 上 rename 覆盖已存在的文件会抛 EPERM/EACCES，
      // 必须先删旧的，否则到 2MB 就再也不轮转，日志一路涨
      const old = LOG_PATH + '.old';
      try {
        if (fs.existsSync(old)) fs.unlinkSync(old);
      } catch {
        /* 删不掉就让下面的 rename 失败，忽略 */
      }
      fs.renameSync(LOG_PATH, old);
    }
  } catch {
    /* 写不了文件也不影响运行 */
  }
}

/** 版本写进 meta：家长端「程序版本」和日志都用它，出问题先确认跑的是哪一版 */
function recordVersion() {
  try {
    const prev = db.prepare("SELECT value FROM meta WHERE key = 'app_version'").get();
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('app_version', ?)").run(APP_VERSION);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('app_version_at', ?)").run(
      new Date().toISOString()
    );
    if (!prev) log('info', `首次运行 ${versionLabel()}`);
    else if (prev.value !== APP_VERSION) log('info', `版本更新：v${prev.value} → ${versionLabel()}`);
  } catch {
    /* 版本记录失败不影响启动 */
  }
}

recordVersion();

/** 定期裁剪：服务可能连续跑几周，这两张表不给上限会一直涨 */
function pruneOldRows() {
  try {
    db.exec('DELETE FROM event_log WHERE id NOT IN (SELECT id FROM event_log ORDER BY id DESC LIMIT 5000)');
    db.exec('DELETE FROM notice WHERE id NOT IN (SELECT id FROM notice ORDER BY id DESC LIMIT 200)');
  } catch {
    /* 裁剪失败不影响巡检 */
  }
}

if (SEED_ONLY) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM task').get().n;
  console.log(`题库已就绪，共 ${n} 个任务。数据目录：${DATA_DIR}`);
  process.exit(0);
}

// 诊断信息：家长端能看到"当前谁登录、扫到了什么"
const diag = {
  currentUser: null,
  paused: false,
  lastScanAt: null,
  hits: [],
  monitored: 0
};

// 桌面提示助手的心跳（20 秒内算在线）
let agentPingAt = 0;
// 助手在用户会话里看到的窗口标题：pid -> title（SYSTEM 服务看不到用户桌面窗口）
let agentWindows = { at: 0, map: {} };
let overrunDate = '';
let stuckSince = 0;
let lastLogoffAt = 0;

const ctx = {
  enforce: ENFORCE,
  port: PORT,
  log,
  shutdownForRestart: () => shutdownForRestart(),
  getMeta: (k, d) => meta.get(k, d),
  setMeta: (k, v) => meta.set(k, v),
  markWindows: (list) => {
    const map = {};
    for (const w of list || []) {
      if (w && w.pid && w.title) map[String(w.pid)] = String(w.title);
    }
    agentWindows = { at: Date.now(), map };
  },
  // 返回 null 表示助手没数据；返回 {} 表示助手在线、但没有任何可见窗口。两者必须区分
  getWindows: () => (Date.now() - agentWindows.at < 30000 ? agentWindows.map : null),
  markAgentPing: () => {
    agentPingAt = Date.now();
  },
  agentOnline: () => Date.now() - agentPingAt < 20000,
  // 助手进程一般只是重启，3 分钟内还在就说明它马上会来取消息，
  // 这时再用 msg 弹一次，用户会同时看到"系统消息框 + 助手卡片"两个弹窗
  agentRecent: () => Date.now() - agentPingAt < 180000,
  getDiagnostics: () => ({
    ...diag,
    enforce: ENFORCE,
    elevated: safeElevated(),
    agentOnline: Date.now() - agentPingAt < 20000
  }),
  // 家长端「立即关闭」：看当前命中列表 / 关全部或只关指定的那几个（pid）
  closeMonitoredNow: (pids) => closeMonitoredNow(pids),
  listMonitoredNow: () => listMonitoredNow()
};

function safeElevated() {
  try {
    return enforcer.isElevated();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ 执行器
const blockedPaths = new Set();
let grace = { active: false, since: 0, notified: false };
let lastTick = Date.now();
let lastLogAt = 0;
let lastNoPathLogAt = 0;
// 服务启动时刻：开机自启的抖音/WeGame 托盘会在启动瞬间被扫到，
// 这时候不该弹"已开始计时"——孩子什么都没干
const BOOT_AT = Date.now();
let hostsBlocked = false;
let warned = new Set();
let warnDate = '';
let session = { active: false, lastSeen: 0 };

// 同一条提示的冷却：巡检每 20 秒一轮，没冷却的话"宽限期已用过"会一直弹
const NOTICE_COOLDOWN = 10 * 60 * 1000;
const lastNoticeAt = new Map();

/** 弹提示：有桌面助手就交给它（卡片 + 语音），否则退回系统消息 */
function notice(text, level = 'info') {
  const now = Date.now();
  if (now - (lastNoticeAt.get(text) || 0) < NOTICE_COOLDOWN) {
    log('info', `[提示·冷却中] ${text}`);
    return false;
  }
  lastNoticeAt.set(text, now);

  try {
    db.prepare('INSERT INTO notice (at, level, text) VALUES (?, ?, ?)').run(
      new Date().toISOString(),
      level,
      text
    );
  } catch {
    /* 写库失败不影响弹窗 */
  }

  if (ctx.agentOnline()) {
    log('info', `[提示·助手] ${text}`);
    return true;
  }

  // 助手刚重启（3 分钟内有过心跳）：等它来取，不要再用系统消息弹一遍
  if (ctx.agentRecent && ctx.agentRecent()) {
    log('info', `[提示·等助手取] ${text}`);
    return true;
  }

  const ok = enforcer.notify(text);
  log(ok ? 'info' : 'warn', ok ? `[提示·弹窗] ${text}` : `[提示未能弹出] ${text}`);
  return ok;
}

/** 结束进程 + 断网 + 屏蔽网站 */
function enforceNow(hits, sites, rules) {
  // 注意：绝不主动结束反作弊进程。终止反作弊会被判定为篡改客户端，有封号风险。
  // 反作弊保护的游戏关不掉时，走"断网 → 超时注销"这条安全路线。
  for (const h of hits) {
    if (h.game.kind === 'site') continue; // 网页版不杀浏览器，靠 hosts 拦
    const sent = enforcer.closeProcess(h.pid, (r) => {
      log('warn', `${h.name}(${h.pid}) ${r.forced ? '已强制结束' : r.graceful ? '已正常退出' : '结束失败'}`);
    });
    if (!sent) log('error', `无法结束 ${h.name}(${h.pid})`);
  }
  applyBlock(hits.filter((h) => h.game.kind !== 'site'), rules);
  syncHosts(true, sites);
}

function releaseAll() {
  if (blockedPaths.size === 0) return;
  for (const p of blockedPaths) enforcer.setFirewallBlock(p, false);
  log('info', `已解除 ${blockedPaths.size} 条防火墙阻断`);
  blockedPaths.clear();
}

/**
 * 家长端「立即关闭」（v1.11.0；v1.12.0 起可先看列表再单独关某一个）：
 * 不等额度用完、不看暂停状态，只处理"当前正在命中的受监控对象"——
 * 正在运行的受监控游戏/软件（game/app/emulator）进程，以及窗口标题命中受监控网站的浏览器窗口。
 * 不碰启动器、白名单（ignore）、反作弊进程，也不碰没在监控列表里的任何进程；
 * 不写防火墙、不改 hosts（不改变正常的计时/拦截状态），只结束进程。
 */
let manualCloseBusy = false;

/** 现扫一次，返回按 pid 去重后的命中列表：[{pid,name,kind,labels[]}] */
async function scanMonitoredHits() {
  const all = db.prepare('SELECT * FROM game WHERE enabled = 1').all();
  const sites = all.filter((g) => g.kind === 'site');
  const apps = all.filter(
    (g) => g.kind !== 'site' && g.kind !== 'launcher' && g.kind !== 'ignore' && g.kind !== 'anticheat'
  );
  const ignores = all.filter((g) => g.kind === 'ignore' || g.kind === 'anticheat');
  let procs;
  try {
    procs = await enforcer.listProcesses();
  } catch (err) {
    return { ok: false, error: '进程扫描失败：' + err.message };
  }
  // 和巡检一样：服务跑在 SYSTEM 会话，窗口标题以桌面助手上报的可见窗口为准
  const agentTitles = ctx.getWindows ? ctx.getWindows() : {};
  if (agentTitles) {
    for (const p of procs) p.title = agentTitles[String(p.pid)] || '';
  }
  const raw = [
    ...enforcer.findGameProcesses(procs, apps, ignores),
    ...enforcer.findSiteActivity(procs, sites)
  ];
  // 同一个进程被多条规则命中（如浏览器开了两个受监控网站）合并成一条
  const byPid = new Map();
  for (const h of raw) {
    let e = byPid.get(h.pid);
    if (!e) {
      e = { pid: h.pid, name: h.name, kind: h.game.kind, labels: [] };
      byPid.set(h.pid, e);
    }
    if (h.game.label && !e.labels.includes(h.game.label)) e.labels.push(h.game.label);
  }
  return { ok: true, hits: [...byPid.values()] };
}

function hitLabel(h) {
  return `${h.labels.join('、')}${h.kind === 'site' ? '（网页）' : ''}`;
}

/** 家长端点开按钮先看列表：当前正在命中的受监控对象（只读，不关任何东西） */
async function listMonitoredNow() {
  if (!enforcer.isWindows()) return { ok: false, error: '只有 Windows 版支持关闭程序' };
  const s = await scanMonitoredHits();
  if (!s.ok) return s;
  return {
    ok: true,
    items: s.hits.map((h) => ({ pid: h.pid, name: h.name, kind: h.kind, labels: h.labels, label: hitLabel(h) }))
  };
}

/**
 * pids 传数组：只关列表里这几个（不在当前命中里的 pid 一律忽略，关不到别的进程）；
 * pids 不传或传 null：关掉当前全部命中。勾选后对象已经自己退了 → items 空、stale:true。
 */
async function closeMonitoredNow(pids) {
  if (!enforcer.isWindows()) return { ok: false, error: '只有 Windows 版支持关闭程序' };
  if (manualCloseBusy) return { ok: true, busy: true, items: [] };
  manualCloseBusy = true;
  try {
    const s = await scanMonitoredHits();
    if (!s.ok) return s;
    let list = s.hits;
    if (Array.isArray(pids)) {
      const want = new Set(pids.map(Number).filter((n) => Number.isInteger(n)));
      list = list.filter((h) => want.has(Number(h.pid)));
      if (!list.length) {
        log('info', '家长端立即关闭：要关的对象已经不在运行');
        return { ok: true, items: [], stale: true };
      }
    }
    if (!list.length) {
      log('info', '家长端立即关闭：当前没有命中受监控的程序');
      return { ok: true, items: [] };
    }
    const items = await Promise.all(
      list.map(
        (h) =>
          new Promise((resolve) => {
            const base = { pid: h.pid, name: h.name, label: hitLabel(h), kind: h.kind };
            // 不管先礼（普通关闭请求）有没有发出去，都以回调为准：
            // 发不出普通请求时 8 秒后仍会强杀，提前当失败返回会误报「没关掉」
            enforcer.closeProcess(h.pid, (r) => {
              resolve({ ...base, ok: !!(r.graceful || r.forced), graceful: !!r.graceful, forced: !!r.forced });
            });
          })
      )
    );
    // 只在我方命中已不在时清空，下一轮巡检 20 秒内会重算
    diag.hits = [];
    const names = items.map((x) => x.label);
    const how = items.map((x) => (x.forced ? '已强制结束' : x.graceful ? '已正常退出' : '没关掉')).join('、');
    log('warn', `家长端立即关闭：${names.join('、')} → ${how}`);
    notice(`家长在家长端关闭了：${names.join('、')}`, 'block');
    return { ok: true, items };
  } finally {
    manualCloseBusy = false;
  }
}

/** 网站屏蔽：hosts 里把域名指到 0.0.0.0，比杀浏览器温和 */
function syncHosts(on, sites) {
  if (on === hostsBlocked) return;
  const domains = sites.flatMap((s) => enforcer.siteDomains(s));
  if (on && domains.length === 0) return;
  const ok = enforcer.applyHostsBlock(domains, on);
  hostsBlocked = on && ok;
  if (ok) {
    log(on ? 'info' : 'info', on ? `已屏蔽网站：${domains.join(', ')}` : '已解除网站屏蔽');
  } else {
    log('warn', on ? '网站屏蔽失败（多半是没有管理员权限）' : '解除网站屏蔽失败');
  }
}

function applyBlock(hits, rules) {
  for (const h of hits) {
    let p = h.path;
    if (!p) {
      // 反作弊保护的进程连路径都读不到，防火墙规则没法按程序加。
      // 但文件确实在磁盘上，按进程名反查安装位置就能加规则（三角洲的路径就是这么找回来的）
      p = enforcer.resolveExePath(h.name, rules);
      if (p) {
        h.path = p;
        log('info', `${h.name} 的路径不可见，按文件名找到：${p}`);
      }
    }
    if (!p) {
      if (Date.now() - lastNoPathLogAt > 300000) {
        lastNoPathLogAt = Date.now();
        log(
          'warn',
          `${h.name} 的路径不可见（反作弊保护），也找不到安装位置，无法按程序断网，只能靠注销兜底`
        );
      }
      continue;
    }
    if (blockedPaths.has(p)) continue;
    const ok = enforcer.setFirewallBlock(p, true);
    if (ok) {
      blockedPaths.add(p);
      log('info', `已阻断出站网络：${p}`);
    } else if (Date.now() - lastNoPathLogAt > 60000) {
      lastNoPathLogAt = Date.now();
      log('warn', `断网规则没加上（netsh 回查不到）：${p}`);
    }
  }
}

// 异步执行，避免 PowerShell 调用阻塞 HTTP 服务（会导致网页一直转圈）
let ticking = false;
function tick() {
  if (ticking) return;
  ticking = true;
  runTick()
    .catch((e) => log('error', `巡检异常：${e && e.message ? e.message : e}`))
    .finally(() => {
      ticking = false;
    });
}

async function runTick() {
  const now = Date.now();
  const elapsed = Math.min((now - lastTick) / 1000, (TICK_MS / 1000) * 3);
  lastTick = now;

  const date = todayStr();
  // 心跳：用于下次启动时判断"中途有没有被强行终止"
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_heartbeat', ?)").run(
    new Date().toISOString()
  );
  const state = computeState(db, date);
  const all = db.prepare('SELECT * FROM game WHERE enabled = 1').all();
  const sites = all.filter((g) => g.kind === 'site');
  // launcher（Steam / WeGame 启动器）不算"在玩"：
  // 它们常驻托盘，算进去的话开着不玩也会一直扣时间
  const apps = all.filter(
    (g) => g.kind !== 'site' && g.kind !== 'launcher' && g.kind !== 'ignore' && g.kind !== 'anticheat'
  );
  // ignore / anticheat 都不计时；anticheat 在执法时会被连带结束
  const ignores = all.filter((g) => g.kind === 'ignore' || g.kind === 'anticheat');
  const antiRules = all.filter((g) => g.kind === 'anticheat');

  // 家长暂停：自己用电脑时手动关掉，不扫描、不计时、不拦截
  const pauseRaw = meta.get('pause_until', '');
  let paused = false;
  if (pauseRaw === 'manual') {
    paused = true;
  } else if (pauseRaw) {
    const until = Date.parse(pauseRaw);
    if (Number.isFinite(until) && now < until) {
      paused = true;
    } else {
      meta.set('pause_until', '');
      log('info', '暂停时间到，已自动恢复监控');
    }
  }
  diag.paused = paused;

  if (paused) {
    grace = { active: false, since: 0, notified: false };
    releaseAll();
    syncHosts(false, sites);
    return;
  }

  // 当前登录账户只用于家长端显示。v1.1.0 起不再有账户豁免：
  // 大人自己用电脑请点家长端「暂停监控」，否则一样计时和拦截。
  const currentUser = await enforcer.getConsoleUser();
  diag.currentUser = currentUser;
  diag.monitored = sites.length + apps.length;

  if (state.unlimited) {
    grace = { active: false, since: 0, notified: false };
    releaseAll();
    syncHosts(false, sites);
    return;
  }

  // 网站不用等宽限：没额度就直接封，等孩子开了浏览器才封就已经晚了
  syncHosts(state.remainingSeconds <= 0, sites);

  if (!enforcer.isWindows()) return;

  let procs;
  try {
    procs = await enforcer.listProcesses();
  } catch (err) {
    log('warn', `进程扫描失败：${err.message}`);
    return;
  }

  // 服务跑在 SYSTEM 会话，读不到用户桌面的窗口标题；
  // 助手（登录用户里运行）每 2 秒上报"可见窗口"，这里以助手的为准
  const agentTitles = ctx.getWindows ? ctx.getWindows() : {};
  if (agentTitles) {
    for (const p of procs) {
      // 助手没报这个 pid，说明它没有可见窗口（比如关到托盘了），标题清空
      p.title = agentTitles[String(p.pid)] || '';
    }
  }

  const hits = [
    ...enforcer.findGameProcesses(procs, apps, ignores),
    ...enforcer.findSiteActivity(procs, sites)
  ];

  diag.lastScanAt = new Date().toISOString();
  diag.agentOnline = ctx.agentOnline();
  diag.windowCount = Object.keys(agentTitles || {}).length;
  // 把助手看到的窗口列出来，方便排查"为什么还在计时"
  diag.windows = procs
    .filter((x) => x.title)
    .slice(0, 12)
    .map((x) => ({ name: x.name, title: x.title }));
  diag.hits = hits.slice(0, 12).map((h) => ({
    name: h.name,
    pid: h.pid,
    label: h.game.label,
    kind: h.game.kind
  }));

  if (hits.length === 0) {
    session.active = false;
    grace = { active: false, since: 0, notified: false };
    stuckSince = 0;
    releaseAll();
    return;
  }

  // 60 秒没看到监控对象，就当成新开的一局
  const isNewSession = !session.active || now - session.lastSeen > 60000;
  session.active = true;
  session.lastSeen = now;
  if (date !== warnDate) {
    warned.clear();
    warnDate = date;
  }

  // 计时：只要监控对象在跑，就按墙钟累计
  addUsedSeconds(db, date, elapsed);
  const fresh = computeState(db, date);

  // 超时使用告警：用掉的比"基础+已赚+结转"还多 10 分钟以上，
  // 说明有程序没被识别出来（家长端能看到，日志里也留一条）
  let overrunJustNotified = false;
  if (!fresh.unlimited && fresh.usedSeconds > (fresh.totalSeconds || 0) + 600) {
    diag.overrunMinutes = Math.round((fresh.usedSeconds - fresh.totalSeconds) / 60);
    if (overrunDate !== date) {
      overrunDate = date;
      log('warn', `检测到超时使用 ${diag.overrunMinutes} 分钟，可能有程序没被识别`);
      overrunJustNotified = notice(
        `今天已经超出 ${diag.overrunMinutes} 分钟，检查一下是不是有没被识别的游戏`,
        'warn'
      );
    }
  } else if (overrunDate === date) {
    diag.overrunMinutes = 0;
  }

  // 冷启动就已经没时间：立刻提示、立刻拦，不给宽限。
  // 同一轮里"超时使用"已经弹过就不再弹第二条，否则会连出两个框。
  if (isNewSession && fresh.remainingSeconds <= 0) {
    if (!overrunJustNotified) notice('今天没有使用时间了。做几道题就能换时间。', 'block');
    if (ENFORCE) {
      enforceNow(hits, sites, all);
    } else {
      log('info', '[演练模式] 无剩余时间启动，本应立刻拦截');
    }
    grace = { active: false, since: 0, notified: false };
    return;
  }

  if (fresh.remainingSeconds > 0) {
    grace = { active: false, since: 0, notified: false };
    stuckSince = 0;
    releaseAll();
    const mins = Math.floor(fresh.remainingSeconds / 60);
    if (isNewSession) {
      nextWarning(mins, warned); // 先占掉高档位，免得下一轮又弹一次
      // 服务刚启动的 60 秒内只写日志：开机自启的抖音/WeGame 托盘会被扫到，
      // 孩子什么都没干就弹"已开始计时"会吓人
      if (now - BOOT_AT > 60000) notice(`已开始计时，今天还剩 ${mins} 分钟`, 'info');
    } else {
      const hit = nextWarning(mins, warned);
      if (hit != null) notice(`今天还能玩 ${hit} 分钟`, 'warn');
    }
    if (now - lastLogAt > 300000) {
      lastLogAt = now;
      log('info', `使用中：${hits.map((h) => h.name).join(', ')}，剩余 ${fresh.remainingMinutes} 分钟`);
    }
    return;
  }

  // 额度用完
  const graceSeconds = Number(meta.get('grace_seconds', '120'));
  if (!grace.active) {
    if (graceSeconds > 0 && meta.get('grace_used_date', '') === date) {
      // A 方案：宽限期一天只给一次。已经用过了就直接执法，不给重启续命的机会
      grace = { active: true, since: now - graceSeconds * 1000 - 1000, notified: true };
      notice('今天的宽限期已经用过了，这次直接关闭。做几道题就能换时间。', 'block');
      log('warn', '宽限期今天已用过，直接结束进程');
    } else {
      grace = { active: true, since: now, notified: false };
      if (graceSeconds > 0) meta.set('grace_used_date', date);
      log('warn', `今日时长已用完，进入 ${graceSeconds} 秒宽限期`);
    }
  }

  const remainGrace = Math.ceil((graceSeconds * 1000 - (now - grace.since)) / 1000);

  if (remainGrace > 0) {
    if (!grace.notified && remainGrace <= 60) {
      grace.notified = true;
      notice(`时间到了，${remainGrace} 秒后自动关闭。完成学习任务可以获得更多时间。`, 'block');
    }
    return;
  }

  if (!ENFORCE) {
    if (now - lastLogAt > 60000) {
      lastLogAt = now;
      log(
        'info',
        `[演练模式] 本应结束进程：${hits.filter((h) => h.game.kind !== 'site').map((h) => `${h.name}(${h.pid})`).join(', ') || '（无）'}；屏蔽网站：${sites.map((s) => s.label).join(', ') || '（无）'}`
      );
    }
    return;
  }

  enforceNow(hits, sites, all);
  grace = { active: false, since: 0, notified: false };

  // 有些游戏被反作弊保护，进程关不掉。断网已经做了，再不退就注销当前用户。
  // 注销是系统正常流程，反作弊不会当成篡改，没有封号风险。
  // 冷却 5 分钟：孩子注销后重新登录再开，照样被请出去（原来是"一天只注销一次"，等于给了后门）
  const logoutAfter = Number(meta.get('logout_after_seconds', '60'));
  const LOGOFF_COOLDOWN = 5 * 60 * 1000;
  if (logoutAfter > 0) {
    if (!stuckSince) {
      stuckSince = now;
      log('warn', `时间已用完但游戏仍在运行，${logoutAfter} 秒后注销当前用户`);
    } else if (now - stuckSince >= logoutAfter * 1000 && now - lastLogoffAt >= LOGOFF_COOLDOWN) {
      lastLogoffAt = now;
      const ok = enforcer.logoffConsole();
      log(ok ? 'warn' : 'error', ok ? '已注销当前用户，强制结束游戏' : '注销失败：找不到可注销的会话');
      // 失败就重置计时，别每 20 秒重试一次刷日志
      if (!ok) stuckSince = now;
    }
  } else {
    stuckSince = 0;
  }
}

// ------------------------------------------------------------------ 启动
const server = createServer(db, ctx);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用：可能已经有一个 StudyGate 在运行了。`);
    console.error('先关掉那个窗口（或换端口：set STUDYGATE_PORT=8788）。');
    process.exit(1);
  }
  console.error('服务启动失败：' + err.message);
  process.exit(1);
});

// 更新后重启：先解除阻断、清掉心跳，再退出；分离出去的 PowerShell 会重新拉起计划任务
function shutdownForRestart() {
  log('info', '更新完成，正在重启服务…');
  try { releaseAll(); } catch { /* ignore */ }
  try { enforcer.applyHostsBlock([], false); } catch { /* ignore */ }
  try { db.prepare("DELETE FROM meta WHERE key = 'last_heartbeat'").run(); } catch { /* ignore */ }
  const t = setTimeout(() => process.exit(0), 1500);
  t.unref();
  server.close(() => process.exit(0));
}

server.listen(PORT, HOST, () => {
  const elevated = enforcer.isElevated();
  // 局域网免记 IP：<主机名>.local:端口（失败不影响服务）
  try {
    mdns.start();
  } catch {
    /* 忽略 */
  }
  log('info', `StudyGate 已启动 http://127.0.0.1:${PORT}  (${ENFORCE ? '强制执行' : '演练模式'})`);
  log('info', `版本 ${versionLabel()}　管理员权限：${elevated ? '是' : '否'}　数据目录：${DATA_DIR}`);
  // 启动后查一次更新（不阻塞启动），之后每 6 小时一次；查不到就静默，不影响使用
  setTimeout(() => {
    updater
      .check({ force: false })
      .then((r) => {
        if (r.ok && r.hasUpdate) log('info', `发现新版本 v${r.latest}（当前 v${r.current}），请在家长端「设置」里点更新`);
      })
      .catch(() => {});
  }, 8000);
  setInterval(() => {
    updater.check({ force: false }).catch(() => {});
  }, 6 * 3600 * 1000);
  if (ENFORCE && !elevated) {
    log('warn', '当前不是管理员权限，防火墙规则和结束进程都会失败。请用管理员身份运行。');
  }
  if (!ENFORCE) {
    log('info', '演练模式：只记录不拦截。确认规则无误后加 --enforce 参数启动。');
  }
  // 清掉上次可能残留的网站屏蔽
  enforcer.applyHostsBlock([], false);
  hostsBlocked = false;
  // 同样清掉残留的断网规则：重启后 blockedPaths 是空的，
  // 旧规则会一直生效，游戏会永久连不上网
  try {
    const stale = enforcer.clearStaleFirewallRules();
    if (stale) log('info', `已清理上次残留的断网规则 ${stale} 条`);
  } catch {
    /* 清理失败不影响启动 */
  }
  if (SELF_CHECK) {
    fetch(`http://127.0.0.1:${PORT}/api/state`)
      .then((r) => r.json())
      .then((s) => {
        console.log(`自检通过：${s.date} ${s.dayLabel}，基础 ${s.baseMinutes} 分钟，剩余 ${s.remainingMinutes} 分钟`);
        releaseAll();
        process.exit(0);
      })
      .catch((e) => {
        console.error('自检失败：' + e.message);
        process.exit(1);
      });
  }
});

setInterval(tick, TICK_MS);
setTimeout(tick, 3000);
// 每 6 小时裁一次日志/通知表，服务连续跑几周也不会把库撑大
setInterval(pruneOldRows, 6 * 3600 * 1000);

process.on('SIGINT', () => {
  log('info', '收到退出信号，解除所有阻断');
  releaseAll();
  enforcer.applyHostsBlock([], false);
  // 正常退出：清掉心跳，下次启动就不会误报"被拆过"
  try {
    db.prepare("DELETE FROM meta WHERE key = 'last_heartbeat'").run();
  } catch {
    /* 忽略 */
  }
  server.close(() => process.exit(0));
});

process.on('uncaughtException', (err) => {
  log('error', `未捕获异常：${err.stack || err.message}`);
});










