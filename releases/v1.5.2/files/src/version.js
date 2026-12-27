'use strict';

// 版本号的唯一来源是 package.json。
// 升级时只改 package.json 的 version / releaseDate，再在 docs/CHANGELOG.md 记一笔，
// 页面、日志、数据库 meta 会自动跟着变 —— 不要在其他文件里再写死版本号。
const fs = require('node:fs');
const path = require('node:path');

let APP_VERSION = '0.0.0';
let RELEASE_DATE = '';

try {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  APP_VERSION = String(pkg.version || APP_VERSION);
  RELEASE_DATE = String(pkg.releaseDate || '');
} catch {
  /* 读不到 package.json 时退回默认值，不影响启动 */
}

/** 形如 v1.0.0 (2026-11-08) */
function versionLabel() {
  return RELEASE_DATE ? `v${APP_VERSION} (${RELEASE_DATE})` : `v${APP_VERSION}`;
}

module.exports = { APP_VERSION, RELEASE_DATE, versionLabel };
