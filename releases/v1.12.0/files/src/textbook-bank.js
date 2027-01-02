'use strict';

/**
 * 教材同步题库（1-6 年级各科上册/下册，2024-2026 各版新教材及现行下册）。
 * 数据由 scripts/gen-textbook-bank.js 按 scripts/textbook-outlines/ 的考点生成，
 * 写入 src/textbook-<书键>.json（如 yuwen-1a、shuxue-4b、yingyu-3a、kexue-5a、daofa-6a）。
 * 启动时幂等导入：
 *  - explanation 以「【课本】」开头，标识来自本模块；内容整体哈希没变就直接跳过（不重复写库）；
 *  - 同 subject+grade+prompt 的已存在则更新，不会重复插入；
 *  - 每册首次导入后，把同年级同学期的旧知识点树题停用（active=0；上册含 term NULL，下册只停 term='B'），
 *    不动孩子答题记录、不动 CONTENT_VERSION。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TAG = '【课本】';
const TAG2 = '【专项】';
const TAG3 = '【图形】';
const SUBJECT_KEYS = ['yuwen', 'shuxue', 'yingyu', 'kexue', 'daofa'];
const BOOKS = [];
for (const subj of SUBJECT_KEYS) {
  const gradeFrom = subj === 'yingyu' ? 3 : 1;
  for (let g = gradeFrom; g <= 6; g++) for (const t of ['a', 'b']) BOOKS.push(`${subj}-${g}${t}`);
}

function loadRows() {
  const rows = [];
  const special = [];
  const figures = [];
  const h = crypto.createHash('sha256');
  for (const key of BOOKS) {
    const f = path.join(__dirname, 'textbook-' + key + '.json');
    if (!fs.existsSync(f)) continue;
    try {
      const buf = fs.readFileSync(f);
      h.update(key + ':').update(buf);
      const list = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(list)) rows.push(...list);
    } catch {
      /* 文件损坏就跳过 */
    }
  }
  const sf = path.join(__dirname, 'math-special.json');
  if (fs.existsSync(sf)) {
    try {
      const buf = fs.readFileSync(sf);
      h.update('math-special:').update(buf);
      const list = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(list)) special.push(...list);
    } catch {
      /* 文件损坏就跳过 */
    }
  }
  const ff = path.join(__dirname, 'math-figures.json');
  if (fs.existsSync(ff)) {
    try {
      const buf = fs.readFileSync(ff);
      h.update('math-figures:').update(buf);
      const list = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(list)) figures.push(...list);
    } catch {
      /* 文件损坏就跳过 */
    }
  }
  const sf2 = path.join(__dirname, 'subject-figures.json');
  if (fs.existsSync(sf2)) {
    try {
      const buf = fs.readFileSync(sf2);
      h.update('subject-figures:').update(buf);
      const list = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(list)) figures.push(...list);
    } catch {
      /* 文件损坏就跳过 */
    }
  }
  // 知识点三行提示（v1.8.0）：key = 科目|年级|册次|单元|课名
  let kp = {};
  const kf = path.join(__dirname, 'knowledge-points.json');
  if (fs.existsSync(kf)) {
    try {
      const buf = fs.readFileSync(kf);
      h.update('knowledge-points:').update(buf);
      const obj = JSON.parse(buf.toString('utf8'));
      if (obj && typeof obj === 'object') kp = obj;
    } catch {
      /* 文件损坏就不加提示 */
    }
  }
  return { rows, special, figures, kp, hash: h.digest('hex') };
}

function hintText(kp) {
  if (!kp || !kp.point) return null;
  const lines = ['知识点：' + kp.point, '意思：' + (kp.meaning || '')];
  if (kp.method) lines.push('怎么用：' + kp.method);
  return lines.join('\n');
}

function seedTextbookBank(db) {
  const { rows, special, figures, kp, hash } = loadRows();
  if (!rows.length && !special.length && !figures.length) return { inserted: 0, updated: 0, skipped: true };

  const getMeta = (k) => {
    const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k);
    return r ? r.value : null;
  };
  const setMeta = (k, v) => db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(k, String(v));

  const prevHash = getMeta('textbook_bank_hash');
  const prevFlags = db.prepare("SELECT COUNT(*) AS c FROM meta WHERE key LIKE 'textbook_%_v1'").get().c;
  const legacyFlag = getMeta('textbook_bank_v1');
  if ((prevHash || prevFlags || legacyFlag) && prevHash === hash) {
    return { inserted: 0, updated: 0, skipped: true };
  }

  // 已有本模块题目一次读进内存做映射，避免上万条逐条 SELECT
  const existing = new Map();
  for (const r of db.prepare("SELECT id, subject, grade, prompt, term FROM question WHERE explanation LIKE '【课本】%' OR explanation LIKE '【专项】%' OR explanation LIKE '【图形】%'").all()) {
    const k = `${r.subject}\u0001${r.grade}\u0001${r.term == null ? '' : r.term}\u0001${r.prompt}`;
    if (!existing.has(k)) existing.set(k, r.id);
  }

  const ins = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value, term, hint, explanation, passage, figure, active) VALUES (?, ?, ?, ?, ?, ?, 2, ?, ?, ?, NULL, ?, 1)'
  );
  const upd = db.prepare('UPDATE question SET type = ?, options = ?, answer = ?, term = ?, hint = ?, explanation = ?, figure = ?, active = 1 WHERE id = ?');

  let inserted = 0;
  let updated = 0;
  const keepIds = new Set();
  const presentBooks = new Set();
  db.exec('BEGIN');
  try {
    const all = rows.map((r) => ({ r, kind: 'book' }))
      .concat(special.map((r) => ({ r, kind: 'special' })))
      .concat(figures.map((r) => ({ r, kind: 'figure' })));
    for (const { r, kind } of all) {
      const explanation = kind === 'figure'
        ? `${TAG3}${r.grade}年级 · ${r.lesson}\n${r.explanation || ''}`.trim()
        : kind === 'special'
          ? `${TAG2}${r.grade}年级 · ${r.lesson}\n${r.explanation || ''}`.trim()
          : `${TAG}${r.grade}年级${r.term === 'B' ? '下册' : '上册'} · ${r.unit} · ${r.lesson}\n${r.explanation || ''}`.trim();
      const options = r.options ? JSON.stringify(r.options) : null;
      const answer = String(r.answer);
      const term = kind === 'figure' || kind === 'special' ? null : (r.term || 'A');
      const figure = kind === 'figure' ? (r.figure || null) : null;
      const hint = kind === 'book' ? hintText(kp[[r.subject, r.grade, r.term === 'B' ? 'B' : 'A', r.unit, r.lesson].join('|')]) : null;
      const key = `${r.subject}\u0001${r.grade}\u0001${term == null ? '' : term}\u0001${r.prompt}`;
      const id = existing.get(key);
      if (id) {
        upd.run(r.type, options, answer, term, hint, explanation, figure, id);
        keepIds.add(id);
        updated += 1;
      } else {
        const info = ins.run(r.grade, r.subject, r.type, r.prompt, options, answer, term, hint, explanation, figure);
        const nid = Number(info.lastInsertRowid);
        existing.set(key, nid);
        keepIds.add(nid);
        inserted += 1;
      }
    }

    // 清理已被改掉/删掉的旧生成题（孩子做过的只停用，不删除）
    const tagged = db.prepare("SELECT id FROM question WHERE explanation LIKE '【课本】%' OR explanation LIKE '【专项】%' OR explanation LIKE '【图形】%'").all();
    const del = db.prepare('DELETE FROM question WHERE id = ?');
    const off = db.prepare('UPDATE question SET active = 0 WHERE id = ?');
    for (const t of tagged) {
      if (keepIds.has(t.id)) continue;
      const used = db.prepare('SELECT 1 AS x FROM quiz_log WHERE question_id = ? LIMIT 1').get(t.id);
      if (used) off.run(t.id);
      else del.run(t.id);
    }

    // 每册首次导入后，停用该年级该学期的旧知识点树题
    const present = new Set(rows.map((r) => `${r.subject}|${r.grade}|${r.term === 'B' ? 'B' : 'A'}`));
    const subjName = { yuwen: '语文', shuxue: '数学', yingyu: '英语', kexue: '科学', daofa: '道法' };
    for (const key of BOOKS) {
      const m = key.match(/^([a-z]+)-(\d)([ab])$/);
      if (!m) continue;
      const subject = subjName[m[1]];
      const grade = Number(m[2]);
      const term = m[3].toUpperCase();
      if (!present.has(`${subject}|${grade}|${term}`)) continue;
      presentBooks.add(key);
      const flagKey = 'textbook_' + key.replace('-', '_') + '_v1';
      if (getMeta(flagKey)) continue;
      if (term === 'A') {
        db.prepare(
          "UPDATE question SET active = 0 WHERE subject = ? AND grade = ? AND (term IS NULL OR term = 'A') AND (explanation IS NULL OR (explanation NOT LIKE ? AND explanation NOT LIKE ? AND explanation NOT LIKE ?))"
        ).run(subject, grade, TAG + '%', TAG2 + '%', TAG3 + '%');
      } else {
        db.prepare(
          "UPDATE question SET active = 0 WHERE subject = ? AND grade = ? AND term = 'B' AND (explanation IS NULL OR (explanation NOT LIKE ? AND explanation NOT LIKE ? AND explanation NOT LIKE ?))"
        ).run(subject, grade, TAG + '%', TAG2 + '%', TAG3 + '%');
      }
      setMeta(flagKey, new Date().toISOString());
    }
    // 兼容 v1.6.0 的旧标记
    if (!legacyFlag) setMeta('textbook_bank_v1', new Date().toISOString());
    setMeta('textbook_bank_hash', hash);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { inserted, updated, books: presentBooks.size };
}

module.exports = { seedTextbookBank, TAG, TAG2, TAG3, BOOKS };
