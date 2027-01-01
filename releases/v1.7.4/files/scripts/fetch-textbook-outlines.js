'use strict';

/**
 * 从电子课本网（dzkbw.com）抓取 1-6 年级各科上下册教材目录，生成教材大纲骨架：
 *   scripts/textbook-outlines/<subject>-<grade><a|b>.json
 * 只写目录（单元 + 课名），每课 points 留空，由 enrich-textbook-outlines.js 补考点。
 * 已存在且已有 points 的大纲默认不覆盖（--force 除外）。仅维护用，不在运行时执行。
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const OUT = path.join(__dirname, 'textbook-outlines');
const GR = ['yinianji', 'ernianji', 'sannianji', 'sinianji', 'wunianji', 'liunianji'];
const SUBJECTS = [
  { key: 'yuwen', subject: '语文', list: 'bbb', seg: 'yuwen', edition: '统编版', match: null, only33: true },
  { key: 'shuxue', subject: '数学', list: 'rjb', seg: 'shuxue', edition: '人教版', match: null, only33: true },
  { key: 'yingyu', subject: '英语', list: 'rjb', seg: 'yingyu', edition: '人教PEP版', match: /PEP/, only33: true, minGrade: 3 },
  { key: 'kexue', subject: '科学', list: 'jkb', seg: 'kexue', edition: '教科版', match: null },
  { key: 'daofa', subject: '道法', list: 'bbb', seg: 'zhengzhi', edition: '统编版', match: null, only33: true }
];
const force = process.argv.includes('--force');

function get(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, timeout: 20000 }, (r) => {
      if (r.statusCode >= 400) { r.resume(); return rej(new Error('HTTP ' + r.statusCode + ' ' + url)); }
      const bufs = [];
      r.on('data', (d) => bufs.push(d));
      r.on('end', () => {
        const buf = Buffer.concat(bufs);
        try { res(new TextDecoder('gbk').decode(buf)); } catch { res(buf.toString('utf8')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout ' + url)));
    req.on('error', rej);
  });
}

function htmlLines(h) {
  const t = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '\n');
  return t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function parseToc(subjectKey, lines) {
  const units = [];
  let cur = null;
  const pushLesson = (title, points = []) => {
    if (!cur) { cur = { title: '准备', lessons: [] }; units.push(cur); }
    cur.lessons.push({ title, points });
  };
  const CJK_UNIT = /^第[一二三四五六七八九十]+单元/;
  const MATH_UNIT = /^[一二三四五六七八九十]{1,2}(?:[\s　]+|、)\S/;
  for (const raw of lines) {
    let line = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (subjectKey === 'yuwen') {
      if (CJK_UNIT.test(line)) { cur = { title: line, lessons: [] }; units.push(cur); continue; }
      if (/^(习作|口语交际|例文|综合性学习|写话)/.test(line)) continue;
      if (/^快乐读书吧/.test(line)) { pushLesson(line.replace(/^快乐读书吧\s*/, '快乐读书吧：')); continue; }
      if (/^语文园地/.test(line)) { pushLesson(line); continue; }
      if (/^\d+\*?\s*/.test(line)) { pushLesson(line); continue; }
      // 其他行：若像单元前活动（我上学了）或上一课的小标题
      if (!cur || !cur.lessons.length) { pushLesson(line); continue; }
      const last = cur.lessons[cur.lessons.length - 1];
      if (/^[（(]/.test(line)) continue;
      last.title = last.title.includes('（') ? last.title.replace(/）$/, '、' + line + '）') : last.title + '（' + line + '）';
      continue;
    }
    if (subjectKey === 'shuxue') {
      if (MATH_UNIT.test(line) || /^\d+[\s　]+\S/.test(line)) { cur = { title: line, lessons: [] }; units.push(cur); continue; }
      if (/^[☆★]/.test(line)) {
        let u = units.find((x) => x.title === '综合与实践');
        if (!u) { u = { title: '综合与实践', lessons: [] }; units.push(u); }
        u.lessons.push({ title: line.replace(/^[☆★]\s*/, ''), points: [] });
        continue;
      }
      pushLesson(line);
      continue;
    }
    if (subjectKey === 'kexue' || subjectKey === 'daofa') {
      if (CJK_UNIT.test(line)) { cur = { title: line, lessons: [] }; units.push(cur); continue; }
      if (subjectKey === 'kexue' && !/^\d+[.、．]/.test(line) && !/^[（(]/.test(line)) {
        // 旧版教科版目录用“单元名（无第X单元前缀）”分单元
        cur = { title: line, lessons: [] }; units.push(cur); continue;
      }
      pushLesson(line);
      continue;
    }
    if (subjectKey === 'yingyu') {
      if (/^(Unit\s*\d+|Revision\b|Recycle\s*\d*)/i.test(line)) {
        cur = { title: line, lessons: [] }; units.push(cur);
        if (/^Revision/i.test(line)) cur.lessons.push({ title: line + ' 复习', points: [] });
        continue;
      }
      if (/^(Appendix|Words\b|Useful expressions|Songs\b|Chants\b|The alphabet|Phonics|Glossary|Proverbs)/i.test(line)) continue;
      if (/^Part\s+[ABC]\b/i.test(line)) { pushLesson(line); continue; }
      if (cur && cur.lessons.length) {
        const last = cur.lessons[cur.lessons.length - 1];
        last.title += ' — ' + line;
      }
      continue;
    }
  }
  // 数学/英语可能有“只有单元名、没有课时”的新教材目录，保留给后续按知识点拆分；其余清掉空单元
  if (subjectKey === 'shuxue' || subjectKey === 'yingyu') return units;
  return units.filter((u) => u.lessons.length > 0);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const s of SUBJECTS) {
    for (let g = 1; g <= 6; g++) {
      if (s.minGrade && g < s.minGrade) continue;
      const listUrl = `http://www.dzkbw.com/books/${s.list}/${GR[g - 1]}-${s.seg}/`;
      let h = '';
      try { h = await get(listUrl); } catch (e) { console.error('列表抓取失败', s.key, g, e.message); continue; }
      const items = [];
      const re = /<LI><A[^>]*href="(\/books\/[^"]+)"[^>]*>.*?title="([^"]+)"/g;
      let m;
      while ((m = re.exec(h))) items.push([m[1], m[2]]);
      const filtered = items.filter(([u, t]) => {
        if (s.match && !s.match.test(t)) return false;
        if (s.only33) {
          const code = u.split('/').filter(Boolean)[3] || '';
          if (/^w/i.test(code)) return false; // 五四制
        }
        if (s.key === 'yuwen' && !/部编版/.test(t)) return false;
        return true;
      });
      const yr = (t) => { const mm = t.match(/(20\d\d)[春秋]版/); return mm ? Number(mm[1]) : 0; };
      const pick = (termRe) => filtered.filter(([u, t]) => termRe.test(t)).sort((a, b) => yr(b[1]) - yr(a[1]))[0];
      for (const [term, re2] of [['A', /上册/], ['B', /下册/]]) {
        const it = pick(re2);
        if (!it) { console.log('— 无教材', s.key, g, term); continue; }
        const [href, title] = it;
        const key = `${s.key}-${g}${term.toLowerCase()}`;
        const file = path.join(OUT, key + '.json');
        if (!force && fs.existsSync(file)) {
          try {
            const old = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (old.units && old.units.some((u) => u.lessons.some((l) => l.points && l.points.length))) { console.log('跳过已有大纲', key, old.book); continue; }
          } catch { /* 重抓 */ }
        }
        let bh = '';
        try { bh = await get('http://www.dzkbw.com' + href); } catch (e) { console.error('书页抓取失败', key, e.message); continue; }
        const ls = htmlLines(bh);
        const idx = ls.findIndex((x) => x.includes('电子课本目录'));
        if (idx < 0) { console.error('没找到目录', key); continue; }
        const toc = [];
        for (let i = idx + 1; i < ls.length; i++) {
          const l = ls[i];
          if (/电子课本$/.test(l) && !/目录|搜索|关注/.test(l)) break;
          if (l.startsWith('关注公众号')) continue;
          toc.push(l);
        }
        const units = parseToc(s.key, toc);
        const nLes = units.reduce((a, u) => a + u.lessons.length, 0);
        const yearTag = (title.match(/\((20\d\d[春秋]版)\)/) || [])[1] || '';
        const ed = `${s.edition}${yearTag ? ' ' + yearTag : ''}${term === 'B' && !yearTag ? '（现行版，新教材未出）' : ''}`;
        const out = {
          subject: s.subject,
          grade: g,
          term,
          book: `小学${'一二三四五六'[g - 1]}年级${term === 'A' ? '上册' : '下册'}`,
          edition: ed,
          source: 'dzkbw.com' + href,
          units
        };
        fs.writeFileSync(file, JSON.stringify(out, null, 1));
        console.log(`✓ ${key} ${s.subject}${g}${term} ${ed}：${units.length} 单元 ${nLes} 课`);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
