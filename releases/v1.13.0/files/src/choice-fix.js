'use strict';

/**
 * 修正语文「名句接句」选择题里的“改字干扰项”。
 *
 * 背景：seed-taxonomy 里一批「…的下一句是哪一句？」的选项，出题时用“给正确诗句改一个字”
 * 的办法造干扰项（人才→人材、挂前川→挂前山、降人才→降人材…）。题面只问下一句是哪一句，
 * 没提示要辨认错别字，孩子背得出来、看选项都像对的，很容易挑到改字那句，被判错时看起来
 * 就像“明明选对了还说错”。
 *
 * 做法：只动那一类题（语文 choice，题干问接句/最后一句），保留正确答案和其它正常干扰项，
 * 把“与原诗真句只差一个字、但不是原诗里的句子”的干扰项换成同一首诗剩下的句子；同诗不够换时，
 * 退到同年级其它诗的句子（长度尽量和答案一致），保证一眼能分辨。选项顺序和答案下标都不动。
 * 原诗里本来就有、只差一字的排比句（比如《江南》“鱼戏莲叶东/西/南/北/间”）不当作改字干扰项。
 *
 * 幂等：每次启动跑一遍，没有要改的题就什么都不做。
 */

const POEM_PROMPT_RE = /下一句|上一句|接的是哪一句|后面接|后一句|前一句|最后一句/;
const NEAR_LIMIT = 1; // 归一化后编辑距离 <= 1 视为“改字干扰项”
const PICK_LIMIT = 2; // 新干扰项与正确答案 / 其它选项至少差 3 个字，避免又造出一个近似项

function norm(s) {
  return String(s == null ? '' : s)
    .replace(/[\s，。、；：！？“”‘’《》（）()【】,.!?;:'"]/g, '')
    .toLowerCase();
}

function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  let prev = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** 只要一句完整的纯汉字诗行（5~8 字），带空格拼接的两句（如「敕勒川 阴山下」）不要 */
function isCleanLine(line) {
  return /^[\u4e00-\u9fa5]{5,8}$/.test(line);
}

function collectPoems(db) {
  const poems = db
    .prepare('SELECT title, lines FROM poem')
    .all()
    .map((p) => ({
      title: p.title,
      lines: String(p.lines || '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
    }))
    .filter((p) => p.lines.length);

  // poem_fill 题目是「《诗名》：上句，______。」，可反推每首诗在哪个年级
  const gradeOf = new Map();
  for (const r of db.prepare("SELECT grade, prompt FROM question WHERE type = 'poem_fill'").all()) {
    const m = /《(.+?)》/.exec(r.prompt || '');
    if (!m) continue;
    if (!gradeOf.has(m[1])) gradeOf.set(m[1], new Set());
    gradeOf.get(m[1]).add(Number(r.grade));
  }
  return { poems, gradeOf };
}

function pickReplacement({ poem, answer, used, pool, grade, id, usedCount, seq }) {
  const cands = pool.filter((x) => {
    if (used.has(x.norm)) return false;
    if (editDistance(x.norm, answer) <= PICK_LIMIT) return false;
    for (const u of used) {
      if (editDistance(x.norm, u) <= PICK_LIMIT) return false;
    }
    return true;
  });
  if (!cands.length) return null;

  // 分档：同诗 > 同年级 > 同长度；只在最好的一档里挑，避免拿到太不像的句子
  const tiers = [
    cands.filter((x) => poem && x.title === poem.title && x.line.length === answer.length),
    cands.filter((x) => x.grade && x.grade === grade && x.line.length === answer.length),
    cands.filter((x) => x.line.length === answer.length),
    cands
  ];
  let list = tiers.find((t) => t.length);
  if (!list) return null;

  // 同一句尽量别在多道题里反复当干扰项：用得最少的优先，并列的按题号轮换
  list = list.slice().sort((a, b) => {
    const ca = usedCount.get(a.line) || 0;
    const cb = usedCount.get(b.line) || 0;
    return ca - cb || a.title.localeCompare(b.title, 'zh') || a.line.localeCompare(b.line, 'zh');
  });
  const minCount = usedCount.get(list[0].line) || 0;
  const freshest = list.filter((x) => (usedCount.get(x.line) || 0) === minCount);
  const pick = freshest[(id * 31 + seq) % freshest.length];
  return pick || list[0];
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {{ fixed: number, rows: Array<{id:number, replaced:string[], with:string[]}> }}
 */
function fixPoemChoiceOptions(db) {
  const result = { fixed: 0, rows: [] };
  const { poems, gradeOf } = collectPoems(db);
  if (!poems.length) return result;

  const pool = [];
  for (const p of poems) {
    const grades = gradeOf.get(p.title);
    const g = grades ? Math.min(...grades) : 0;
    for (const line of p.lines) {
      if (!isCleanLine(line)) continue;
      pool.push({ title: p.title, line, norm: norm(line), grade: g });
    }
  }
  pool.sort((a, b) => a.title.localeCompare(b.title, 'zh') || a.line.localeCompare(b.line, 'zh'));

  const rows = db
    .prepare(
      "SELECT id, grade, prompt, options, answer FROM question WHERE active = 1 AND subject = '语文' AND type = 'choice' AND options IS NOT NULL AND options <> '' ORDER BY id"
    )
    .all();
  const upd = db.prepare('UPDATE question SET options = ? WHERE id = ?');
  const usedCount = new Map();

  for (const r of rows) {
    if (!POEM_PROMPT_RE.test(r.prompt || '')) continue;
    let opts;
    try {
      opts = JSON.parse(r.options);
    } catch {
      continue;
    }
    if (!Array.isArray(opts) || opts.length < 3 || opts.some((o) => typeof o !== 'string')) continue;
    const idx = Number(r.answer);
    if (!Number.isInteger(idx) || idx < 0 || idx >= opts.length) continue;

    const ansNorm = norm(opts[idx]);
    if (ansNorm.length < 5) continue;

    // 找这道题对应的原诗：题干引用的句子，或者答案本身是哪首诗的一句
    const quotes = [...String(r.prompt).matchAll(/「(.*?)」/g)].map((m) => norm(m[1])).filter(Boolean);
    let poem = poems.find((p) => p.lines.some((l) => quotes.some((q) => norm(l) === q || q.includes(norm(l)))));
    if (!poem) poem = poems.find((p) => p.lines.some((l) => norm(l) === ansNorm));
    const poemNorm = new Set(poem ? poem.lines.map(norm) : []);

    // 只把“原诗里没有、且与正确答案只差一个字”的选项当改字干扰项；
    // 原诗中本来就有的近似句（如《江南》）是正常考点，不动
    const nearIdx = [];
    for (let j = 0; j < opts.length; j++) {
      if (j === idx) continue;
      const n = norm(opts[j]);
      if (!n || n === ansNorm) continue;
      if (poem && poemNorm.has(n)) continue;
      if (editDistance(ansNorm, n) <= NEAR_LIMIT) nearIdx.push(j);
    }
    if (!nearIdx.length) continue;
    // 除了正确答案，其它选项几乎都和它只差一个字 —— 这是原诗排比句考顺序
    // （“鱼戏莲叶东/西/南/北”这类），即使 poem 表没录全也不动
    if (nearIdx.length >= opts.length - 1) continue;

    const used = new Set();
    opts.forEach((o, j) => {
      if (j !== idx && !nearIdx.includes(j)) used.add(norm(o));
    });
    used.add(ansNorm);
    quotes.forEach((q) => used.add(q));

    let replaced = 0;
    const out = opts.slice();
    const doneFrom = [];
    const doneTo = [];
    for (let k = 0; k < nearIdx.length; k++) {
      const j = nearIdx[k];
      const cand = pickReplacement({
        poem,
        answer: ansNorm,
        used,
        pool,
        grade: Number(r.grade) || 0,
        id: Number(r.id) || 0,
        usedCount,
        seq: k
      });
      if (!cand) continue;
      used.add(cand.norm);
      usedCount.set(cand.line, (usedCount.get(cand.line) || 0) + 1);
      out[j] = cand.line;
      doneFrom.push(opts[j]);
      doneTo.push(cand.line);
      replaced += 1;
    }
    if (!replaced) continue;
    upd.run(JSON.stringify(out), r.id);
    result.fixed += 1;
    result.rows.push({ id: r.id, replaced: doneFrom, with: doneTo });
  }
  return result;
}

module.exports = { fixPoemChoiceOptions, norm, editDistance };
