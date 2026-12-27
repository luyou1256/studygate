'use strict';

/**
 * GitHub 上报（游戏监控规则上报 → 仓库 issue）。
 * 优先用本机已登录的 gh CLI（会自动处理代理和 token 续期）；
 * 其次用 meta 里的 github_token / 环境变量 GH_TOKEN 走 REST API。
 * 都不可用时返回 { ok:false, error, fallback:{title,body} }，由家长端复制内容手动提。
 */

const { execFile } = require('node:child_process');
const fs = require('node:fs');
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
    return (r && r.value) || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  } catch {
    return process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  }
}

async function createIssue(db, { title, body }) {
  const fallback = { title, body };
  // 1) gh CLI
  const gh = await runGh(
    ['issue', 'create', '--repo', REPO, '--title', title, '--body-file', '-'],
    body
  );
  if (gh.ok) {
    const url = (gh.stdout.match(/https:\/\/github\.com\/\S+/) || [''])[0];
    const num = Number((url.match(/\/issues\/(\d+)/) || [])[1]) || null;
    return { ok: true, url, number: num, via: 'gh' };
  }

  // 2) REST API
  const token = metaToken(db);
  if (token) {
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
      return { ok: false, error: 'GitHub 返回 ' + res.status + '：' + String(data.message || '').slice(0, 120), fallback };
    } catch (e) {
      return { ok: false, error: '连不上 GitHub：' + (e && e.message ? e.message : e), fallback };
    }
  }

  return {
    ok: false,
    error: 'GitHub 上报失败：' + (gh.error && gh.error !== 'gh_not_found' ? gh.error.slice(0, 160) : '本机没有可用的 GitHub 登录（gh 未登录，也没配 github_token）'),
    fallback
  };
}

module.exports = { createIssue, REPO };
