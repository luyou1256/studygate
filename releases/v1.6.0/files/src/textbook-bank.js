'use strict';

/**
 * 教材同步题库（2026秋新版）：科学 4上/5上、道法 4上/5上。
 * 数据由 scripts/gen-textbook-bank.js 按 scripts/textbook-outlines/ 的考点生成，
 * 写入 src/textbook-<book>.json。启动时幂等导入：
 *  - explanation 以「【课本】」开头，标识来自本模块；
 *  - 同 subject+grade+prompt 的已存在则更新，不会重复插入；
 *  - 首次导入某科某册后，把 4/5 年级上册（term=A 或 NULL）的旧 taxonomy 科学/道法题停用（active=0），
 *    下册（term=B）旧题保留，等新教材下册题库做好再替换。
 */

const fs = require('node:fs');
const path = require('node:path');

const TAG = '【课本】';
const BOOKS = ['kexue-4a', 'kexue-5a', 'daofa-4a', 'daofa-5a'];

function loadRows() {
  const rows = [];
  for (const key of BOOKS) {
    const f = path.join(__dirname, 'textbook-' + key + '.json');
    if (!fs.existsSync(f)) continue;
    try {
      const list = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(list)) rows.push(...list);
    } catch {
      /* 文件损坏就跳过 */
    }
  }
  return rows;
}

function seedTextbookBank(db) {
  const rows = loadRows();
  if (!rows.length) return { inserted: 0, updated: 0 };

  const find = db.prepare(
    "SELECT id FROM question WHERE subject = ? AND grade = ? AND prompt = ? AND explanation LIKE ? ORDER BY id LIMIT 1"
  );
  const ins = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value, term, hint, explanation, passage, active) VALUES (?, ?, ?, ?, ?, ?, 2, ?, NULL, ?, NULL, 1)'
  );
  const upd = db.prepare(
    'UPDATE question SET type = ?, options = ?, answer = ?, term = ?, explanation = ?, active = 1 WHERE id = ?'
  );

  let inserted = 0;
  let updated = 0;
  const keepIds = [];
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const explanation = `${TAG}${r.grade}年级上册 · ${r.unit} · ${r.lesson}\n${r.explanation || ''}`.trim();
      const options = r.options ? JSON.stringify(r.options) : null;
      const answer = String(r.answer);
      const ex = find.get(r.subject, r.grade, r.prompt, TAG + '%');
      if (ex) {
        upd.run(r.type, options, answer, r.term || 'A', explanation, ex.id);
        keepIds.push(ex.id);
        updated += 1;
      } else {
        const info = ins.run(r.grade, r.subject, r.type, r.prompt, options, answer, r.term || 'A', explanation);
        keepIds.push(Number(info.lastInsertRowid));
        inserted += 1;
      }
    }

    // 清理已被改掉/删掉的旧生成题（孩子做过的只停用，不删除）
    const tagged = db.prepare('SELECT id FROM question WHERE explanation LIKE ?').all(TAG + '%');
    const keep = new Set(keepIds);
    const del = db.prepare('DELETE FROM question WHERE id = ?');
    const off = db.prepare('UPDATE question SET active = 0 WHERE id = ?');
    for (const t of tagged) {
      if (keep.has(t.id)) continue;
      const used = db.prepare('SELECT 1 AS x FROM quiz_log WHERE question_id = ? LIMIT 1').get(t.id);
      if (used) off.run(t.id);
      else del.run(t.id);
    }

    // 四册都导入后，一次性停用 4/5 年级上册旧题库里的科学/道法题
    const haveAll = BOOKS.every((k) => db.prepare('SELECT 1 AS x FROM question WHERE explanation LIKE ? AND subject = ? AND grade = ? LIMIT 1').get(
      TAG + '%',
      k.startsWith('kexue') ? '科学' : '道法',
      k.includes('-4') ? 4 : 5
    ));
    const flag = db.prepare("SELECT value FROM meta WHERE key = 'textbook_bank_v1'").get();
    if (haveAll && !flag) {
      db.prepare(
        "UPDATE question SET active = 0 WHERE subject IN ('科学','道法') AND grade IN (4,5) AND (term IS NULL OR term = 'A') AND (explanation IS NULL OR explanation NOT LIKE ?)"
      ).run(TAG + '%');
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('textbook_bank_v1', ?)").run(new Date().toISOString());
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { inserted, updated };
}

module.exports = { seedTextbookBank, TAG, BOOKS };
