const fs = require('node:fs');
const path = require('node:path');

const OWNER = 'luyou1256';
const REPO = 'studygate';
const REPO_DIR = path.join(__dirname, '..', 'dist', 'gh-repo');
const token = require('node:child_process').execFileSync('C:/Program Files/GitHub CLI/gh.exe', ['auth', 'token'], { encoding: 'utf8' }).trim();

async function api(method, url, body) {
  const r = await fetch('https://api.github.com' + url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'studygate-publish',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!r.ok) throw new Error(method + ' ' + url + ' -> ' + r.status + ' ' + text.slice(0, 300));
  return json;
}

(async () => {
  const ref = await api('GET', '/repos/' + OWNER + '/' + REPO + '/git/ref/heads/main');
  const baseSha = ref.object.sha;

  // 本地发布提交（publish-update.js 已生成并 commit，只是 git push 被代理挡住）
  const { execFileSync } = require('node:child_process');
  const localSha = execFileSync('git', ['-C', REPO_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  let diffBase = baseSha;
  try { execFileSync('git', ['-C', REPO_DIR, 'cat-file', '-e', baseSha + '^{commit}'], { stdio: 'ignore' }); } catch { diffBase = 'HEAD~1'; }
  const out = execFileSync('git', ['-C', REPO_DIR, '-c', 'core.quotepath=false', 'diff', '--name-status', diffBase, localSha], { encoding: 'utf8' });
  const changes = out.split('\n').filter(Boolean).map((l) => {
    const m = l.match(/^([AMD])\t(.+)$/);
    if (!m) throw new Error('unexpected diff line: ' + l);
    return { status: m[1], file: m[2].replace(/^"|"$/g, '').replace(/\\"/g, '"') };
  });
  console.log('base', baseSha.slice(0, 8), 'local', localSha.slice(0, 8), 'changes', changes.length);
  if (changes.some((c) => c.status === 'D')) throw new Error('包含删除，需手工处理');

  const baseCommit = await api('GET', '/repos/' + OWNER + '/' + REPO + '/git/commits/' + baseSha);
  const entries = [];
  for (const c of changes) {
    const abs = path.join(REPO_DIR, c.file);
    if (!fs.existsSync(abs)) throw new Error('local missing: ' + c.file);
    const content = fs.readFileSync(abs).toString('base64');
    const blob = await api('POST', '/repos/' + OWNER + '/' + REPO + '/git/blobs', { content, encoding: 'base64' });
    entries.push({ path: c.file, mode: '100644', type: 'blob', sha: blob.sha });
  }
  console.log('blobs created', entries.length);

  const tree = await api('POST', '/repos/' + OWNER + '/' + REPO + '/git/trees', { base_tree: baseCommit.tree.sha, tree: entries });
  const commitMsg = execFileSync('git', ['-C', REPO_DIR, 'log', '-1', '--format=%s', localSha], { encoding: 'utf8' }).trim();
  const commit = await api('POST', '/repos/' + OWNER + '/' + REPO + '/git/commits', {
    message: commitMsg,
    tree: tree.sha,
    parents: [baseSha]
  });
  await api('PATCH', '/repos/' + OWNER + '/' + REPO + '/git/refs/heads/main', { sha: commit.sha, force: false });
  console.log('pushed main ->', commit.sha);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
