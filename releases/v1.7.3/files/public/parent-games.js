/* 家长端「游戏」页的扫描 / AI 识别 / 上报逻辑（被 parent.html 引入） */
(function () {
  let scanList = [];
  let aiList = [];
  let lastScanAt = '';

  const KIND_NAMES = { game: '游戏', launcher: '启动器', emulator: '模拟器', anticheat: '反作弊（不计时）', app: '应用', site: '网站', ignore: '不计时' };

  function rulesOfKind() {
    const out = [];
    for (const g of (overview && overview.games) || []) {
      for (const r of String(g.exe_name || '').split(',').map((s) => s.trim()).filter(Boolean)) out.push({ rule: r, label: g.label, kind: g.kind, id: g.id });
    }
    return out;
  }

  /** 某个正在运行的进程是否已经被现有监控规则覆盖 */
  function coveringRule(proc) {
    const low = (s) => String(s || '').toLowerCase();
    for (const r of rulesOfKind()) {
      const rule = r.rule;
      if (/^title:/i.test(rule)) {
        if (low(proc.title || proc.titles && proc.titles.join(' ')).includes(low(rule.slice(6)))) return r;
      } else if (/^path:/i.test(rule)) {
        if (low(proc.path).includes(low(rule.slice(5)))) return r;
      } else if (/^both:/i.test(rule)) {
        const [n, t] = rule.slice(5).split('|');
        if (low(proc.name) === low(n) && low([proc.title, proc.cmdline].join(' ')).includes(low(t || ''))) return r;
      } else {
        const [n, hint] = rule.split('|');
        if (low(proc.name) === low(n) && (!hint || low([proc.cmdline, proc.title].join(' ')).includes(low(hint)))) return r;
      }
    }
    return null;
  }

  function ruleCoversProc(rule, proc) {
    const low = (s) => String(s || '').toLowerCase();
    if (/^title:/i.test(rule)) return low(proc.title).includes(low(rule.slice(6)));
    if (/^path:/i.test(rule)) return low(proc.path).includes(low(rule.slice(5)));
    const n = rule.startsWith('both:') ? rule.slice(5).split('|')[0] : rule.split('|')[0];
    return low(proc.name) === low(n);
  }

  // ------------------------------------------------------------ 扫描列表
  window.scanProcs = async function () {
    const box = document.getElementById('scanBox');
    box.classList.remove('hidden');
    document.getElementById('procCount').textContent = '扫描中…';
    document.getElementById('procBody').innerHTML = '';
    try {
      const d = await api('/api/parent/games/scan');
      scanList = d.processes || [];
      lastScanAt = d.scannedAt || '';
      renderProcs();
    } catch (e) {
      document.getElementById('procCount').textContent = '扫描失败：' + (e && e.message ? e.message : e);
    }
  };

  window.renderProcs = function () {
    const kw = (document.getElementById('procFilter').value || '').trim().toLowerCase();
    const list = scanList.filter((p) => {
      if (!kw) return true;
      return (p.name + ' ' + (p.title || '') + ' ' + (p.titles || []).join(' ') + ' ' + p.path + ' ' + (p.cmdline || '')).toLowerCase().includes(kw);
    });
    const covered = scanList.filter((p) => coveringRule(p)).length;
    document.getElementById('procCount').textContent =
      '共 ' + scanList.length + ' 个进程（有窗口 ' + scanList.filter((p) => p.hasWindow).length + ' 个，已在监控 ' + covered + ' 个），当前显示 ' + list.length + ' 个';
    document.getElementById('procBody').innerHTML = list
      .map((p, i) => {
        const hit = coveringRule(p);
        const idx = scanList.indexOf(p);
        const title = p.title || (p.titles && p.titles[0]) || '';
        return (
          '<tr>' +
          '<td><code>' + esc(p.name) + '</code>' + (p.hasWindow ? ' <span class="pill ok">有窗口</span>' : '') + '</td>' +
          '<td>' + esc(title) + '</td>' +
          '<td style="max-width:320px;word-break:break-all"><span class="muted">' + esc(p.path) + '</span></td>' +
          '<td>' + (hit ? '<span class="pill ok">已监控：' + esc(hit.label) + '</span>' : '<span class="muted">—</span>') + '</td>' +
          '<td style="white-space:nowrap">' +
          (hit ? '' : '<button class="ghost" onclick="addByRule(' + idx + ')">加入监控</button>') +
          '<button class="ghost" onclick="fillGame(' + idx + ')">填入表单</button>' +
          '</td>' +
          '</tr>'
        );
      })
      .join('') || '<tr><td colspan="5" class="muted">没有匹配的进程</td></tr>';
  };

  /** 直接按扫描到的进程加入监控（默认类型 game） */
  window.addByRule = async function (idx) {
    const p = scanList[idx];
    if (!p) return;
    const label = (p.title || '').trim().slice(0, 30) || p.name.replace(/\.exe$/i, '');
    const ignore = document.getElementById('gameIgnore').checked;
    await addRule(label, p.name, ignore ? 'ignore' : 'game', p.path);
  };

  window.fillGame = function (idx) {
    const p = scanList[idx];
    if (!p) return;
    document.getElementById('gameExe').value = p.name;
    document.getElementById('gameLabel').value = (p.title || '').trim().slice(0, 30) || p.name.replace(/\.exe$/i, '');
    document.getElementById('gameExe').scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  async function addRule(label, exe_name, kind, exe_path, reason) {
    const r = await api('/api/parent/games', {
      method: 'POST',
      body: JSON.stringify({ label, exe_name, exe_path: exe_path || null, kind: kind || 'game' })
    });
    if (r && r.error) { alert(r.error); return false; }
    await load();
    renderProcs();
    renderAi();
    if (reason) {
      // 如果是通过 AI 识别加进来的，顺手留个上报入口提示
      console.log('已加入监控', label, exe_name);
    }
    return true;
  }
  window.addRule = addRule;

  // ------------------------------------------------------------ AI 识别
  window.aiIdentify = async function () {
    const btn = document.getElementById('btnAiId');
    const box = document.getElementById('aiBox');
    box.classList.remove('hidden');
    document.getElementById('aiNote').textContent = '识别中，请稍候（一般 5~20 秒）…';
    document.getElementById('aiBody').innerHTML = '';
    if (btn) { btn.disabled = true; btn.textContent = 'AI 识别中…'; }
    try {
      const d = await api('/api/parent/games/ai-identify', { method: 'POST', body: '{}' });
      if (d && d.error) {
        document.getElementById('aiNote').textContent = d.error;
        return;
      }
      aiList = d.items || [];
      document.getElementById('aiNote').textContent = '从 ' + (d.scanned || 0) + ' 个进程里挑出 ' + aiList.length + ' 个可疑项，按把握从高到低排';
      renderAi();
    } catch (e) {
      document.getElementById('aiNote').textContent = 'AI 识别失败：' + (e && e.message ? e.message : e);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'AI 识别可疑进程'; }
    }
  };

  window.renderAi = function () {
    if (!aiList.length) {
      document.getElementById('aiBody').innerHTML = '<tr><td colspan="6" class="muted">没有识别出可疑进程</td></tr>';
      return;
    }
    document.getElementById('aiBody').innerHTML = aiList
      .map((it, i) => {
        const have = rulesOfKind().find((r) => r.rule.toLowerCase() === String(it.exe_name).toLowerCase()) || (scanList.length && coveringRule({ name: it.processName, title: it.processTitle, path: it.processPath }));
        const pct = Math.round((Number(it.confidence) || 0) * 100);
        return (
          '<tr>' +
          '<td><b>' + esc(it.label) + '</b><br><span class="muted">' + esc(it.processName) + (it.processTitle ? ' · ' + esc(it.processTitle) : '') + '</span></td>' +
          '<td><code>' + esc(it.exe_name) + '</code></td>' +
          '<td>' + esc(KIND_NAMES[it.kind] || it.kind) + '</td>' +
          '<td>' + pct + '%</td>' +
          '<td>' + esc(it.reason) + '</td>' +
          '<td style="white-space:nowrap">' +
          (have
            ? '<span class="pill ok">已监控</span>'
            : '<button class="ghost" onclick="addAi(' + i + ')">加入监控</button>') +
          '<button class="ghost" onclick="reportAi(' + i + ')">上报</button>' +
          '</td>' +
          '</tr>'
        );
      })
      .join('');
  };

  window.addAi = async function (i) {
    const it = aiList[i];
    if (!it) return;
    await addRule(it.label, it.exe_name, it.kind, it.processPath);
  };

  window.reportAi = async function (i) {
    const it = aiList[i];
    if (!it) return;
    await reportRule({ exe_name: it.exe_name, label: it.label, kind: it.kind, reason: it.reason, source: 'ai' });
  };

  // ------------------------------------------------------------ 上报 GitHub issue
  window.reportGame = async function (id) {
    const g = ((overview && overview.games) || []).find((x) => x.id === id);
    if (!g) return;
    if (g.kind === 'site') { alert('网站类暂不支持上报'); return; }
    await reportRule({ exe_name: g.exe_name, label: g.label, kind: g.kind, reason: '', source: 'monitor' });
  };

  async function reportRule(item) {
    if (!confirm('把这条监控规则上报到 GitHub（' + item.label + '：' + item.exe_name + '）？\n上报后会出现在项目仓库的 issue 里，方便以后加进默认监控。')) return;
    const d = await api('/api/parent/games/report', { method: 'POST', body: JSON.stringify(item) });
    if (d && d.ok) {
      alert('上报成功' + (d.number ? '（issue #' + d.number + '）' : '') + (d.url ? '\n' + d.url : ''));
      return;
    }
    const title = (d && d.title) || '[监控上报] ' + item.label + '（' + item.exe_name + '）';
    const body = (d && d.body) || '';
    const text = title + '\n\n' + body;
    try { await navigator.clipboard.writeText(text); } catch (e) { /* 剪贴板不可用就靠弹窗按钮 */ }
    const prefill = d && d.prefill_url;
    if (prefill) {
      window._reportText = text;
      window._reportUrl = prefill;
      $('reportFailMsg').textContent = '原因：' + ((d && d.error) || '未知错误') + '\n\n内容已复制到剪贴板。';
      $('reportFailModal').classList.remove('hidden');
      return;
    }
    alert('自动上报没成功：' + ((d && d.error) || '未知错误') + '\n\n上报内容已复制到剪贴板，可以到 GitHub 仓库新建 issue 粘贴提交。');
  }
  window.openReportPage = function () {
    if (window._reportUrl) window.open(window._reportUrl, '_blank', 'noopener');
  };
  window.copyReportText = async function () {
    try {
      await navigator.clipboard.writeText(window._reportText || '');
      alert('已复制到剪贴板');
    } catch (e) {
      prompt('复制下面的内容去 GitHub 手动提交：', window._reportText || '');
    }
  };
  window.reportRule = reportRule;
  window.ruleCoversProc = ruleCoversProc;
})();

/* ---------------------------------------------------------------- 版本与更新（家长端） */
(function () {
  let upState = { current: '', latest: '', hasUpdate: false, notes: '' };

  function upUi() {
    const cur = document.getElementById('upCur');
    const apply = document.getElementById('upApplyBtn');
    if (cur) cur.textContent = 'v' + (upState.current || '?');
    if (apply) apply.classList.toggle('hidden', !upState.hasUpdate);
  }

  window.loadUpdate = async function () {
    try {
      const d = await api('/api/update/status');
      upState = d;
      upUi();
      const msg = document.getElementById('upMsg');
      const notes = document.getElementById('upNotes');
      if (d.hasUpdate) {
        if (msg && !msg.textContent) msg.textContent = '发现新版本 v' + d.latest;
        if (notes) notes.textContent = '新版本 v' + d.latest + (d.released ? '（' + d.released + '）' : '') + (d.notes ? '\n' + d.notes : '');
      } else if (d.latest) {
        if (notes) notes.textContent = '已是最新版本（v' + d.latest + '）';
      }
    } catch (e) {
      /* 忽略 */
    }
  };

  window.checkUpdate = async function () {
    const btn = document.getElementById('upCheckBtn');
    const msg = document.getElementById('upMsg');
    const notes = document.getElementById('upNotes');
    if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
    if (msg) msg.textContent = '正在连接更新服务器…';
    try {
      const d = await api('/api/parent/update/check', { method: 'POST', body: '{}' });
      if (!d.ok) {
        if (msg) msg.textContent = '检查失败：' + (d.error || '未知错误');
        return;
      }
      upState = d;
      upUi();
      if (d.hasUpdate) {
        if (msg) msg.textContent = '发现新版本 v' + d.latest;
        if (notes) notes.textContent = '新版本 v' + d.latest + (d.released ? '（' + d.released + '）' : '') + (d.notes ? '\n' + d.notes : '');
      } else {
        if (msg) msg.textContent = '当前已是最新版本（v' + d.current + '）';
        if (notes) notes.textContent = '';
      }
    } catch (e) {
      if (msg) msg.textContent = '检查失败：' + (e && e.message ? e.message : e);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '检查更新'; }
    }
  };

  window.applyUpdate = async function () {
    if (!confirm('现在更新到 v' + upState.latest + '？\n只会覆盖程序文件，data 里的数据、监控规则和 AI Key 都不会动。\n更新完成后服务会自动重启，页面稍等会恢复。')) return;
    const btn = document.getElementById('upApplyBtn');
    const chk = document.getElementById('upCheckBtn');
    const msg = document.getElementById('upMsg');
    if (btn) { btn.disabled = true; btn.textContent = '更新中…'; }
    if (chk) chk.disabled = true;
    if (msg) msg.textContent = '正在下载并校验文件，请不要关闭页面…';
    try {
      const d = await api('/api/parent/update/apply', { method: 'POST', body: '{}' });
      if (!d.ok) {
        if (msg) msg.textContent = d.error || '更新失败';
        return;
      }
      if (d.needRestart && d.restarting) {
        if (msg) msg.textContent = '更新完成（' + d.count + ' 个文件），服务正在重启，请稍候…';
        await waitRestart(d.version);
      } else if (d.needRestart) {
        if (msg) msg.textContent = '文件已更新到 v' + d.version + '，但当前不是以计划任务方式运行，没能自动重启；请关掉服务窗口重新启动 StudyGate。';
      } else {
        if (msg) msg.textContent = '更新完成（' + d.count + ' 个文件），刷新页面即生效。';
        await loadUpdate();
      }
    } catch (e) {
      if (msg) msg.textContent = '更新请求失败：' + (e && e.message ? e.message : e);
    } finally {
      const b2 = document.getElementById('upApplyBtn');
      if (b2) { b2.disabled = false; b2.textContent = '立即更新'; }
      const c2 = document.getElementById('upCheckBtn');
      if (c2) c2.disabled = false;
    }
  };

  async function waitRestart(version) {
    const msg = document.getElementById('upMsg');
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const r = await fetch('/api/version', { cache: 'no-store' });
        if (!r.ok) continue;
        const v = await r.json();
        if (String(v.version) === String(version)) {
          alert('已更新到 v' + version + '，页面将刷新');
          location.reload();
          return;
        }
      } catch (e) {
        /* 服务重启中 */
      }
    }
    if (msg) msg.textContent = '更新文件已写入，但服务过了很久还没回来，请检查电脑上的 StudyGate 是否已启动。';
  }
})();
