'use strict';

const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs');

const execFileAsync = promisify(execFile);

const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const RULE_PREFIX = 'StudyGate-Block::';
const HOSTS_BEGIN = '# >>> StudyGate block begin';
const HOSTS_END = '# <<< StudyGate block end';

function run(file, args, timeout = 20000) {
  try {
    return execFileSync(file, args, {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    return '';
  }
}

function isWindows() {
  return process.platform === 'win32';
}

/** 当前进程是否有管理员权限 */
function isElevated() {
  if (!isWindows()) return false;
  try {
    execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * 读取所有进程（含完整路径、命令行、窗口标题）。
 * 一次 PowerShell 调用拿全，且是异步的 —— 不阻塞 HTTP 服务，避免网页转圈。
 */
async function listProcesses() {
  if (!isWindows()) return [];
  const script = [
    '$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8;',
    '$ErrorActionPreference="SilentlyContinue";',
    '$t=@{};',
    'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $t[[int]$_.Id]=$_.MainWindowTitle };',
    'Get-CimInstance Win32_Process | ForEach-Object {',
    '  [pscustomobject]@{ pid=$_.ProcessId; name=$_.Name; path=$_.ExecutablePath; cmd=$_.CommandLine; title=$t[[int]$_.ProcessId] }',
    '} | ConvertTo-Json -Compress -Depth 3'
  ].join(' ');

  let stdout = '';
  try {
    const res = await execFileAsync(PS, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 25000,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024
    });
    stdout = res.stdout;
  } catch {
    return [];
  }

  if (!stdout.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .filter((p) => p && p.name)
    .map((p) => ({
      pid: p.pid,
      name: p.name,
      path: p.path || '',
      cmdline: p.cmd || '',
      title: p.title || ''
    }));
}

/** 取各进程的窗口标题，用来识别"网页版抖音"这类没有独立进程的东西 */
function windowTitles() {
  const map = new Map();
  try {
    const out = execFileSync(
      PS,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8;',
        'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id)`t$($_.MainWindowTitle)" }'
      ],
      { encoding: 'utf8', timeout: 20000, windowsHide: true }
    );
    for (const line of out.split(/\r?\n/)) {
      const i = line.indexOf('\t');
      if (i <= 0) continue;
      map.set(Number(line.slice(0, i)), line.slice(i + 1));
    }
  } catch {
    /* 拿不到标题就算了 */
  }
  return map;
}

/**
 * exe_name 支持 "进程名|命令行关键字" 的写法，
 * 例如 javaw.exe|minecraft —— 避免把整个 Java 运行时都当成游戏。
 */
/**
 * 识别规则，支持三种写法（都用逗号分隔）：
 *   1. douyin.exe            进程名完全匹配
 *   2. emulator.exe|蛋仔     进程名匹配 + 命令行里含关键词（模拟器里跑的游戏）
 *   3. title:蛋仔派对         窗口标题含关键词（最通用，退游即失效）
 *   4. path:Tencent\应用宝    可执行文件路径含关键词
 */
function matchRule(proc, exeName) {
  const rule = String(exeName).trim();
  if (!rule) return false;

  if (rule.toLowerCase().startsWith('title:')) {
    const kw = rule.slice(6).trim().toLowerCase();
    return !!kw && String(proc.title || '').toLowerCase().includes(kw);
  }
  if (rule.toLowerCase().startsWith('path:')) {
    const kw = rule.slice(5).trim().toLowerCase();
    return !!kw && String(proc.path || '').toLowerCase().includes(kw);
  }
  // both:Androws.exe|蛋仔 —— 进程名和窗口标题都要对上。
  // 用来处理"模拟器常驻、但游戏已经关了"的情况：只要标题不是游戏，就不算在玩
  if (rule.toLowerCase().startsWith('both:')) {
    const body = rule.slice(5);
    const [n, t] = body.split('|');
    if (!n || !t || !proc.name) return false;
    return (
      proc.name.toLowerCase() === n.trim().toLowerCase() &&
      String(proc.title || '').toLowerCase().includes(t.trim().toLowerCase())
    );
  }

  const [name, hint] = rule.split('|');
  if (!proc.name || proc.name.toLowerCase() !== name.trim().toLowerCase()) return false;
  if (hint && !String(proc.cmdline || '').toLowerCase().includes(hint.trim().toLowerCase())) return false;
  return true;
}

/**
 * 找出"正在玩"的进程。
 * ignores：反作弊之类的常驻进程（kind = 'ignore'），即使落在游戏目录里也不算在玩。
 */
function findGameProcesses(procs, games, ignores) {
  const ignoreRules = [];
  for (const g of ignores || []) {
    if (!g.enabled) continue;
    for (const r of String(g.exe_name || '').split(',').map((s) => s.trim()).filter(Boolean)) {
      ignoreRules.push(r);
    }
  }
  const isIgnored = (p) => ignoreRules.some((r) => matchRule(p, r));

  const hits = [];
  for (const g of games) {
    if (!g.enabled) continue;
    if (g.kind === 'site') continue;
    // exe_name 支持逗号分隔多个进程名，例如 bilibili.exe,哔哩哔哩.exe
    const rules = String(g.exe_name || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const p of procs) {
      if (isIgnored(p)) continue;
      if (rules.some((r) => matchRule(p, r))) {
        hits.push({ ...p, game: g });
      }
    }
  }
  return hits;
}

// ---------------------------------------------------------------- 网站拦截
/** 网站行的 exe_name 存的是域名，逗号分隔 */
function siteDomains(site) {
  return String(site.exe_name || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** 用名称里括号/点号前面的部分做窗口标题关键字："抖音·网页版" -> "抖音" */
function siteKeyword(site) {
  return String(site.label || '')
    .split(/[（(·]/)[0]
    .trim();
}

// 「网页版」只认浏览器：不然客户端窗口标题里带"抖音"，会被当成网页版重复命中
const BROWSER_EXES = new Set([
  'chrome.exe',
  'msedge.exe',
  'firefox.exe',
  'iexplore.exe',
  '360se.exe',
  '360chrome.exe',
  '360se6.exe',
  'qqbrowser.exe',
  'sogouexplorer.exe',
  'ucbrowser.exe',
  'liebao.exe',
  '2345explorer.exe',
  'maxthon.exe',
  '115browser.exe',
  'opera.exe',
  'brave.exe',
  'vivaldi.exe'
]);

function matchSiteProc(proc, site) {
  if (!proc || !proc.title) return false;
  if (!BROWSER_EXES.has(String(proc.name || '').toLowerCase())) return false;
  const kw = siteKeyword(site);
  return !!kw && proc.title.includes(kw);
}

/** 网页版没有独立进程，只能靠窗口标题判断"正在看" */
function findSiteActivity(procs, sites) {
  const hits = [];
  for (const s of sites) {
    if (!s.enabled || s.kind !== 'site') continue;
    for (const p of procs) {
      if (matchSiteProc(p, s)) hits.push({ ...p, game: s });
    }
  }
  return hits;
}

const HOSTS_PATH = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');

function hostsBlockSection(domains) {
  const uniq = [...new Set(domains.map((d) => String(d).toLowerCase()).filter(Boolean))];
  if (!uniq.length) return '';
  return [HOSTS_BEGIN, ...uniq.map((d) => `0.0.0.0 ${d}`), HOSTS_END].join('\r\n');
}

function stripHostsSection(text) {
  const start = text.indexOf(HOSTS_BEGIN);
  if (start < 0) return text;
  const end = text.indexOf(HOSTS_END);
  if (end < 0) return text.slice(0, start);
  return text.slice(0, start) + text.slice(end + HOSTS_END.length);
}

/** 把域名指到 0.0.0.0，等于全网断供；解除时删掉自己那段 */
function applyHostsBlock(domains, on) {
  try {
    const original = fs.existsSync(HOSTS_PATH) ? fs.readFileSync(HOSTS_PATH, 'utf8') : '';
    const hadSection = original.includes(HOSTS_BEGIN);
    if (!on && !hadSection) return true; // 本来就没屏蔽，别去动 hosts

    let text = stripHostsSection(original).replace(/(\r?\n){3,}/g, '\r\n\r\n').trim();
    if (on) {
      const sec = hostsBlockSection(domains);
      if (sec) text = (text ? text + '\r\n\r\n' : '') + sec;
    }
    const next = text + '\r\n';
    if (next === original) return true;

    fs.writeFileSync(HOSTS_PATH, next, 'utf8');
    try {
      execFileSync('ipconfig', ['/flushdns'], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
    } catch {
      /* 刷新 DNS 失败不影响 */
    }
    return true;
  } catch {
    return false;
  }
}

function killTree(pid) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 15000
    });
    return true;
  } catch {
    return false;
  }
}

function ruleNameFor(exePath) {
  return RULE_PREFIX + path.basename(exePath).toLowerCase();
}

/**
 * 开启/关闭某个 exe 的出站阻断规则。
 * 返回 true 表示"规则确实在系统里"——加完要回查一次，
 * 否则加失败了也会返回成功，家长以为已经断网，实际什么都没发生。
 */
function setFirewallBlock(exePath, on) {
  if (!isWindows() || !exePath) return false;
  const name = ruleNameFor(exePath);
  run('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${name}`], 15000);
  if (!on) return true;
  run(
    'netsh',
    [
      'advfirewall', 'firewall', 'add', 'rule',
      `name=${name}`,
      'dir=out',
      `program=${exePath}`,
      'action=block',
      'enable=yes',
      'profile=any'
    ],
    15000
  );
  // 回查：不存在时 netsh 会输出"没有与指定标准相符的规则"，run() 拿到的是那段文字
  const check = run('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`], 10000);
  return !!(check && check.includes(name));
}

/** 清掉上次运行留下的阻断规则。
 *  服务重启后内存里的 blockedPaths 是空的，旧规则会一直生效，
 *  结果就是"游戏永久连不上网"，家长端还看不出来。 */
function clearStaleFirewallRules() {
  if (!isWindows()) return 0;
  const script = [
    '$ErrorActionPreference="SilentlyContinue";',
    "$r=@(Get-NetFirewallRule -DisplayName 'StudyGate-Block::*');",
    'foreach ($x in $r) { Remove-NetFirewallRule -InputObject $x -ErrorAction SilentlyContinue };',
    '$r.Count'
  ].join(' ');
  let out = '';
  try {
    out = execFileSync(PS, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true
    });
  } catch {
    return 0;
  }
  const n = Number(String(out).trim());
  return Number.isFinite(n) ? n : 0;
}

function notify(text) {
  if (!isWindows()) return false;
  try {
    execFileSync('msg', ['*', '/TIME:60', text], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 8000
    });
    return true;
  } catch {
    /* 家庭版可能没有 msg.exe */
    return false;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/**
 * 先礼后兵：先发普通的关闭请求（不带 /F），给程序自己退出的机会，
 * 8 秒后还在就强杀。这样反作弊不容易把强制结束当成异常。
 */
function closeProcess(pid, onDone) {
  let sent = false;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 10000
    });
    sent = true;
  } catch {
    sent = false;
  }
  setTimeout(() => {
    let forced = false;
    if (isAlive(pid)) forced = killTree(pid);
    if (onDone) onDone({ graceful: sent && !forced, forced });
  }, 8000);
  return sent;
}

/** 当前登录的交互用户（不含机器名前缀，小写） */
let consoleCache = { at: 0, value: null };

function normalizeUserName(raw) {
  const s = String(raw || '').trim();
  const i = s.lastIndexOf('\\');
  return (i >= 0 ? s.slice(i + 1) : s).toLowerCase();
}

async function getConsoleUser() {
  if (!isWindows()) return null;
  const now = Date.now();
  if (now - consoleCache.at < 15000) return consoleCache.value;
  let value = null;
  try {
    const script = [
      '$u = (Get-CimInstance Win32_ComputerSystem).UserName;',
      'if (-not $u) {',
      '  $p = Get-CimInstance Win32_Process -Filter "Name=\'explorer.exe\'" | Select-Object -First 1;',
      '  if ($p) { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner;',
      '    if ($o.User) { $u = "$($o.Domain)\\$($o.User)" } }',
      '}',
      '$u'
    ].join(' ');
    const res = await execFileAsync(PS, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true
    });
    const out = String(res.stdout || '').trim();
    if (out) value = normalizeUserName(out);
  } catch {
    /* 登录界面取不到用户，返回 null */
  }
  consoleCache = { at: now, value };
  return value;
}

/** 解析 net localgroup Administrators 的输出，取出成员名 */
function parseLocalGroup(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sep = lines.findIndex((l) => /^-{3,}$/.test(l));
  if (sep < 0) return [];
  const out = [];
  for (let i = sep + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^-{3,}$/.test(l)) break;
    if (/^The command completed|^命令成功完成/i.test(l)) break;
    out.push(normalizeUserName(l));
  }
  return out;
}

let adminCache = { at: 0, set: new Set() };

function adminAccounts() {
  if (!isWindows()) return new Set();
  const now = Date.now();
  if (now - adminCache.at < 300000 && adminCache.set.size) return adminCache.set;
  let set = new Set();
  try {
    const out = execFileSync('net', ['localgroup', 'Administrators'], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true
    });
    set = new Set(parseLocalGroup(out));
  } catch {
    /* 非中文/英文系统可能解析失败，忽略 */
  }
  adminCache = { at: now, set };
  return set;
}

function isAdminAccount(name) {
  if (!name) return false;
  return adminAccounts().has(normalizeUserName(name));
}

/** 清缓存，测试或切换用户后调用 */
function clearUserCache() {
  consoleCache = { at: 0, value: null };
  adminCache = { at: 0, set: new Set() };
}

/** 本次系统开机时间（毫秒），取不到返回 null */
function getLastBootTime() {
  if (!isWindows()) return null;
  try {
    const out = execFileSync(
      PS,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString("o")'
      ],
      { encoding: 'utf8', timeout: 15000, windowsHide: true }
    ).trim();
    const t = Date.parse(out);
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}


/** 按一组规则（kind=anticheat 之类）找出进程，用于执法时连带结束 */
function findRuledProcesses(procs, rules) {
  const list = [];
  for (const g of rules || []) {
    if (!g.enabled) continue;
    for (const r of String(g.exe_name || '').split(',').map((s) => s.trim()).filter(Boolean)) {
      list.push(r);
    }
  }
  if (!list.length) return [];
  return (procs || []).filter((p) => list.some((r) => matchRule(p, r)));
}

/**
 * 按 exe 文件名反查真实路径。
 * 反作弊保护的游戏（三角洲等）进程读不到 ExecutablePath，但文件确实在磁盘上，
 * 防火墙规则必须按完整路径加，所以只能自己找。
 * roots：先搜规则里写死的 path: 目录，再搜常见的安装位置。
 */
function candidateRoots(rules) {
  const roots = new Set();
  for (const g of rules || []) {
    for (const raw of String(g.exe_name || '').split(',').map((s) => s.trim())) {
      if (!/^path:/i.test(raw)) continue;
      let kw = raw.slice(5).trim();
      // path:Tencent\应用宝 这种不是绝对路径，只能当关键字用，跳过
      if (!/^[a-zA-Z]:[\\/]/.test(kw)) continue;
      kw = kw.replace(/[\\/][^\\/]*\.exe$/i, '');
      if (kw) roots.add(kw);
    }
  }
  const env = process.env;
  const common = [
    'C:\\Program Files',
    'C:\\Program Files (x86)',
    'C:\\ProgramData',
    'C:\\WeGameApps',
    'C:\\XboxGames',
    'C:\\Riot Games',
    'C:\\Games',
    'C:\\SteamLibrary',
    'D:\\SteamLibrary',
    'D:\\Games',
    'D:\\WeGameApps',
    env.LOCALAPPDATA,
    env.APPDATA,
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : ''
  ];
  for (const c of common) {
    if (!c) continue;
    try {
      if (fs.existsSync(c)) roots.add(c);
    } catch {
      /* 没权限就跳过 */
    }
  }
  return [...roots];
}

function findExeByName(name, roots, timeout = 20000) {
  if (!isWindows() || !name) return '';
  const list = (roots && roots.length ? roots : candidateRoots([]))
    .map((r) => String(r).replace(/'/g, "''"))
    .filter(Boolean);
  if (!list.length) return '';
  const safeName = String(name).replace(/'/g, "''");
  const script = [
    '$ErrorActionPreference="SilentlyContinue";',
    `$roots=@(${list.map((r) => `'${r}'`).join(',')});`,
    'foreach ($r in $roots) {',
    `  $f = Get-ChildItem -LiteralPath $r -Filter '${safeName}' -Recurse -File -Depth 6 -ErrorAction SilentlyContinue | Select-Object -First 1;`,
    '  if ($f) { $f.FullName; break }',
    '}'
  ].join(' ');
  try {
    const out = execFileSync(PS, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });
    const line = String(out).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return line && fs.existsSync(line) ? line : '';
  } catch {
    return '';
  }
}

/** 进程路径为空时按文件名找回（结果缓存；找不到的也缓存 10 分钟，别每 20 秒重搜一遍） */
const exePathCache = new Map(); // name -> { path, at }
const EXE_MISS_TTL = 10 * 60 * 1000;

function resolveExePath(name, rules) {
  if (!name) return '';
  const hit = exePathCache.get(name);
  if (hit && (hit.path || Date.now() - hit.at < EXE_MISS_TTL)) return hit.path;
  const found = findExeByName(name, candidateRoots(rules));
  exePathCache.set(name, { path: found, at: Date.now() });
  return found;
}

/**
 * 注销当前控制台用户。
 * 这是系统层面的正常注销，游戏和反作弊都不会认为是"被攻击"，不会有封号风险。
 * 会话号必须用 explorer.exe 的：SYSTEM 服务跑在 session 0，
 * 用 query session 解析会踩 GBK 乱码；shutdown /l 只会注销 SYSTEM 自己。
 */
function logoffConsole() {
  if (!isWindows()) return false;
  let sids = [];
  try {
    const out = execFileSync(
      PS,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='explorer.exe'\" | Select-Object -ExpandProperty SessionId"
      ],
      { encoding: 'utf8', timeout: 15000, windowsHide: true }
    );
    sids = [
      ...new Set(
        String(out)
          .split(/\r?\n/)
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    ];
  } catch {
    return false;
  }
  for (const sid of sids) {
    try {
      execFileSync('logoff', [String(sid)], {
        windowsHide: true,
        timeout: 8000,
        stdio: 'ignore'
      });
      return true;
    } catch {
      /* 试下一个会话 */
    }
  }
  return false;
}
module.exports = {
  isWindows,
  isElevated,
  listProcesses,
  findGameProcesses,
  findSiteActivity,
  siteDomains,
  siteKeyword,
  matchSiteProc,
  applyHostsBlock,
  hostsBlockSection,
  normalizeUserName,
  parseLocalGroup,
  getConsoleUser,
  isAdminAccount,
  getLastBootTime,
  clearUserCache,
  closeProcess,
  isAlive,
  killTree,
  logoffConsole,
  matchRule,
  findRuledProcesses,
  setFirewallBlock,
  clearStaleFirewallRules,
  findExeByName,
  resolveExePath,
  notify,
  ruleNameFor
};




