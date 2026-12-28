# -*- coding: utf-8 -*-
"""
从《学霸思维·满分数学》L4 / L5 的 PDF 文本里抽取题目，生成 src/math-mulan.json。
用法： python scripts/extract-mulan-math.py <文本目录> <输出json>
文本目录里需要有 l4-ex.txt / l5-ex.txt / l4-book.txt / l5-book.txt
（由 pypdf 提取：空用户密码，解密后逐页 extract_text）
"""
import sys, os, re, json

LESSON_RE = re.compile(r'^(四年级|五年级)[\s\u3000]*第\s*(\d+)\s*讲[\s\u3000]*([^\s].*?)\s*$')
ANS_HEAD_RE = re.compile(r'^第\s*(\d+)\s*讲[\s\u3000]+(.+?)\s*$')
SIDE_RE = re.compile(r'^(\d{1,2})[\s\u3000]+([\u4e00-\u9fff][\u4e00-\u9fff（）()·—\-]{1,16})\s*$')
TOC_RE = re.compile(r'^第\s*(\d+)\s*讲[\s\u3000]+(.+?)[\s\u3000]*$')

NOISE_RE = re.compile(
    r'^(学霸思维[·•]满分数学|@?北大木兰.{0,8}|北大木兰老师.*|扫码添加.*|巩固与练习|参考答案|答案|题目|题\s*目|'
    r'四年级|五年级|四|五|年|级|A\+|小\s*学|小学|-?\s*全国通用版\s*-?|.\s*学)\s*$'
)
PAGE_NUM_RE = re.compile(r'^\d{1,3}$')

IMAGE_RE = re.compile(
    r'如图|下图|上图|图中|看图|阴影|画图|在图上|如图所示|统计图|统计表|条形图|折线图|扇形图|数轴|钟面|网格|方格图|点子图|线段图|图\s*\d|如下表|下表|左图|右图|图案|按图|图形中|圆中'
)

def fix_text(s):
    s = s.replace('\u2002', ' ').replace('\u3003', ' ').replace('\u3000', ' ').replace('\u2009', ' ')
    s = s.replace('\u00a0', ' ').replace('\u200b', '').replace('\ufeff', '')
    s = s.replace('\t', ' ')
    return s

def is_noise(line):
    t = line.strip()
    if not t:
        return True
    if PAGE_NUM_RE.match(t):
        return True
    if NOISE_RE.match(t):
        return True
    return False

def fix_decimal(s):
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r'(?<=\d)\ufffd(?=\d)', '.', s)
    return s

def dedupe_pairs(s):
    """答案里的数字字符/数字串被重复了两遍：79567956 -> 7956，88.55 -> 8.5"""
    def one(m):
        t = m.group(0)
        n = len(t)
        if n >= 2 and n % 2 == 0:
            if t[:n // 2] * 2 == t:        # 整串重复：79567956 -> 7956
                return t[:n // 2]
            if t[::2] == t[1::2]:          # 逐字重复：88 -> 8
                return t[::2]
        return t
    return re.sub(r'\d+', one, s)

def clean_plain(s):
    s = fix_decimal(fix_text(s))
    s = re.sub(r'[ \t]+', ' ', s)
    return s.strip()

def join_lines(lines):
    out = ''
    for raw in lines:
        t = clean_plain(raw)
        if not t:
            continue
        if not out:
            out = t
        elif re.search(r'[A-Za-z0-9]$', out) and re.match(r'^[A-Za-z0-9]', t):
            out += ' ' + t
        else:
            out += t
    return re.sub(r'\s{2,}', ' ', out).strip()

def clean_question(raw_lines):
    q = join_lines(raw_lines)
    q = fix_decimal(q)
    q = re.sub(r'^[（(]\s*\d+\s*[）)]\s*', '', q)
    q = re.sub(r'\s{2,}', ' ', q).strip()
    return q

def acceptable_question(q):
    if not q or len(q) < 6 or len(q) > 420:
        return False
    if '\ufffd' in q:
        return False
    if re.search(r'\d\s+\d', q):       # 上下结构分数被拉平，无法还原
        return False
    if IMAGE_RE.search(q):
        return False
    if re.search(r'(^|\s)[A-D][\.、．]\s*\S', q):  # 选择题选项已受损
        return False
    return True

def clean_answer(raw):
    a = clean_plain(raw)
    a = re.split(r'(?<=\d)(?=\d+\.?\d*[×÷])', a)[0]
    a = dedupe_pairs(a)
    a = re.sub(r'^答案[:：]\s*', '', a)
    a = re.sub(r'\s{2,}', ' ', a).strip(' ；;')
    return a

def split_pages(path):
    t = open(path, encoding='utf-8').read()
    return re.split(r'\n?===== PAGE \d+ =====\n?', t)

def split_items_line(line):
    """一行里可能并排几道题：（11）... （12）...；按 （数字） 切段"""
    ms = list(re.finditer(r'（(\d+)）', line))
    if not ms:
        return []
    out = []
    for i, m in enumerate(ms):
        start = m.start()
        end = ms[i + 1].start() if i + 1 < len(ms) else len(line)
        out.append((int(m.group(1)), line[start:end].strip()))
    return out

def load_toc(pages):
    """从目录页拿每讲标题：题目目录里 '第 N 讲  标题'"""
    titles = {}
    for p in pages[:8]:
        for raw in p.split('\n'):
            line = fix_text(raw).strip()
            m = TOC_RE.match(line)
            if not m:
                continue
            title = re.sub(r'[\s\u3000]+', ' ', m.group(2)).strip()
            if re.search(r'\.{3,}|\ufffd', title) or len(title) > 20:
                title = re.split(r'[\s]*[\.\u2026\ufffd]{2,}', title)[0].strip()
            if title and int(m.group(1)) not in titles:
                titles[int(m.group(1))] = title
    return titles

def parse_ex_book(path):
    pages = split_pages(path)
    titles = load_toc(pages)
    ans_start = None
    for i, p in enumerate(pages):
        if re.search(r'（\d+）答案[:：]', p):
            ans_start = i
            break
    if ans_start is None:
        return []
    body_pages = pages[:ans_start]
    ans_pages = pages[ans_start:]

    # ---------- 答案 ----------
    answers = {}
    cur_l = None; cur_no = None; mode = None
    for p in ans_pages:
        for raw in p.split('\n'):
            line = fix_text(raw).strip()
            if not line:
                continue
            m = ANS_HEAD_RE.match(line)
            if m and ('讲' in line):
                cur_l = int(m.group(1)); cur_no = None; mode = None
                titles[cur_l] = re.sub(r'\s{2,}', ' ', m.group(2)).strip()
                continue
            if is_noise(line):
                continue
            m = re.match(r'^（(\d+)）答案[:：]\s*(.*)$', line)
            if m and cur_l is not None:
                cur_no = int(m.group(1)); mode = 'ans'
                answers[(cur_l, cur_no)] = {'answer': m.group(2).strip(), 'explain': ''}
                continue
            if cur_l is None or cur_no is None:
                continue
            if re.match(r'^解析[:：]', line):
                mode = 'exp'
                rest = re.sub(r'^解析[:：]\s*', '', line)
                if rest:
                    answers[(cur_l, cur_no)]['explain'] += (' ' if answers[(cur_l, cur_no)]['explain'] else '') + rest
                continue
            if mode == 'ans':
                base_ans = answers[(cur_l, cur_no)]['answer']
                if base_ans and re.search(r'[=＝]|^[（(]?\d+[\d\s\.]*[×÷+\-]', line):
                    mode = 'exp'
                    answers[(cur_l, cur_no)]['explain'] += line
                else:
                    answers[(cur_l, cur_no)]['answer'] += line
            elif mode == 'exp':
                answers[(cur_l, cur_no)]['explain'] += line

    for k, v in answers.items():
        v['answer'] = clean_answer(v['answer'])
        exp = fix_decimal(fix_text(v['explain']))
        v['explain'] = re.sub(r'\s+', ' ', exp).strip()[:600]

    # ---------- 题目 ----------
    questions = {}
    cur_l = None; cur_no = None; cur_lines = []
    def flush():
        if cur_l is not None and cur_no is not None and cur_lines:
            questions[(cur_l, cur_no)] = cur_lines[:]
    for p in body_pages:
        for raw in p.split('\n'):
            line = fix_text(raw).strip()
            if not line:
                continue
            m = LESSON_RE.match(line)
            if m:
                flush(); cur_lines = []
                cur_l = int(m.group(2)); cur_no = None
                if m.group(3):
                    titles.setdefault(cur_l, m.group(3).strip())
                continue
            # 侧边栏 "04 定义新运算"，以及某个讲开头的 "巩固与练习"
            m = SIDE_RE.match(line)
            if m and (int(m.group(1)) == (cur_l or 0) + 1 or (cur_l is None and int(m.group(1)) == 1)):
                flush(); cur_lines = []
                cur_l = int(m.group(1)); cur_no = None
                titles.setdefault(cur_l, m.group(2))
                continue
            if line == '巩固与练习':
                # 新一讲的标题页（前面已有上一讲的题）
                if cur_no is not None and cur_l is not None:
                    flush(); cur_lines = []
                    cur_l += 1; cur_no = None
                continue
            if is_noise(line):
                continue
            pairs = split_items_line(line)
            if pairs and cur_l is not None:
                for no, seg in pairs:
                    if no == 1 and cur_no is not None and cur_no >= 5:
                        # 新一讲（没抓到标题，只看到题号从 1 重新开始）
                        flush(); cur_lines = []
                        cur_l += 1
                    elif cur_no is None or no == cur_no + 1 or no != cur_no:
                        flush()
                    cur_no = no
                    cur_lines = [seg]
                continue
            if cur_no is not None:
                cur_lines.append(line)
    flush()

    out = []
    for (l, n), lines in sorted(questions.items()):
        if (l, n) not in answers:
            continue
        q = clean_question(lines)
        if not acceptable_question(q):
            continue
        a = answers[(l, n)]['answer']
        if not a or len(a) > 300 or '\ufffd' in a:
            continue
        if re.search(r'\d\s+\d', a):
            continue
        out.append({
            'lesson': l, 'no': n,
            'lessonTitle': titles.get(l, '').strip(),
            'prompt': q, 'answer': a,
            'explain': answers[(l, n)]['explain'],
        })
    return out

def eval_expr(text):
    s = text.strip()
    s = re.sub(r'^.*?计算[:：]\s*', '', s)
    s = s.replace('×', '*').replace('÷', '/').replace('（', '(').replace('）', ')')
    s = re.sub(r'\s+', '', s)
    if not s or len(s) > 60 or not re.match(r'^[\d\.\+\-\*/\(\)]+$', s):
        return None
    if '**' in s or '//' in s or '++' in s or '--' in s:
        return None
    try:
        val = eval(s, {'__builtins__': {}}, {})
    except Exception:
        return None
    if not isinstance(val, (int, float)):
        return None
    if isinstance(val, float):
        if abs(val) > 1e9:
            return None
        r = round(val, 6)
        if abs(r - val) > 1e-9:
            return None
        if abs(r - round(r)) < 1e-9:
            return str(int(round(r)))
        return ('%.6f' % r).rstrip('0').rstrip('.')
    return str(val)

def parse_textbook(path):
    pages = split_pages(path)
    lines = []
    for p in pages:
        for raw in p.split('\n'):
            line = fix_text(raw).strip()
            if not line or is_noise(line):
                continue
            lines.append(line)

    out = []
    cur_l = None; cur_title = ''
    in_ex = False
    buf = []
    SEC_RE = re.compile(r'^(小试牛刀|巩固拓展|错题分析|学霸笔记|概念精讲)\s*$')
    SIDETAB_RE = re.compile(r'^(.{2,14}?)第\s*(\d+)\s*讲\s*$')

    def emit(ans_capture):
        q_raw, exp_raw = [], []
        if '解析' in ans_capture:
            pass
        # 从 buffer 里找 解析：/答案：
        # 调用处只在遇到 答案： 时调用
        return

    def flush_answer(ans_line):
        nonlocal buf
        if cur_l is None or not buf:
            buf = []
            return
        joined = '\n'.join(buf)
        # 去掉上一题的残留：从最后一个题号开始
        am = re.search(r'答案[:：]', ans_line)
        answer_part = re.split(r'答案[:：]', ans_line, maxsplit=1)[-1] if am else ''
        pm = re.search(r'解析[:：]', joined)
        if pm:
            q_text = joined[:pm.start()]
            exp_text = joined[pm.end():]
        else:
            q_text = joined
            exp_text = ''
        q = clean_question(q_text.split('\n'))
        if acceptable_question(q):
            first_line = clean_plain(answer_part)
            ans_text = re.split(r'答案[:：]', first_line)[0].strip()
            ans = clean_answer(ans_text)
            if ans and len(ans) <= 200 and '\ufffd' not in ans and not re.search(r'\d\s+\d', ans):
                exp = re.sub(r'\s+', ' ', fix_decimal(clean_plain(exp_text))).strip()[:600]
                out.append({'lesson': cur_l, 'no': 0, 'lessonTitle': cur_title, 'prompt': q, 'answer': ans, 'explain': exp})
        buf = []

    for line in lines:
        m = LESSON_RE.match(line)
        if m:
            cur_l = int(m.group(2)); cur_title = m.group(3).strip()
            continue
        m2 = SIDETAB_RE.match(line)
        if m2 and ('讲' in line):
            cur_l = int(m2.group(2)); cur_title = m2.group(1).strip()
            continue
        if line == '典型例题':
            in_ex = True; buf = []
            continue
        if SEC_RE.match(line):
            in_ex = False; buf = []
            continue
        if not in_ex:
            continue
        mm = re.match(r'^答案[:：]\s*(.+)$', line)
        if mm:
            # 答案后面可能同一行还跟着重复的“答案：X”
            flush_answer(line)
            continue
        # 新题号：清掉上一题没答案的残片
        if re.match(r'^\d+[\.、]\s*', line) and buf and not re.match(r'^\d+[\.、]\s*=?\s*\d', line):
            # 若上一题已经攒了“=”等解析行，这是下一题的题号
            buf = []
        buf.append(line)
    return out

def classify(prompt, answer):
    has_cn = bool(re.search(r'[\u4e00-\u9fff]', prompt))
    if not has_cn and re.search(r'[×÷\+\-]', prompt):
        return 'calc'
    if re.search(r'[\u4e00-\u9fff]', answer) and len(answer) > 6:
        return 'short'
    return 'fill'

def main():
    src_dir, out_path = sys.argv[1], sys.argv[2]
    result = []
    stats = {}
    for grade, tag in [(4, 'l4'), (5, 'l5')]:
        ex = parse_ex_book(os.path.join(src_dir, tag + '-ex.txt'))
        bk = parse_textbook(os.path.join(src_dir, tag + '-book.txt'))
        stats['L%d-ex' % grade] = len(ex)
        stats['L%d-book' % grade] = len(bk)
        for item in ex + bk:
            qtype = classify(item['prompt'], item['answer'])
            ans = item['answer']
            if qtype in ('calc', 'fill'):
                # 纯算式题：用程序复算一遍，答案以复算结果为准（修正原件排版/提取错误）
                v = eval_expr(item['prompt'])
                if v is not None and re.match(r'^[\d\.\-]+$', ans.replace(' ', '')) and len(item['prompt']) <= 60:
                    ans = v
            result.append({
                'grade': grade,
                'subject': '数学',
                'type': qtype,
                'prompt': item['prompt'],
                'answer': ans,
                'lesson': item['lesson'],
                'lessonTitle': item.get('lessonTitle', ''),
                'explain': item.get('explain', ''),
                'source': 'mulan',
            })
    seen = set(); final = []
    for r in result:
        key = (r['grade'], r['prompt'], r['answer'])
        if key in seen:
            continue
        seen.add(key); final.append(r)
    os.makedirs(os.path.dirname(out_path) or '.', exist_ok=True)
    json.dump(final, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    from collections import Counter
    print('stats', stats)
    print('total', len(final), 'by grade/type', dict(Counter((r['grade'], r['type']) for r in final)))
    print('lessons', sorted(set((r['grade'], r['lesson']) for r in final)))

if __name__ == '__main__':
    main()
