/* 家长端「题库」页：题目浏览 + 审题模式（被 parent.html 引入） */
(function () {
  const LETTERS = 'ABCDEFGH';
  const S = {
    inited: false,
    mode: 'browse',
    grade: '',
    subject: '',
    type: '',
    q: '',
    status: 'all',
    page: 1,
    size: 30,
    data: { rows: [], total: 0, page: 1, pages: 1, size: 30, counts: { all: 0, pending: 0, approved: 0, flagged: 0 } },
    typesKey: '',
    expanded: {},
    editRow: null,
    editFromReview: false,
    rv: null,
    rvCounts: null,
    rvDone: false,
    rvLoading: false,
    rvError: '',
    rvMsg: '',
    rvNeedKey: false,
    rvAi: null,
    rvBusy: false,
    rvAiLoading: false
  };

  const el = (id) => document.getElementById(id);
  function setMsg(t) {
    const e = el('bkMsg');
    if (e) e.textContent = t || '';
  }

  function filterQS(includeStatus) {
    const p = new URLSearchParams();
    if (S.grade) p.set('grade', S.grade);
    if (S.subject) p.set('subject', S.subject);
    if (S.type) p.set('type', S.type);
    if (S.q) p.set('q', S.q);
    if (includeStatus && S.status && S.status !== 'all') p.set('status', S.status);
    return p.toString();
  }

  function initBank() {
    const g = el('bkGrade');
    g.innerHTML =
      '<option value="">全部年级</option>' +
      ['一', '二', '三', '四', '五', '六', '七', '八', '九']
        .map((c, i) => '<option value="' + (i + 1) + '">' + c + '年级</option>')
        .join('');
    S.grade = overview && overview.grade ? String(overview.grade) : '';
    g.value = S.grade;
    S.inited = true;
  }

  function readFilters(resetPage) {
    const g = el('bkGrade').value;
    const sub = el('bkSubject').value;
    // 换年级/科目后，原来选的题型可能不存在，先清掉
    if (g !== S.grade || sub !== S.subject) {
      S.type = '';
      el('bkType').value = '';
    }
    S.grade = g;
    S.subject = sub;
    S.type = el('bkType').value;
    S.q = el('bkQ').value.trim();
    S.status = el('bkStatus').value;
    if (resetPage) S.page = 1;
  }

  function applyCounts(c) {
    if (!c) return;
    el('bankProgress').textContent =
      '已审 ' + (c.approved || 0) + ' · 存疑 ' + (c.flagged || 0) + ' · 未审 ' + (c.pending || 0) + '（共 ' + (c.all || 0) + ' 题）';
  }

  function updateTypeOptions(types) {
    const sel = el('bkType');
    const list = [{ type: '', label: '全部题型', n: (types || []).reduce((a, b) => a + (b.n || 0), 0) }].concat(types || []);
    const key = JSON.stringify(list);
    if (S.typesKey === key) return;
    S.typesKey = key;
    sel.innerHTML = list
      .map((t) => '<option value="' + esc(t.type) + '">' + esc(t.label) + '（' + t.n + '）</option>')
      .join('');
    if ([...sel.options].some((o) => o.value === S.type)) sel.value = S.type;
    else {
      sel.value = '';
      S.type = '';
    }
  }

  function statusPill(st) {
    if (st === 'approved') return '<span class="pill ok">已审</span>';
    if (st === 'flagged') return '<span class="pill hot">存疑</span>';
    return '<span class="pill">未审</span>';
  }

  function optionsHtml(q, highlight) {
    const opts = q.options;
    if (!Array.isArray(opts) || !opts.length) return '';
    const right = Number(q.answer);
    if (typeof opts[0] === 'string') {
      return (
        '<div class="rvOptions">' +
        opts
          .map((o, i) => {
            const ok = highlight && i === right;
            return '<div class="rvOpt' + (ok ? ' right' : '') + '">' + LETTERS[i] + '. ' + esc(o) + (ok ? ' ✓' : '') + '</div>';
          })
          .join('') +
        '</div>'
      );
    }
    return (
      '<div class="rvOptions">' +
      opts
        .map(
          (o, i) =>
            '<div class="rvOpt">' +
            LETTERS[i] +
            '. ' +
            esc(o && typeof o === 'object' ? Object.values(o).join(' — ') : o) +
            '</div>'
        )
        .join('') +
      '</div>'
    );
  }

  function aiInfoHtml(ai, withButtons) {
    if (!ai) return '';
    const display = ai.ai_display || ai.ai_answer || '';
    if (!display) return '';
    let matches = null;
    if (ai.ai_matches_current !== undefined && ai.ai_matches_current !== null) matches = ai.ai_matches_current;
    else if (ai.matches_current === true || ai.matches_current === false) matches = ai.matches_current;
    let comparable = null;
    if (ai.ai_comparable !== undefined && ai.ai_comparable !== null) comparable = ai.ai_comparable;
    else if (ai.comparable !== undefined && ai.comparable !== null) comparable = ai.comparable;

    let badge = '';
    if (comparable === false) badge = '<span class="pill">无法自动比对</span>';
    else if (matches === true) badge = '<span class="pill ok">与现有答案一致</span>';
    else if (matches === false) badge = '<span class="pill hot">与现有答案不一致</span>';
    const cls = matches === true ? ' good' : matches === false ? ' bad' : '';
    let html = '<div class="bkBlock rvAi' + cls + '">';
    html += '<div class="row" style="gap:8px"><b>AI 重算答案：</b><span class="bkAnswer">' + esc(display) + '</span>' + badge + '</div>';
    if (ai.ai_explanation) html += '<div style="margin-top:6px"><b>AI 解析：</b>' + esc(ai.ai_explanation) + '</div>';
    const conf = ai.ai_confidence;
    const note = ai.ai_note || '';
    if ((conf != null && conf !== '') || note) {
      html +=
        '<div class="muted" style="margin-top:4px">' +
        (conf != null && conf !== '' ? 'AI 把握：' + Math.round(Number(conf) * 100) + '%' : '') +
        (note ? (conf != null && conf !== '' ? ' · ' : '') + esc(note) : '') +
        '</div>';
    }
    if (withButtons && comparable !== false) {
      html +=
        '<div class="row" style="margin-top:8px"><button class="ghost" onclick="rvAdopt()"' +
        (S.rvBusy ? ' disabled' : '') +
        '>采纳 AI 答案</button></div>';
    }
    html += '</div>';
    return html;
  }

  // 图形题配图：内联 SVG 走 img + data URI，不执行脚本
  function figureHtml(f) {
    if (!f) return '';
    return '<div class="bkBlock" style="text-align:center;background:#f8fafc;padding:10px">' +
      '<img alt="题目配图" style="display:block;margin:0 auto;max-width:100%;max-height:340px;border-radius:8px" ' +
      'src="data:image/svg+xml;charset=utf-8,' + encodeURIComponent(f) + '"></div>';
  }

  function detailHtml(q) {
    let h = '';
    h += figureHtml(q.figure);
    if (q.passage) {
      h +=
        '<div class="bkBlock"><b>' +
        (q.type === 'reading' ? '阅读材料' : '材料/出处') +
        '：</b>\n' +
        esc(q.passage) +
        '</div>';
    }
    h += '<div class="bkBlock"><b>完整题干：</b>\n' + esc(q.prompt) + '</div>';
    h += optionsHtml(q, true);
    h += '<div class="bkBlock"><b>标准答案：</b><span class="bkAnswer">' + esc(q.answer_display) + '</span></div>';
    if (q.explanation) h += '<div class="bkBlock"><b>解析：</b>\n' + esc(q.explanation) + '</div>';
    if (q.hint) h += '<div class="bkBlock"><b>提示：</b>' + esc(q.hint) + '</div>';
    if (q.ai_answer) h += aiInfoHtml(q, false);
    return h;
  }

  function renderList() {
    const d = S.data;
    el('bkListInfo').textContent = '共 ' + d.total + ' 题，第 ' + d.page + ' / ' + d.pages + ' 页';
    el('bkPager').innerHTML =
      '<button class="ghost" onclick="bankPage(-1)"' +
      (d.page <= 1 ? ' disabled' : '') +
      '>上一页</button><span class="muted">' +
      d.page +
      ' / ' +
      d.pages +
      '</span><button class="ghost" onclick="bankPage(1)"' +
      (d.page >= d.pages ? ' disabled' : '') +
      '>下一页</button>';

    const rows = (d.rows || [])
      .map((q, i) => {
        const seq = (d.page - 1) * d.size + i + 1;
        const st = q.review_status || 'pending';
        const ops = [];
        ops.push('<button class="ghost" onclick="bankToggleExpand(' + q.id + ')">' + (S.expanded[q.id] ? '收起' : '展开') + '</button>');
        ops.push('<button class="ghost" onclick="qEditOpen(' + q.id + ')">编辑</button>');
        if (st !== 'pending') ops.push('<button class="ghost" onclick="bankWithdraw(' + q.id + ')">撤回</button>');
        let html =
          '<tr>' +
          '<td>' + seq + '</td>' +
          '<td><div class="bkPrompt">' + esc(q.prompt) + '</div><div class="bkSub">#' + q.id + ' · ' + q.grade + ' 年级 ' + esc(q.subject) + (q.passage ? ' · 有材料' : '') + (q.figure ? ' · 有配图' : '') + ' · ' + (q.value || 2) + ' 分</div></td>' +
          '<td>' + esc(q.type_label || q.type) + '</td>' +
          '<td>' + esc(q.answer_display) + '</td>' +
          '<td>' + statusPill(st) + '</td>' +
          '<td><div class="bkOps">' + ops.join('') + '</div></td>' +
          '</tr>';
        if (S.expanded[q.id]) {
          html += '<tr class="bkExpand"><td colspan="6">' + detailHtml(q) + '</td></tr>';
        }
        return html;
      })
      .join('');
    el('bkBody').innerHTML = rows || '<tr><td colspan="6" class="muted">这个条件下没有题目</td></tr>';
  }

  async function loadList() {
    try {
      const url = '/api/parent/questions/list?' + filterQS(true) + '&page=' + S.page + '&size=' + S.size;
      const d = await api(url);
      if (d.error) {
        setMsg(d.error);
        return;
      }
      S.data = d;
      S.page = d.page;
      updateTypeOptions(d.types);
      applyCounts(d.counts);
      renderList();
    } catch (e) {
      setMsg('加载题库失败：' + (e && e.message ? e.message : e));
    }
  }

  async function refreshMeta() {
    try {
      const m = await api('/api/parent/questions/review-stats?' + filterQS(false));
      if (m && m.counts) {
        applyCounts(m.counts);
        updateTypeOptions(m.types);
      }
      return m;
    } catch (e) {
      return null;
    }
  }

  function renderReview() {
    const box = el('rvBody');
    if (!box) return;
    if (S.rvLoading) {
      box.innerHTML = '<div class="muted">正在随机抽题…</div>';
      return;
    }
    if (S.rvError) {
      box.innerHTML =
        '<div class="err">' + esc(S.rvError) + '</div><div class="row" style="margin-top:10px"><button class="ghost" onclick="bankReloadRandom()">重试</button></div>';
      return;
    }
    if (S.rvDone) {
      const c = S.rvCounts || {};
      const typeSel = el('bkType');
      const typeText =
        S.type && typeSel && typeSel.selectedOptions[0] ? typeSel.selectedOptions[0].textContent.split('（')[0] : '';
      const scope = [(S.grade ? S.grade + ' 年级' : '全部年级'), S.subject || '全部科目', typeText].filter(Boolean).join(' · ');
      box.innerHTML =
        '<div class="rvBig">这个范围已全部审完</div>' +
        '<div class="muted">范围：' + esc(scope) + '；已审 ' + (c.approved || 0) + '，存疑 ' + (c.flagged || 0) + '。</div>' +
        '<div class="row" style="margin-top:14px">' +
        '<button class="ghost" onclick="bankSetMode(\'browse\')">去题目浏览</button>' +
        '<button class="ghost" onclick="bankReloadRandom()">再抽一次</button>' +
        '<button class="ghost danger" onclick="reviewReset()">清空本范围审题记录</button>' +
        '</div>';
      return;
    }
    const q = S.rv;
    if (!q) {
      box.innerHTML = '<div class="muted">还没有抽到题目</div>';
      return;
    }
    const st = q.review_status || 'pending';
    let html =
      '<div class="rvMeta"><span class="pill">#' + q.id + '</span><span>' + q.grade + ' 年级 · ' + esc(q.subject) + ' · ' + esc(q.type_label || q.type) + '</span>' + statusPill(st) + '</div>';
    if (q.figure) html += '<div style="text-align:center;background:#f8fafc;border-radius:10px;padding:10px;margin-top:10px"><img alt="题目配图" style="max-width:100%;max-height:340px;border-radius:8px" src="data:image/svg+xml;charset=utf-8,' + encodeURIComponent(q.figure) + '"></div>';
    if (q.passage) {
      html += '<div class="rvBox"><b>' + (q.type === 'reading' ? '阅读材料' : '材料/出处') + '：</b>\n' + esc(q.passage) + '</div>';
    }
    html += '<div class="rvQ">' + esc(q.prompt) + '</div>';
    html += optionsHtml(q, true);
    html += '<div class="rvBox"><b>当前标准答案：</b><span class="bkAnswer">' + esc(q.answer_display) + '</span></div>';
    if (q.explanation) html += '<div class="rvBox"><b>解析：</b>\n' + esc(q.explanation) + '</div>';
    if (q.hint) html += '<div class="rvBox"><b>提示：</b>' + esc(q.hint) + '</div>';
    if (S.rvAi) html += aiInfoHtml(S.rvAi, true);
    if (S.rvAiLoading) {
      html += '<div class="rvBox"><span class="muted">AI 正在重算答案，请稍等…（大约 10～30 秒，不要重复点）</span></div>';
    }
    if (S.rvMsg) {
      html +=
        '<div class="' +
        (S.rvNeedKey ? 'warn' : 'muted') +
        '" style="margin-top:8px">' +
        esc(S.rvMsg) +
        (S.rvNeedKey
          ? ' <button class="ghost" style="padding:3px 8px;font-size:12px" onclick="showTab(\'settings\')">去设置填 Key</button>'
          : '') +
        '</div>';
    }
    html +=
      '<div class="rvBtns">' +
      '<button class="btn-ok" onclick="rvApprove()"' + (S.rvBusy ? ' disabled' : '') + '>✓ 已审</button>' +
      '<button class="btn-warn" onclick="rvFlag()"' + (S.rvBusy || S.rvAiLoading ? ' disabled' : '') + '>存疑 · 让 AI 重算</button>' +
      '<button class="ghost" onclick="qEditOpen(' + q.id + ', true)"' + (S.rvBusy ? ' disabled' : '') + '>编辑</button>' +
      '</div>';
    box.innerHTML = html;
  }

  async function loadRandom() {
    S.rvLoading = true;
    S.rvDone = false;
    S.rvError = '';
    S.rvMsg = '';
    S.rvNeedKey = false;
    S.rvAi = null;
    S.rvAiLoading = false;
    S.rvBusy = false;
    renderReview();
    try {
      const r = await api('/api/parent/questions/random?' + filterQS(false));
      S.rvLoading = false;
      if (r.error) {
        S.rvError = r.error;
        S.rv = null;
        renderReview();
        return;
      }
      if (r.counts) {
        S.rvCounts = r.counts;
        applyCounts(r.counts);
      }
      if (r.done) {
        S.rv = null;
        S.rvDone = true;
        S.rvCounts = r.counts || S.rvCounts;
        renderReview();
        return;
      }
      S.rv = r.question;
      if (S.rv.review_status === 'flagged' && S.rv.ai_answer) S.rvAi = S.rv;
      renderReview();
    } catch (e) {
      S.rvLoading = false;
      S.rvError = '抽题失败：' + (e && e.message ? e.message : e);
      S.rv = null;
      renderReview();
    }
  }

  window.bankSetMode = function (mode) {
    S.mode = mode === 'review' ? 'review' : 'browse';
    el('bkModeBrowse').classList.toggle('on', S.mode === 'browse');
    el('bkModeReview').classList.toggle('on', S.mode === 'review');
    el('bankBrowse').classList.toggle('hidden', S.mode !== 'browse');
    el('bankReview').classList.toggle('hidden', S.mode !== 'review');
    el('bkStatusWrap').classList.toggle('hidden', S.mode === 'review');
    setMsg('');
    // 离开审题模式时丢弃未完成的请求结果
    S.rv = null;
    S.rvBusy = false;
    S.rvAiLoading = false;
    if (S.mode === 'browse') {
      loadList();
    } else {
      refreshMeta().then(loadRandom);
    }
  };

  window.bankFilterChanged = function () {
    readFilters(true);
    setMsg('');
    if (S.mode === 'browse') loadList();
    else {
      S.rv = null;
      refreshMeta().then(loadRandom);
    }
  };

  window.bankPage = function (delta) {
    const d = S.data;
    const np = Math.min(Math.max(1, d.page + delta), Math.max(1, d.pages || 1));
    if (np === d.page) return;
    S.page = np;
    loadList();
  };

  window.bankToggleExpand = function (id) {
    S.expanded[id] = !S.expanded[id];
    renderList();
  };

  window.bankWithdraw = async function (id) {
    if (!confirm('把 #' + id + ' 的审题状态撤回为「未审」？')) return;
    try {
      const r = await api('/api/parent/questions/' + id + '/review', { method: 'POST', body: JSON.stringify({ status: 'pending' }) });
      if (r.error) {
        setMsg(r.error);
        return;
      }
      setMsg('#' + id + ' 已撤回为未审');
      loadList();
    } catch (e) {
      setMsg('撤回失败：' + (e && e.message ? e.message : e));
    }
  };

  window.bankReloadRandom = function () {
    loadRandom();
  };

  window.rvApprove = async function () {
    if (!S.rv || S.rvBusy || S.rvAiLoading) return;
    const id = S.rv.id;
    S.rvBusy = true;
    S.rvMsg = '';
    S.rvNeedKey = false;
    renderReview();
    try {
      const r = await api('/api/parent/questions/' + id + '/review', { method: 'POST', body: JSON.stringify({ status: 'approved' }) });
      if (!S.rv || S.rv.id !== id) return;
      if (r.error) {
        S.rvMsg = r.error;
        S.rvBusy = false;
        renderReview();
        return;
      }
    } catch (e) {
      if (!S.rv || S.rv.id !== id) return;
      S.rvMsg = '保存失败：' + (e && e.message ? e.message : e);
      S.rvBusy = false;
      renderReview();
      return;
    }
    S.rvBusy = false;
    loadRandom();
  };

  window.rvFlag = async function () {
    if (!S.rv || S.rvBusy || S.rvAiLoading) return;
    const id = S.rv.id;
    S.rvBusy = true;
    S.rvMsg = '';
    S.rvNeedKey = false;
    S.rvAi = null;
    S.rvAiLoading = true;
    S.rv.review_status = 'flagged';
    renderReview();
    try {
      await api('/api/parent/questions/' + id + '/review', { method: 'POST', body: JSON.stringify({ status: 'flagged' }) });
      const r = await api('/api/parent/questions/' + id + '/ai-answer', { method: 'POST', body: '{}' });
      if (!S.rv || S.rv.id !== id) return;
      S.rvAiLoading = false;
      if (!r.ok) {
        S.rvMsg = r.message || 'AI 重算失败：' + (r.error || '未知错误');
        S.rvNeedKey = r.error === 'no_key';
      } else {
        S.rvAi = r;
        S.rv.ai_answer = r.ai_answer;
        S.rv.ai_display = r.ai_display;
        S.rv.ai_explanation = r.ai_explanation;
        S.rv.ai_confidence = r.ai_confidence;
        S.rv.ai_note = r.ai_note;
        S.rv.ai_matches_current = r.ai_matches_current;
        S.rv.ai_comparable = r.ai_comparable;
        S.rvMsg = 'AI 已重算，请对比答案后决定是否采纳；不采纳就保留原答案。';
      }
    } catch (e) {
      if (!S.rv || S.rv.id !== id) return;
      S.rvAiLoading = false;
      S.rvMsg = '请求失败：' + (e && e.message ? e.message : e);
    }
    S.rvBusy = false;
    refreshMeta();
    renderReview();
  };

  window.rvAdopt = async function () {
    if (!S.rv || S.rvBusy) return;
    const id = S.rv.id;
    S.rvBusy = true;
    S.rvMsg = '';
    renderReview();
    try {
      const r = await api('/api/parent/questions/' + id + '/ai-adopt', { method: 'POST', body: '{}' });
      if (!S.rv || S.rv.id !== id) return;
      if (!r.ok) {
        S.rvMsg = r.error || '采纳失败';
        S.rvBusy = false;
        renderReview();
        return;
      }
      S.rv = r.question;
      S.rvAi = null;
      S.rvMsg = '已采用 AI 答案，并改回「未审」；确认没问题后点【已审】。';
    } catch (e) {
      if (!S.rv || S.rv.id !== id) return;
      S.rvMsg = '采纳失败：' + (e && e.message ? e.message : e);
    }
    S.rvBusy = false;
    refreshMeta();
    renderReview();
  };

  window.reviewReset = async function () {
    if (!confirm('把当前筛选范围内的所有审题记录清空（全部变回未审）？题目本身不会被删。')) return;
    if (!confirm('再确认一次：已审的题会重新出现在审题模式里，此操作不能撤销。')) return;
    try {
      const r = await api('/api/parent/questions/review-reset', {
        method: 'POST',
        body: JSON.stringify({ grade: S.grade, subject: S.subject, type: S.type, q: S.q })
      });
      if (r.error) {
        setMsg(r.error);
        return;
      }
      setMsg('已清空 ' + r.removed + ' 条审题记录');
      loadRandom();
    } catch (e) {
      setMsg('重置失败：' + (e && e.message ? e.message : e));
    }
  };

  window.qEditOpen = function (id, fromReview) {
    let q = null;
    if (fromReview && S.rv && S.rv.id === id) q = S.rv;
    if (!q) q = (S.data.rows || []).find((r) => r.id === id) || null;
    if (!q) return;
    S.editRow = q;
    S.editFromReview = !!fromReview;
    el('qeHead').textContent =
      '编辑题目 #' + q.id + '（' + q.grade + ' 年级 ' + q.subject + ' · ' + (q.type_label || q.type) + '）';
    el('qePrompt').value = q.prompt || '';
    const opts = q.options;
    let hasStr = false;
    if (Array.isArray(opts) && opts.length) {
      hasStr = typeof opts[0] === 'string';
      el('qeOptions').value = hasStr ? opts.join('\n') : JSON.stringify(opts, null, 2);
    } else {
      el('qeOptions').value = '';
    }
    el('qeAnswer').value = hasStr ? q.answer_display || q.answer : q.answer;
    el('qeExplain').value = q.explanation || '';
    el('qeHint').value = q.hint || '';
    el('qeMsg').textContent = '';
    el('qeSaveBtn').disabled = false;
    el('qEditModal').classList.remove('hidden');
    el('qePrompt').focus();
  };

  window.qEditClose = function () {
    el('qEditModal').classList.add('hidden');
    S.editRow = null;
  };

  window.qEditSave = async function () {
    if (!S.editRow) return;
    const optText = el('qeOptions').value.trim();
    let options = null;
    if (optText) {
      if (optText.charAt(0) === '[') {
        try {
          options = JSON.parse(optText);
        } catch {
          el('qeMsg').textContent = '选项 JSON 格式不对，请检查括号和引号';
          return;
        }
      } else {
        options = optText
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean);
      }
      if (!Array.isArray(options) || !options.length) {
        el('qeMsg').textContent = '选项格式不对';
        return;
      }
    }
    const body = {
      prompt: el('qePrompt').value,
      options,
      answer: el('qeAnswer').value,
      explanation: el('qeExplain').value,
      hint: el('qeHint').value
    };
    el('qeSaveBtn').disabled = true;
    el('qeMsg').textContent = '保存中…';
    try {
      const r = await api('/api/parent/questions/' + S.editRow.id, { method: 'PUT', body: JSON.stringify(body) });
      el('qeSaveBtn').disabled = false;
      if (r.error) {
        el('qeMsg').textContent = r.error;
        return;
      }
      const saved = r.question;
      const fromReview = S.editFromReview;
      qEditClose();
      setMsg('已保存 #' + saved.id + ' 并标记为「已审」');
      if (S.mode === 'browse') {
        await loadList();
      } else {
        await refreshMeta();
        await loadRandom();
      }
      return fromReview;
    } catch (e) {
      el('qeSaveBtn').disabled = false;
      el('qeMsg').textContent = '保存失败：' + (e && e.message ? e.message : e);
    }
  };

  window.bankOnShow = async function () {
    if (!S.inited) initBank();
    if (S.mode === 'review') {
      await refreshMeta();
      await loadRandom();
    } else {
      await loadList();
    }
  };
})();
