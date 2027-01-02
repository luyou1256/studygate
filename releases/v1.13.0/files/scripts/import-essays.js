'use strict';
/**
 * 从「5年级上册语文 范文展示+名师点评+素材积累」docx 里提取佳作，
 * 生成 src/essays.json（标题、正文段落、按段落对应的旁批、名师点评）。
 *
 * 用法：
 *   node scripts/import-essays.js                # 用默认目录
 *   node scripts/import-essays.js "D:\范文目录"   # 指定目录
 *
 * 维护脚本，不在运行时使用。范文目录里的文档格式很乱（每篇重复两遍、
 * 部分标题与点评粘连、正文和旁批放在文本框里或普通段落里），
 * 这里做了去重、去水印、拆分粘连标题、旁批按段落对齐。
 */
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');

const DEFAULT_DIR = 'C:/baidunetdiskdownload/【5】5年级上册语文/【单元作文】5年级上册语文 范文展示+名师点评+素材积累';
const DIR = process.argv[2] || DEFAULT_DIR;
const OUT = path.join(__dirname, '..', 'src', 'essays.json');
const MINUTES = 40;

const UNIT_TITLES = {
  1: '我的心爱之物', 2: '“漫画”老师', 3: '缩写故事', 4: '二十年后的家乡',
  5: '介绍一种事物', 6: '我想对您说', 8: '推荐一本书'
};

// ---------------------------------------------------------------- docx 读取
function readXml(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  const total = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < total; n++) {
    const method = buf.readUInt16LE(off + 10), comp = buf.readUInt32LE(off + 20);
    const nl = buf.readUInt16LE(off + 28), el = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32);
    const lo = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nl).toString('utf8');
    if (name === 'word/document.xml') {
      const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28);
      const data = buf.slice(lo + 30 + lnl + lel, lo + 30 + lnl + lel + comp);
      return method === 0 ? data.toString('utf8') : zlib.inflateRawSync(data).toString('utf8');
    }
    off += 46 + nl + el + cl;
  }
  throw new Error('document.xml not found: ' + file);
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\u00a0/g, ' ');
}

function rawText(xml) {
  let o = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/?>|<w:cr\b[^>]*\/?>|<w:tab\b[^>]*\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[1] != null) o += decodeXml(m[1]);
    else if (/^<w:tab/.test(m[0])) o += '\t';
    else o += '\n';
  }
  return o;
}

function parasOf(xml) {
  const out = [];
  const re = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let m;
  while ((m = re.exec(xml))) {
    const t = rawText(m[0]).replace(/[ \t]+$/gm, '').replace(/^[ \t]+/gm, '');
    if (t.trim()) out.push(t);
  }
  return out;
}

/** 顶层段落（含锚定在段落里的文本框） */
function topBlocks(xml) {
  const bodyStart = xml.indexOf('<w:body>');
  const n = xml.length;
  let i = xml.indexOf('<w:p', bodyStart);
  const blocks = [];
  while (i >= 0 && i < n) {
    const ch = xml[i + 4];
    if (ch !== ' ' && ch !== '>') { i = xml.indexOf('<w:p', i + 4); continue; }
    let depth = 0, j = i;
    while (j < n) {
      const no = xml.indexOf('<w:p', j), nc = xml.indexOf('</w:p>', j);
      if (nc < 0) break;
      if (no >= 0 && no < nc) {
        const c2 = xml[no + 4];
        if (c2 === ' ' || c2 === '>') { depth++; j = no + 4; continue; }
        j = no + 4; continue;
      }
      depth--; j = nc + 6;
      if (depth === 0) break;
    }
    const pXml = xml.slice(i, j);
    const outer = pXml.replace(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g, '');
    const text = rawText(outer).trim();
    const boxes = [];
    const re = /<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/g;
    let m;
    while ((m = re.exec(pXml))) {
      const before = pXml.slice(0, m.index);
      const ext = [...before.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].pop();
      boxes.push({ cx: ext ? Number(ext[1]) : 0, paras: parasOf(m[1]) });
    }
    blocks.push({ text, boxes });
    i = xml.indexOf('<w:p', j);
  }
  return blocks;
}

// ---------------------------------------------------------------- 文本清理
const WATERMARK = /\[来源[:：][^\]]*\]/g;
// 圈码：①-⑳、❶-❿、⓫-⓿ 等批注编号
const CIRCLED_RE = /[\u2460-\u24FF\u2776-\u2793]/g;

const FIXES = [
  ['好伙伴一书包', '好伙伴——书包'],
  ['攥蓄罐', '储蓄罐'], ['儲蓄罐', '储蓄罐'], ['介紹', '介绍'],
  ['洗农机', '洗衣机'], ['洗上衣机', '洗衣机'],
  ['曲默嘴', '幽默嘴'], ['实出了变化', '突出了变化'],
  ['一本书一爱的教育》', '一本书——《爱的教育》'],
  ['过渡旬', '过渡句'], ['起.了承上启下', '起了承上启下']
];

function fixTypos(s) {
  let t = s;
  for (const [a, b] of FIXES) t = t.split(a).join(b);
  return t;
}

function cleanText(s) {
  return fixTypos(String(s || '').replace(WATERMARK, '').replace(/\u3000/g, ' ').replace(/[ \t]+$/gm, '').replace(/^[ \t]+/gm, '')).trim();
}

function stripMarks(s) {
  return fixTypos(String(s || '').replace(CIRCLED_RE, '')).replace(/\s+/g, ' ').trim();
}

/** 一段文字里可能用空格/制表符/换行把多段并在一起，拆回独立段落 */
function splitBodyText(t) {
  return String(t || '')
    .split(/\n+|\t+|\s{2,}/)
    .flatMap((x) => x.split(/(?<=[。！？][”’」』])\s+(?=\S)|(?<=[。！？])\s+(?=\S)/))
    .map((x) => stripMarks(x))
    .filter(Boolean);
}

function bodyParagraphs(rawParas) {
  const out = [];
  for (const p of rawParas) {
    const t = cleanText(p);
    if (!t) continue;
    for (const seg of splitBodyText(t)) out.push(seg);
  }
  return out;
}

// ---------------------------------------------------------------- 提取
const isMarker = (text) => /^佳作[一二三四五六七八九十]+/.test(text.trim());
const isReviewStart = (text) => /^(名师点评|名师总评|总评|思路借鉴|名师评析|点评)[:：]?\s*/.test(text.trim());

/** 把段落里粘着的「佳作N：」拆成单独事件 */
function splitEmbedded(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.boxes.length) { out.push(b); continue; }
    const idx = b.text.search(/佳作[一二三四五六七八九十]+[:：]?/);
    if (idx > 0) {
      out.push({ text: b.text.slice(0, idx).trim(), boxes: [] });
      out.push({ text: b.text.slice(idx).trim(), boxes: [] });
    } else out.push(b);
  }
  return out;
}

function looksLikeTitle(t) {
  const s = t.replace(/\s+/g, '');
  if (!s || s.length > 24) return false;
  if (/[。！？!?，,；;：:]/.test(s)) return false;
  if (/^(名师|思路|总评|点评|佳作|例文|来源|第[一二三四五六七八九十]+单元|统编版|人教|语文)/.test(s)) return false;
  return true;
}

function extractFile(file, unit) {
  let blocks = splitEmbedded(topBlocks(readXml(file)));

  // 起始：前 6 个单元有「佳作点评」小标题，第 8 单元直接从「四、例文导航」开始
  let start = blocks.findIndex((b) => /^佳作点评$/.test(b.text.trim()));
  if (unit === 8 || start < 0) start = blocks.findIndex((b) => /例文导航/.test(b.text));
  if (start < 0) throw new Error('未找到佳作起始位置：' + file);

  // 拍平成事件流
  const events = [];
  for (let bi = start; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const t = cleanText(b.text);
    if (t) events.push({ type: 'p', text: t });
    const seen = new Set();
    for (const bx of b.boxes) {
      const ps = bx.paras.map((x) => cleanText(x)).filter(Boolean);
      const sig = ps.join('\n');
      if (!sig || seen.has(sig)) continue;
      seen.add(sig);
      events.push({ type: 'box', cx: bx.cx, paras: ps, sig });
    }
  }
  // 去重 & 去水印
  const evs = [];
  for (const ev of events) {
    if (ev.type === 'box') {
      const prev = evs[evs.length - 1];
      if (prev && prev.type === 'box' && prev.sig === ev.sig) continue;
      evs.push(ev);
    } else {
      if (/^\[?来源[:：]/.test(ev.text)) continue;
      evs.push(ev);
    }
  }

  const essays = [];
  let cur = null;
  let reviewOpen = false;
  let pendingNotes = [];
  let pendingReviewPrefix = '';

  const startEssay = (title) => {
    cur = { title: title || '', paras: [], notes: [], review: [] };
    essays.push(cur);
    reviewOpen = false;
  };
  const attachNotes = (texts) => {
    const list = texts.map(stripMarks).filter(Boolean);
    // 相邻重复的点评只留一条（原文里有重复录入）
    const uniq = [];
    for (const x of list) if (uniq[uniq.length - 1] !== x) uniq.push(x);
    if (!uniq.length) return;
    if (cur && cur.paras.length && !cur.notes.length) cur.notes = uniq;
    else if (cur && cur.paras.length && cur.notes.length) cur.notes.push(...uniq);
    else pendingNotes.push(...uniq);
  };

  const nextIsBody = (i) => {
    const nx = evs[i + 1];
    if (!nx) return false;
    if (nx.type === 'box') return nx.cx >= 7 * 360000;
    return nx.text.replace(/\s+/g, '').length > 30;
  };

  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];

    if (ev.type === 'box') {
      const wide = ev.cx >= 7 * 360000;
      if (!wide) { attachNotes(ev.paras); continue; }
      const ps = bodyParagraphs(ev.paras);
      if (!ps.length) continue;
      if (!cur || cur.paras.length) startEssay('');
      cur.title = ps[0];
      cur.paras = ps.slice(1);
      if (!cur.notes.length && pendingNotes.length) {
        cur.notes = pendingNotes;
        pendingNotes = [];
      }
      continue;
    }

    let text = ev.text;
    if (isMarker(text)) {
      const rest = text.replace(/^.*?佳作[一二三四五六七八九十]+[:：]?\s*/, '').trim();
      startEssay('');
      if (!rest) continue;
      text = rest;
    }
    if (!text) continue;

    if (isReviewStart(text)) {
      if (!cur) continue;
      reviewOpen = true;
      const m = text.match(/^(名师点评|名师总评|总评|思路借鉴|名师评析|点评)[:：]?\s*/);
      const tag = m ? m[1] : '';
      const rest = text.slice(m ? m[0].length : 0).trim();
      pendingReviewPrefix = /总评/.test(tag) ? '总评：' : '';
      if (rest) cur.review.push(stripMarks(pendingReviewPrefix + rest));
      continue;
    }

    if (reviewOpen) {
      if (looksLikeTitle(text) && nextIsBody(i)) { startEssay(text); continue; }
      if (cur) cur.review.push(stripMarks(text));
      continue;
    }

    if (!cur) { startEssay(text); continue; }
    if (!cur.paras.length && !cur.title) { cur.title = text; continue; }
    if (looksLikeTitle(text) && cur.paras.length && nextIsBody(i)) { startEssay(text); continue; }
    for (const seg of splitBodyText(text)) cur.paras.push(seg);
  }

  // 收尾
  const result = [];
  for (const e of essays) {
    e.title = stripMarks(e.title).replace(/^[:：]\s*/, '');
    e.paras = e.paras.map(stripMarks).filter(Boolean);
    // 正文末尾粘着的「点评：…… / 总评：……」拆到点评里
    const extra = [];
    e.paras = e.paras.map((p) => {
      const mm = p.match(/^(.*?)(?:名师点评|名师总评)[:：]\s*(.+)$/);
      if (mm && mm[1].trim().length >= 8) { extra.push(stripMarks(mm[2])); return stripMarks(mm[1]); }
      return p;
    });
    let review = extra.concat(e.review);
    review = review.filter(Boolean);
    if (!e.title || !e.paras.length) continue;
    result.push({
      title: e.title,
      paragraphs: e.paras,
      notes: e.notes,
      review: review.join('\n')
    });
  }
  return result;
}

/** 把 N 条旁批按顺序对到 M 个段落上（对不齐时近似分布） */
function alignNotes(paras, notes) {
  const n = paras.length, m = notes.length;
  const out = Array.from({ length: n }, () => []);
  if (!m) return out;
  for (let j = 0; j < m; j++) {
    let idx;
    if (m === 1) idx = 0;
    else if (m <= n) idx = Math.floor((j * (n - 1)) / (m - 1));
    else idx = Math.floor((j * n) / m);
    idx = Math.max(0, Math.min(n - 1, idx));
    out[idx].push(notes[j]);
  }
  return out;
}

function main() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.docx') && !f.startsWith('~$')).sort();
  const list = [];
  for (const f of files) {
    const um = f.match(/第(\d+)单元/);
    const unit = um ? Number(um[1]) : 0;
    let essays;
    try {
      essays = extractFile(path.join(DIR, f), unit);
    } catch (err) {
      console.error(`[跳过] ${f}：${err.message}`);
      continue;
    }
    console.log(`第${unit}单元：${essays.length} 篇  (${f.slice(0, 34)}…)`);
    essays.forEach((e, i) => {
      list.push({
        id: unit * 100 + i + 1,
        grade: 5,
        term: 'A',
        unit,
        unitTitle: UNIT_TITLES[unit] || '',
        seq: i + 1,
        title: e.title,
        paragraphs: e.paragraphs,
        notes: alignNotes(e.paragraphs, e.notes),
        review: e.review,
        minutes: MINUTES
      });
    });
  }
  // 只重建 5 年级上册范文；essays.json 里已有的其他年级、其他册（4/6 年级上下册、5 年级下册等）原样保留
  let others = [];
  try {
    const old = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    if (Array.isArray(old)) others = old.filter((x) => !(Number(x.grade) === 5 && (x.term || 'A') === 'A'));
  } catch {
    /* 首次生成或旧文件损坏：没有可保留内容 */
  }
  const merged = others.concat(list).sort((a, b) => a.grade - b.grade || (a.term === b.term ? 0 : a.term === 'A' ? -1 : 1) || a.unit - b.unit || a.seq - b.seq);
  fs.writeFileSync(OUT, JSON.stringify(merged, null, 1), 'utf8');
  const byUnit = [...new Set(list.map((x) => x.unit))].map((u) => `第${u}单元 ${list.filter((x) => x.unit === u).length} 篇`).join('，');
  console.log(`5 年级共 ${list.length} 篇（另保留其他年级 ${others.length} 篇）→ ${OUT}`);
  console.log(byUnit);
}

main();
