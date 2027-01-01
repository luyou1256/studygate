'use strict';
// 检查 public 下两个页面的内联脚本有没有语法错误（只解析，不执行）
const fs = require('node:fs');
const path = require('node:path');

let bad = 0;
for (const f of ['index.html', 'parent.html']) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (!blocks.length) {
    console.log(`${f}: 没找到内联脚本`);
    continue;
  }
  blocks.forEach((b, i) => {
    try {
      new Function(b[1]);
      console.log(`${f} 第 ${i + 1} 段脚本：语法 OK`);
    } catch (e) {
      bad++;
      console.error(`${f} 第 ${i + 1} 段脚本：语法错误 -> ${e.message}`);
    }
  });
}
process.exit(bad ? 1 : 0);
