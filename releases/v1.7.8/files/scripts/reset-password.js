// 重置家长端密码：由 重置密码.cmd 调用，也可以用环境变量手动跑
//   SG_ROOT = StudyGate 安装目录
//   SG_PASS = 新密码
const path = require('path');

const root = process.env.SG_ROOT;
const pass = process.env.SG_PASS;

if (!root || !pass) {
  console.error('缺少参数：需要设置 SG_ROOT 和 SG_PASS');
  process.exit(1);
}

const { openDb, setParentPassword } = require(path.join(root, 'src', 'db'));
const db = openDb();
setParentPassword(db, pass);
console.log('已重置家长端密码：' + pass);
