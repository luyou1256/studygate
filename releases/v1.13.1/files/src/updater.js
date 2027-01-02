'use strict';

/**
 * 在线更新：从 GitHub 公开仓库拉新版文件（参照「常识补给站-出片台」的做法）。
 *
 * 仓库（luyou1256/studygate，main 分支）：
 *   latest.json                      版本清单：version / released / notes / files{相对路径:{sha256,enc?}} 
 *   files/<项目相对路径>              文本文件原文
 *   files/<项目相对路径>.b64          二进制文件（base64 文本）
 *   Release 附件 studygate-full-v<版本>.zip   新电脑用的全量包
 *
 * 客户端规则：
 *   - 只覆盖清单里的文件，且只允许 src/、public/、scripts/、docs/、package.json、README.md 等白名单路径；
 *     data/、runtime/、.git/ 等本机状态永远不碰；只增改、不删除。
 *   - 每个文件校验 sha256，全部下载校验通过后才落盘；旧文件备份到 data/_update_backup/<相对路径>。
 *   - 多线路：GitHub raw → gh-proxy.org → gh-proxy.com → jsDelivr → fastly.jsdelivr，上次成功的线路优先。
 *   - 更新后只有动了 src/ 或 package.json 才需要重启服务。
 *   - 不静默安装：只在孩子端或家长端点了「立即更新」后才 apply。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const OWNER = 'luyou1256';
const REPO = 'studygate';
const BRANCH = 'main';
const UA = 'studygate-updater/1.0';
const ROOT = path.join(__dirname, '..');
const BACKUP_DIR = path.join(ROOT, 'data', '_update_backup');

// 测试/自建镜像用：STUDYGATE_UPDATE_BASE 指向本地或自建静态目录（多个用逗号分隔）
function envBases() {
  const e = String(process.env.STUDYGATE_UPDATE_BASE || '').trim();
  if (!e) return null;
  return e.split(',').map((b) => (b.endsWith('/') ? b : b + '/')).filter(Boolean);
}

function refBases(ref) {
  return [
    `https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/`,
    `https://gh-proxy.org/https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/`,
    `https://gh-proxy.com/https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/`,
    `https://cdn.jsdelivr.net/gh/${OWNER}/${REPO}@${ref}/`,
    `https://fastly.jsdelivr.net/gh/${OWNER}/${REPO}@${ref}/`
  ];
}

const ALLOW_FILE = /^(package\.json|README\.md|安装与验证指南\.md|(src|public|scripts|docs)\/[\w./\-()（）\u4e00-\u9fa5]+)$/;
const NEVER = /(^|\/)(data|runtime|node_modules|\.git|\.workbuddy)(\/|$)/;

function safeRel(rel) {
  if (!rel || typeof rel !== 'string') return false;
  if (rel.includes('\\') || rel.includes(':') || rel.startsWith('/') || rel.endsWith('/')) return false;
  if (rel.split('/').some((p) => p === '' || p === '.' || p === '..')) return false;
  if (NEVER.test(rel)) return false;
  if (!ALLOW_FILE.test(rel)) return false;
  if (/\.(log|tmp|updtmp|zip|db|exe|dll)$/i.test(rel)) return false;
  return true;
}

// ---------------------------------------------------------------- 版本与状态
const { APP_VERSION } = require('./version');

/** 以正在运行的进程版本为准，不读磁盘 package.json：
 *  避免全量包覆盖后旧服务仍以为自己是新版、跳过更新或误判「已是最新」。 */
function currentVersion() {
  return APP_VERSION || '0.0.0';
}

function vt(v) {
  const a = String(v || '').match(/\d+/g);
  return a ? a.map(Number) : [0];
}

function newer(a, b) {
  const x = vt(a);
  const y = vt(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

const state = {
  lastCheck: 0,
  checking: false,
  updating: false,
  latest: '',
  released: '',
  notes: '',
  files: 0,
  error: '',
  prefBase: ''
};

// ---------------------------------------------------------------- 下载
let prefBase = '';
const memo = { ts: 0, manifest: null };

function timeoutSignal(ms) {
  return AbortSignal.timeout(ms);
}

async function fetchRaw(rel, { bases, timeoutMs = 15000, maxBytes = 30 * 1024 * 1024 } = {}) {
  const list = (bases || envBases() || refBases(BRANCH)).slice();
  const pref = prefBase || state.prefBase;
  if (pref && list.includes(pref)) list.sort((a, b) => (a === pref ? -1 : b === pref ? 1 : 0));
  const errs = [];
  for (const base of list) {
    const qi = rel.indexOf('?');
    const rpath = qi >= 0 ? rel.slice(0, qi) : rel;
    const query = qi >= 0 ? rel.slice(qi) : '';
    const url = base + rpath.split('/').map(encodeURIComponent).join('/') + query;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: timeoutSignal(timeoutMs) });
      if (!res.ok) {
        errs.push(base.split('/')[2] + ':HTTP' + res.status);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) {
        errs.push(base.split('/')[2] + ':too_big');
        continue;
      }
      prefBase = base;
      state.prefBase = base;
      return buf;
    } catch (e) {
      errs.push(base.split('/')[2] + ':' + (e && e.name === 'TimeoutError' ? 'timeout' : (e && e.cause && e.cause.code) || 'err'));
    }
  }
  throw new Error('更新线路全部失败（' + errs.slice(0, 4).join('；') + '）');
}

async function headSha() {
  try {
    const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/commits/${BRANCH}`, {
      headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
      signal: timeoutSignal(7000)
    });
    if (!res.ok) return '';
    const d = await res.json();
    const sha = String((d && d.sha) || '');
    return /^[0-9a-f]{40}$/.test(sha) ? sha : '';
  } catch {
    return '';
  }
}

async function fetchManifest({ forceNet = false } = {}) {
  if (!forceNet && memo.manifest && Date.now() - memo.ts < 3 * 3600 * 1000) return memo.manifest;
  const ts = Date.now();
  let raw = null;
  if (forceNet && !envBases()) {
    // 带 commit sha 的地址不会命中 raw 的几分钟缓存
    const sha = await headSha();
    if (sha) {
      try {
        raw = await fetchRaw(`latest.json?t=${ts}`, { bases: refBases(sha), timeoutMs: 12000, maxBytes: 2 * 1024 * 1024 });
      } catch {
        raw = null;
      }
    }
  }
  if (!raw) raw = await fetchRaw(`latest.json?t=${ts}`, { timeoutMs: 12000, maxBytes: 2 * 1024 * 1024 });
  const man = JSON.parse(raw.toString('utf8'));
  if (!man || typeof man !== 'object' || !man.version || !man.files || typeof man.files !== 'object') {
    throw new Error('版本清单格式不对');
  }
  memo.manifest = man;
  memo.ts = ts;
  return man;
}

function noteError(e) {
  state.error = String((e && e.message) || e).slice(0, 200);
}

/** 检查更新（只读网络，不改本机）。返回 { ok, current, latest, hasUpdate, notes, released, files, error? } */
async function check({ force = true } = {}) {
  const cur = currentVersion();
  state.checking = true;
  try {
    const man = await fetchManifest({ forceNet: force });
    const latest = String(man.version || '');
    // 清理新版已从根目录移除的旧脚本（v1.4.2 起只保留 1-安装 / 2-修复 / 3-卸载）
    const removed = [];
    const obsolete = [
      '2-演练模式.cmd', '4-公共快捷方式.cmd', '5-加固.cmd', '6-诊断.cmd',
      '7-解锁目录.cmd', '8-查进程.cmd', '9-查窗口.cmd', '10-更新记录.cmd',
      'start-trial.cmd', '重置密码.cmd'
    ];
    for (const rel of obsolete) {
      try {
        const p = path.join(ROOT, rel);
        if (fs.existsSync(p)) { fs.unlinkSync(p); removed.push(rel); }
      } catch {
        /* 删不掉不影响更新 */
      }
    }

    state.latest = latest;
    state.released = String(man.released || '');
    state.notes = String(man.notes || '');
    state.files = Object.keys(man.files || {}).length;
    state.error = '';
    state.lastCheck = Date.now();
    return {
      ok: true,
      current: cur,
      latest,
      hasUpdate: newer(latest, cur),
      released: state.released,
      notes: state.notes,
      files: state.files
    };
  } catch (e) {
    noteError(e);
    state.lastCheck = Date.now();
    // 检查失败不能锁孩子：hasUpdate 一律按 false 处理
    return { ok: false, current: cur, latest: state.latest || '', hasUpdate: false, error: state.error };
  } finally {
    state.checking = false;
  }
}

/** 给页面轮询用的轻量状态（不联网） */
function status() {
  const cur = currentVersion();
  return {
    current: cur,
    latest: state.latest,
    hasUpdate: !!state.latest && newer(state.latest, cur),
    released: state.released,
    notes: state.notes,
    files: state.files,
    checking: state.checking,
    updating: state.updating,
    lastCheck: state.lastCheck,
    error: state.error
  };
}

// ---------------------------------------------------------------- 应用更新
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

async function apply() {
  if (state.updating) return { ok: false, error: '正在更新中，请稍候' };
  state.updating = true;
  const cur = currentVersion();
  try {
    let man;
    try {
      man = await fetchManifest({ forceNet: true });
    } catch (e) {
      return { ok: false, error: '连接更新服务器失败：' + String((e && e.message) || e).slice(0, 160) };
    }
    const latest = String(man.version || '');
    if (!newer(latest, cur)) {
      state.latest = latest;
      return { ok: false, error: '当前已是最新版本（v' + cur + '）' };
    }
    const files = man.files || {};
    const todo = [];
    const skipped = [];
    const removed = [];   // apply 不删旧文件；返回体要带这个字段，漏定义会抛 ReferenceError（即使文件已写完）
    for (const [rel, meta] of Object.entries(files)) {
      if (!safeRel(rel)) return { ok: false, error: '清单里有不允许改写的路径：' + rel + '（没有改动任何文件）' };
      const want = String((meta && meta.sha256) || '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(want)) return { ok: false, error: '清单条目缺 sha256：' + rel + '（没有改动任何文件）' };
      const local = path.join(ROOT, rel.split('/').join(path.sep));
      if (fs.existsSync(local) && sha256File(local) === want) {
        skipped.push(rel);
        continue;
      }
      const enc = (meta && meta.enc) || 'text';
      const repoPath = String((meta && meta.repo) || 'files/' + rel + (enc === 'b64' ? '.b64' : ''));
      let raw;
      try {
        raw = await fetchRaw(repoPath, { timeoutMs: 90000 });
      } catch (e) {
        return { ok: false, error: '下载失败：' + rel + '（' + String((e && e.message) || e).slice(0, 120) + '），没有改动任何文件' };
      }
      if (enc === 'b64') raw = Buffer.from(raw.toString('utf8').replace(/\s+/g, ''), 'base64');
      if (sha256(raw) !== want) {
        return { ok: false, error: '文件校验失败：' + rel + '（没有改动任何文件）' };
      }
      todo.push({ rel, local, raw });
    }

    // 落盘：先备份旧文件，再临时文件 + 原子改名
    const written = [];
    for (const item of todo) {
      try {
        if (fs.existsSync(item.local)) {
          const bak = path.join(BACKUP_DIR, item.rel.split('/').join(path.sep));
          fs.mkdirSync(path.dirname(bak), { recursive: true });
          fs.copyFileSync(item.local, bak);
        }
        fs.mkdirSync(path.dirname(item.local), { recursive: true });
        const tmp = item.local + '.updtmp';
        fs.writeFileSync(tmp, item.raw);
        fs.renameSync(tmp, item.local);
        written.push(item.rel);
      } catch (e) {
        return {
          ok: false,
          error: '写入失败（' + item.rel + '）：' + String((e && e.message) || e).slice(0, 100) + '；已写入 ' + written.length + ' 个文件，可再点一次更新重试',
          written
        };
      }
    }

    state.latest = latest;
    state.released = String(man.released || '');
    state.notes = String(man.notes || '');
    memo.manifest = man;
    memo.ts = Date.now();

    const needRestart = written.some((r) => r.startsWith('src/') || r === 'package.json');
    return { ok: true, version: latest, previous: cur, written, removed, skipped: skipped.length, count: written.length, needRestart };
  } catch (e) {
    return { ok: false, error: '更新失败：' + String((e && e.message) || e).slice(0, 160) };
  } finally {
    state.updating = false;
  }
}

/** 当前服务是以哪个计划任务运行（加固后是 WinUpdateHelper，旧版是 StudyGate） */
async function findTask() {
  if (process.platform !== 'win32') return null;
  for (const name of ['WinUpdateHelper', 'StudyGate']) {
    try {
      await execFileAsync('schtasks', ['/Query', '/TN', name], { timeout: 8000, windowsHide: true });
      return name;
    } catch {
      /* 试下一个 */
    }
  }
  return null;
}

/** 是否以 Windows 计划任务运行（兼容加固前后的任务名） */
async function hasTask() {
  return !!(await findTask());
}

/**
 * 重启服务：起一个分离的 PowerShell，等本进程退出后再 schtasks /Run。
 * 调用方应在返回后尽快 process.exit(0)。
 */
async function scheduleRestart(delayMs = 1500) {
  // 测试副本用：STUDYGATE_NO_RESTART=1 时不去动真实计划任务
  if (process.env.STUDYGATE_NO_RESTART === '1') return false;
  const task = await findTask();
  if (!task) return false;
  const ps = `Start-Sleep -Milliseconds ${delayMs}; schtasks /End /TN ${task} | Out-Null; Start-Sleep -Seconds 1; schtasks /Run /TN ${task} | Out-Null`;
  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

module.exports = { check, status, apply, scheduleRestart, hasTask, currentVersion, refBases, safeRel, OWNER, REPO, state };
