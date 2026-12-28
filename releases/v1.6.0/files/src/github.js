'use strict';

/**
 * GitHub 上报（游戏监控规则上报 → 仓库 issue）。
 * 服务以 SYSTEM 运行，读不到用户级 gh 登录，所以：
 *  - 家长端「设置 → GitHub 上报」填了 github_token：直接走 REST API（稳定）；
 *  - 没填 token：退而尝试本机 gh CLI（开发机/用户态运行时可用）；
 *  - 都不可用：返回 { ok:false, error, prefillUrl, fallback }，家长端可一键打开已填好的新建 issue 页面。
 */

const { execFile } = require('node:child_process');
const path = require('node:path');

const REPO = 'luyou1256/studygate';

function ghCandidates() {
  const list = [process.env.GH_PATH, 'gh'];
  if (process.platform === 'win32') {
    list.push(
      'C:\\Program Files\\GitHub CLI\\gh.exe',
      'C:\\Program Files (x86)\\GitHub CLI\\gh.exe',
      path.join(process.env.LOCALAPPDATA || '', 'GitHubCLI', 'gh.exe')
    );
  }
  return list.filter(Boolean);
}

function runGh(args, input, timeout = 25000) {
  return new Promise((resolve) => {
    const tryNext = (i) => {
      if (i >= ghCandidates().length) return resolve({ ok: false, error: 'gh_not_found' });
      const exe = ghCandidates()[i];
      let child;
      try {
        child = execFile(exe, args, { encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err) {
            const msg = String(stderr || err.message || '').trim();
            if (/ENOENT|not recognized|不是内部或外部命令/i.test(msg + err.message)) return tryNext(i + 1);
            return resolve({ ok: false, error: msg.slice(0, 300) });
          }
          resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
        });
      } catch (e) {
        return tryNext(i + 1);
      }
      if (input != null) {
        child.stdin.end(String(input));
      }
    };
    tryNext(0);
  });
}

function metaToken(db) {
  try {
    const r = db.prepare("SELECT value FROM meta WHERE key = 'github_token'").get();
    const v = r && r.value ? String(r.value).trim() : '';
    return v || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  } catch {
    return process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  }
}

/** 预填好标题和正文的 GitHub 新建 issue 页面（浏览器已登录账号，点 Submit 即可） */
function prefillUrl(title, body) {
  const t = String(title || '').slice(0, 200);
  let b = String(body || '');
  if (b.length > 6000) b = b.slice(0, 6000) + '\n\n…（内容过长已截断，完整内容看剪贴板）';
  return `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(t)}&body=${encodeURIComponent(b)}`;
}

async function apiCreateIssue(token, { title, body }) {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'User-Agent': 'StudyGate'
      },
      body: JSON.stringify({ title, body }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.html_url) return { ok: true, url: data.html_url, number: data.number || null, via: 'api' };
    if (res.status === 401) return { ok: false, error: 'GitHub Token 无效或已过期（401），请到设置里重新填一个' };
    if (res.status === 403 || res.status === 404) {
      return { ok: false, error: 'GitHub 返回 ' + res.status + '：Token 权限不足（需勾 repo，或对 ' + REPO + ' 有 Issues 读写权）' };
    }
    return { ok: false, error: 'GitHub 返回 ' + res.status + '：' + String(data.message || '').slice(0, 120) };
  } catch (e) {
    return { ok: false, error: '连不上 GitHub：' + (e && e.message ? e.message : e) };
  }
}

async function createIssue(db, { title, body }) {
  const fallback = { title, body, prefillUrl: prefillUrl(title, body) };

  // 1) 配了 github_token：直接 REST API（服务是 SYSTEM，gh 登录用不上）
  const token = metaToken(db);
  if (token) {
    const r = await apiCreateIssue(token, { title, body });
    if (r.ok) return r;
    return { ok: false, error: r.error, fallback };
  }

  // 2) 没 token：试试本机 gh CLI（用户态运行时可能已登录）
  const gh = await runGh(['issue', 'create', '--repo', REPO, '--title', title, '--body-file', '-'], body);
  if (gh.ok) {
    const url = (gh.stdout.match(/https:\/\/github\.com\/\S+/) || [''])[0];
    const num = Number((url.match(/\/issues\/(\d+)/) || [])[1]) || null;
    return { ok: true, url, number: num, via: 'gh' };
  }

  const ghAuth = /gh auth login|GH_TOKEN|authentication|not logged in/i.test(gh.error || '');
  return {
    ok: false,
    error: ghAuth
      ? '服务以系统账户运行，读不到本机 gh 登录。到「设置 → GitHub 上报」填一次 Token 即可自动上报；这次可点「打开 GitHub 新建页」提交。'
      : 'GitHub 上报失败：' + (gh.error && gh.error !== 'gh_not_found' ? gh.error.slice(0, 160) : '本机没有可用的 GitHub 登录（未配 Token，gh 也没登录）'),
    fallback
  };
}

module.exports = { createIssue, prefillUrl, REPO };
