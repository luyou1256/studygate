# StudyGate 项目说明（架构 / 文件结构 / 关键机制）

> **给未来的自己、也给接手改代码的 AI：**
> 这份文件是"地图"，`docs/CHANGELOG.md` 是"病历"。改代码前请按顺序读：
> ① 本文第 2 节（设计约束）→ ② 第 6 节（核心机制）→ ③ 第 7 节（坑）→ ④ `CHANGELOG.md` 最近三版。
> 不要在没读第 7 节的情况下改 `ui-agent.ps1`、`server.js` 的通知逻辑或 `db.js` 的表结构——这三处都出过事故。

---

## 1. 这是什么

本地离线运行的孩子电脑使用管理工具：

- 每天有**免费时长**（按日类型：上学日 / 周末 / 假日 / 免管日）；
- 孩子做**逐题练习**赚取额外时长（答对按题目分值 2～5 分钟：阅读/应用题 5 分，受单科上限和每日上限约束，最后一题允许超出几分）；
- 打开游戏 / 刷抖音时**计时**，超时**拦截**（结束进程 + hosts 屏蔽网页版）；
- 家长通过网页改规则、看周报、临时暂停；
- 全程不联网、不注册账号、不上传数据。

**入口**

| 入口 | 地址 / 方式 |
|---|---|
| 孩子端 | `http://127.0.0.1:8787` |
| 家长端 | `http://127.0.0.1:8787/parent`（默认密码 `1234`，可在设置里改） |
| 手机家长端 | `http://<电脑局域网 IP>:8787/parent`（安装脚本已放行 TCP 8787） |
| 版本 | `http://127.0.0.1:8787/api/version` |

---

## 2. 设计约束（改动时不要破坏）

1. **零 npm 依赖**：`node_modules` 是空的，只用 Node 内置模块。不要为了一个功能引入 `express` / `better-sqlite3` / `axios`。
2. **Node ≥ 22.5**：数据库用的是内置 `node:sqlite`（`DatabaseSync`），旧版本跑不起来。
3. **全离线**：不请求任何外网接口；题库、古诗、作文题都打包在仓库里。
4. **数据只有一个目录**：`data/`（`gate.db` + 日志）。备份/迁移只搬这个目录。
5. **单进程 HTTP 服务**，端口 `8787`，前端是原生 HTML + `fetch`，没有构建步骤。
6. **仅 Windows**：依赖 PowerShell、计划任务、`netsh`、hosts 文件。
7. **改完必须重启服务**才生效（`node` 不热加载）。这条被违反过很多次，见 `CHANGELOG.md` v1.0.0「升级注意」。

---

## 3. 运行链路

```
开机
 ├─ 计划任务 WinUpdateHelper（SYSTEM / 开机启动；老版本叫 StudyGate，updater 两个名字都认）
 │    └─ runtime\node.exe src\index.js --enforce
 │         ├─ openDb()          建表 / 迁移 / 补默认数据 / 裁剪旧日志
 │         ├─ recordVersion()   版本写进 meta，变了就记日志
 │         ├─ createServer()    监听 8787（孩子端、家长端、助手接口）
 │         └─ setInterval(tick, 20s)
 │              └─ runTick()：扫进程 → 匹配规则 → 累加用时 → 提醒 / 拦截 → 写心跳
 │
 ├─ 计划任务 WinUpdateHelperUI（当前用户 / 登录时启动）
 │    └─ wscript.exe //B "scripts\ui-agent.vbs"（隐藏启动，不闪窗口）
 │         └─ scripts\ui-agent.ps1
 │              ├─ 每 2 秒拉 /api/notices，弹右下角卡片 + 语音
 │              └─ 上报"真实可见窗口"的标题到 /api/agent/windows
 │
 └─ 计划任务 WinUpdateHelperCheck（v1.4.1 起安装自带，每 5 分钟）
      └─ wscript.exe //B "scripts\watchdog.vbs"
           └─ scripts\watchdog.ps1：8787 没在监听就重新拉起主任务
```

> **为什么套一层 `.vbs`**：计划任务直接调 `powershell.exe`，即使带 `-WindowStyle Hidden`，
> 启动瞬间也会先建一个控制台窗口，看起来就是"重启后闪一个黑框"。
> WScript 的 `Run(cmd, 0, False)` 从一开始就不创建窗口。

**为什么要有助手进程**：主服务跑在 SYSTEM 会话里，看不到用户桌面的窗口标题，也弹不出像样的卡片。识别"模拟器里跑的游戏""网页版抖音"必须靠用户会话里的助手。

---

## 4. 文件结构

```
StudyGate\
├─ 1-安装.cmd              UAC 提权 → scripts\install.ps1（含加固，并在公共桌面创建「答题攒分」快捷方式）
├─ 2-修复.cmd              修复用：重建主任务 + 看门狗 + 桌面快捷方式（原 5-加固.cmd）
├─ 3-卸载.cmd              删任务 / 防火墙规则 / 还原 hosts / 删桌面快捷方式
├─ README.md               功能说明 + 使用手册
├─ 安装与验证指南.md        装机与验收步骤
├─ package.json            版本号唯一来源（version / releaseDate）
├─ docs\
│  ├─ CHANGELOG.md         每一版改了什么、为什么
│  └─ PROJECT-GUIDE.md     本文件
├─ src\                    程序本体
│  ├─ index.js             启动、20 秒巡检、计时、提醒、拦截、版本落库
│  ├─ server.js            HTTP 路由、静态页面、家长端鉴权
│  ├─ policy.js            日类型判定、额度计算（基础 + 赚取 + 结转）、加时
│  ├─ quiz.js              逐题逻辑：出题、判分、错题队列、掌握判定
│  ├─ scoring.js           题目分值规则（按题型 2/3/5 分钟、看原文半价、同步题库）
│  ├─ choice-fix.js        修正语文接句题里“改一个字”的近似干扰项（幂等，启动时跑）
│  ├─ textbook-bank.js     教材同步 + 数学专项 + 全科目图形题导入（v1.7.0–1.7.2，幂等，按册停用旧题）
│  ├─ textbook-<科目>-<年级><a|b>.json  56 册教材题库（17,239 题，explanation 以「【课本】」开头）
│  ├─ math-special.json    数学专项题库（33 专题 495 题，explanation 以「【专项】」开头）
│  ├─ math-figures.json    数学图形题库（104 题，figure 存内联 SVG，explanation 以「【图形】」开头）
│  ├─ subject-figures.json 其他科目图形题库（207 题，figure 存内联 SVG，explanation 以「【图形】」开头）
│  ├─ db.js                表结构、迁移、默认数据、题库/古诗/作文导入、裁剪
│  ├─ enforcer.js          进程扫描、规则匹配、结束进程、hosts、防火墙、系统消息
│  ├─ warn.js              提醒档位（30/20/10/5 分钟各一次）
│  ├─ tamper.js            心跳间隔检测（判断"服务是被关机还是被强杀"）
│  ├─ version.js           从 package.json 读版本号
│  ├─ essays.json          抄作文范文库（194 篇：四/五/六年级上、下册，带 grade、term 字段；标题 / 段落 / 旁批 / 名师点评）
│  ├─ content.js           作文题、五感词、阅读/成语素材、句式
│  ├─ content-extra.js     古诗、反义词、成语、阅读（第一批）
│  ├─ content-extra2.js    古诗、成语、词语、阅读（第二批）
│  ├─ content-en.js        英语单词、对话
│  ├─ content-grammar.js   英语语法题
│  ├─ content-math.js      数学生成器（按年级）
│  ├─ content-judge.js     判断题生成器（按年级）
│  ├─ seed-taxonomy.json   知识点树（约 1.4k 节点）
│  └─ seed-topics.json     知识点与题目的对应关系
├─ public\
│  ├─ index.html           孩子端（答题、抄作文、看剩余时间、看提示）
│  ├─ parent.html          家长端（总览 / 规则 / 日历 / 游戏 / 周报 / 题库 / 抄作文 / 设置）
│  ├─ parent-games.js      家长端游戏页脚本（扫描 / AI 识别 / 上报 / 更新）
│  └─ parent-bank.js       家长端题库页脚本（浏览 / 编辑 / 审题模式）
├─ scripts\
│  ├─ install.ps1          建计划任务、放行防火墙、启动服务与助手
│  ├─ uninstall.ps1        卸载并清理
│  ├─ harden.ps1           加固/修复（由 2-修复.cmd 调用；1-安装.cmd 已含同样步骤）
│  ├─ unlock.ps1           解除目录锁定
│  ├─ watchdog.ps1         看门狗
│  ├─ ui-agent.ps1         桌面助手（卡片 + 语音 + 上报窗口）
│  ├─ doctor.ps1           诊断报告（手动：powershell -File scripts\doctor.ps1）
│  ├─ list-procs.ps1       列出进程（维护用）
│  ├─ list-windows.ps1     列出窗口（维护用）
│  ├─ shortcut.ps1         公共桌面「答题攒分.lnk」直连浏览器（install/harden 共用；不依赖 http 协议关联）
│  ├─ public-shortcuts.ps1 把快捷方式复制到公共桌面（维护用）
│  ├─ import-taxonomy.js   导入知识点（维护用）
│  ├─ import-essays.js     从范文 docx 提取 essays.json（维护用）
│  ├─ fetch-textbook-outlines.js   从电子课本网抓 56 册目录（维护用）
│  ├─ enrich-textbook-outlines.js 补每课考点 / 拆只有单元名的新教材（维护用）
│  ├─ gen-textbook-bank.js 按考点用 AI 生成教材同步题库（输出 src/textbook-*.json）
│  ├─ gen-math-special.js  生成数学专项题（输出 src/math-special.json）
│  ├─ gen-math-figures.js  纯代码绘制 SVG 图形题（输出 src/math-figures.json，不调 AI）
│  ├─ gen-subject-figures.js 纯代码绘制语英科道 SVG 图形题（输出 src/subject-figures.json，不调 AI）
│  ├─ textbook-outlines/   56 册教材目录 + 每课考点 JSON（生成题库的输入）
│  ├─ math-special-outline.json  33 个数学专项的考点/方法
│  └─ build-taxonomy-seed.js / analyze-taxonomy.js / inspect-questions.js / stats.js / check-pages.js
│                           题库维护脚本（手动跑，不在运行时使用）
├─ runtime\node.exe        自带 Node，目标电脑不用装
└─ data\                   运行时生成，备份就搬这里
   ├─ gate.db              SQLite 主库（WAL 模式，同目录还有 -wal/-shm）
   ├─ study-gate.log       运行日志（超 2MB 轮转为 .old）
   └─ 诊断报告.txt         由 scripts\doctor.ps1 生成
```

---

## 5. 数据库（`data/gate.db`）

| 表 | 用途 | 备注 |
|---|---|---|
| `meta` | 键值配置：`grade`、`child_name`、`parent_pwd`、`app_version`、`pause_until`、`last_heartbeat`、`tamper_ack_id` 等 | 改配置优先走家长端，不要手写 SQL |
| `policy` | 每天的规则：基础时长、可赚上限、结转上限 | 按日类型分行 |
| `calendar_override` | 日期区间覆盖（假日 / 补课 / 免管） | 家长端「日历」 |
| `game` | 监控项：`kind` 决定匹配方式（见 6.2） | 家长端「游戏」 |
| `daily` | 每天的实际用量：`base_minutes` / `earned_minutes` / `carry_in` / `used_seconds` | 一天一行，`ensureDaily()` 懒创建 |
| `question` / `question_state` | 题库与掌握状态（连对、下次出现日期；`question.figure` 存图形题 SVG） | 约 2.66w 题 |
| `question_review` | 家长审题记录（approved 已审 / flagged 存疑）与 AI 重算建议；无记录 = 未审 | 按需 |
| `quiz_log` / `quiz_queue` / `quiz_state` | 作答记录、错题队列、当前题 | |
| `topic` / `topic_prereq` | 知识点与前置关系 | 题库银行页面用 |
| `poem` / `writing_topic` / `writing` | 古诗、旧作文题、旧作文记录（v1.3 起不再使用，数据保留） | |
| `essay` / `essay_copy` | 抄作文范文库（来自 `src/essays.json`，`essay.grade` 分年级、`essay.term` 分上/下册（A/B），孩子端按 meta `grade` 过滤、按「册次+单元」分组）、孩子提交与家长审核记录 | 通过奖励 40 分钟记审核当天 |
| `notice` | **发给桌面助手的消息队列** | 只保留 200 条，见 6.3 |
| `event_log` | 运行日志（与 `study-gate.log` 同源） | 保留 5000 行 |
| `tamper` | 被强杀 / 服务中断记录 | 家长端红条提醒 |
| `task` / `task_record` | 预留，当前未启用（0 行） | 别当成 bug |

---

## 6. 核心机制

### 6.1 额度计算（`policy.js`）

```
今日总量 = base_minutes（基础免费）
         + earned_minutes（答题赚的，≤ earn_cap）
         + carry_in（昨天没花完的，≤ carryoverCap）
剩余     = max(0, 今日总量 × 60 - used_seconds)
```

- 免管日（`dayType = 'free'`）：`totalSeconds = null`，不限时、不结转。
- 结转只在前一天不是免管日时发生。
- 答题发放走 `grantMinutes()`：作为普通奖励时会被 `earn_cap` 截断；答题时传 `{ allowOvershoot: true }`，只要这科/今天还有额度就按整题分值发，允许超出上限几分（最多一题的分值）。
- 教材同步题库 + 数学专项（v1.7.0）：`src/textbook-bank.js` 的 `seedTextbookBank(db)` 在 `openDb()` 里于 `fixPoemChoiceOptions()` 之后运行，把 56 册 `src/textbook-*.json`（17,239 题）、`src/math-special.json`（495 题）与 `src/math-figures.json`（104 题，v1.7.1）、`src/subject-figures.json`（207 题，v1.7.2）按 `subject+grade+term+prompt` 幂等 upsert；内容哈希写 meta `textbook_bank_hash`，没变就整体跳过。每册首次导入写 meta `textbook_<册>_v1` 并把该「科目+年级+学期」的旧知识点树题 `active=0`（上册含 `term NULL`，下册只 `term='B'`；`【专项】`/`【图形】` 题 `term=NULL` 不会被误停用；图形题另写 `question.figure` 内联 SVG，前端用 img + data URI 渲染，不用二进制图片资源）。旧生成题被删掉/改掉时，孩子做过的只停用、没做过的删除。不动 `CONTENT_VERSION` 与答题记录。维护：`scripts/fetch-textbook-outlines.js` 抓目录 → `scripts/enrich-textbook-outlines.js` 补考点/拆课时 → `node scripts/gen-textbook-bank.js <册键|all> [--regen] [--only N]`（断点续跑靠 `_gen/textbook/` 缓存），专项用 `scripts/gen-math-special.js`（需要 DeepSeek Key）；图形题用 `scripts/gen-math-figures.js`（数学）与 `scripts/gen-subject-figures.js`（语英科道），纯代码生成、无需 Key、内置自检。
- 题目分值统一由 `src/scoring.js` 决定（语文 `reading`、数学 `short` 5 分；数学 `formula_text` / `calc`、英语 `match` / `dialogue_input` 3 分；其余 2 分）。`openDb()` 在 seed 后调用 `applyQuestionValues()` 同步到 `question.value`；改分值只改这里，别在各插入处写死。看原文（`peeked`）只拿一半分值（`peekValue`）。
- 语文「接句/最后一句」选择题的选项修正统一由 `src/choice-fix.js` 的 `fixPoemChoiceOptions()` 负责：把与正确答案只差一个字、且不在原诗里的干扰项换成同诗/同年级其它诗句（选项顺序和答案下标不动；原诗真实排比句如《江南》不动）。`openDb()` 启动时自动跑，幂等；每次启动也会用 `seedPoems()` 同步古籍原文，新增或补全的诗不用等 `content_version` 变更。以后改题库（`seed-taxonomy.json`）别再把“改一个字”当接句题干扰项。

### 6.2 计时：什么叫"在用"（`index.js` + `enforcer.js` + `ui-agent.ps1`）

每 20 秒（`TICK_MS`）扫一次：

1. **进程名匹配**：`game` 表里 `kind = 'proc'`，匹配 `exe` 名。
2. **窗口标题匹配**：`kind = 'title'`，用助手上报的可见窗口标题匹配关键词（模拟器里的游戏靠这个）。
3. **两者都要**：`kind = 'both'`，形如 `both:douyin.exe|抖音`。
4. **网页版**：`kind = 'site'`，命中进程 + 标题关键词才算，并配合 hosts 屏蔽域名。v1.7.3 起 `src/db.js` 的 `PRESETS` 预置 30 条网站规则（98 个域名），含 PlayFan 与国内外在线小游戏/页游/云游戏平台；PlayFan 另有一条 `title:PlayFan` 的客户端识别规则。
5. **排除项**：`kind = 'ignore'` / `'anticheat'`（反作弊进程不能被当成游戏杀掉）。

"窗口算不算在用"的判断在 `ui-agent.ps1` 的 `Test-RealWindow()`：

- 不可见 → 不算；
- **最小化（`IsIconic`）→ 不算**；
- 尺寸 < 80×80 或完全在屏幕外 → 不算；
- 判断抛异常 → 按"算"处理（宁可多算，不能全漏）。

> 已知行为：窗口**被别的窗口挡住仍然算**。这是有意设计（后台播放确实在看）。

> **没有账户豁免（v1.1.0 起）**：不管谁登录、是不是管理员，都同样计时和拦截。
> 当前登录账户只用于家长端显示。家长临时用电脑请用「暂停监控」（写 `meta.pause_until`），
> 不要再加回豁免名单——那条路径会同时跳过计时、拦截和 hosts 屏蔽。

### 6.3 提示通道：两条，同一时刻只能走一条

```
notice(text, level)
  ├─ 写 notice 表（无论走哪条都写，孩子端网页也能看到）
  ├─ 助手在线（3 分钟内有心跳）→ 只等助手轮询取走，**不再弹系统消息**
  └─ 助手离线 → enforcer.notify() 弹系统消息
```

助手端（`ui-agent.ps1`）取消息的规矩：

1. 启动时 `GET /api/notices?head=1` 拿到当前最大 id，**从这里开始**，不是从 0；
2. 轮询 `GET /api/notices?since=<id>`，**只显示 id > since 的**；
3. 服务没起来就先不显示，下一轮再对齐。

**这三条是 v1.0.0 的事故修复。** 任何改动都必须保持"启动不对齐历史"这个性质，否则每次开机都会重放前几天的"时间到了"。

### 6.4 拦截（`enforcer.js` + `index.js`）

- 额度耗尽 → `applyBlock(hits)`：
  - `taskkill /F` 结束命中的进程；
  - 写入 hosts 区块（`# StudyGate-Block::` 标记），把站点域名指到 `127.0.0.1`；
  - 有管理员权限时加防火墙出站规则。
- 额度恢复（家长加时 / 次日重置）→ `releaseAll()` 解除，hosts 只删自己那段。
- 演练模式（`--enforce` 未开启）只记录不拦截。

### 6.5 防拆（`tamper.js` + 看门狗）

- 服务每轮写 `meta.last_heartbeat`；
- 启动时比较"上次心跳"与"本次开机时间"：若心跳早于开机 → 正常关机，不算；否则记一条 `tamper`；
- 安装/修复/重置密码脚本主动停服务前写 `data/restart.flag`（10 分钟内有效），服务启动看到它先清掉 `last_heartbeat` 再返回，不算中断；
- 家长端首页红条可点「关闭」（写 `meta.tamper_ack_id`，只显示更新的记录），周报里可「清空记录」（清空 `tamper` 表）；
- 服务被杀后由 `watchdog.ps1` 拉起；
- 安装目录权限保持可写，方便一键更新；早期版本的 ACL 锁已废弃（`unlock.ps1` 仅作修复兜底）。

### 6.6 日志与裁剪

- `log()` 同时写 `event_log` 表与 `data/study-gate.log`；文件超 2MB 轮转为 `.old`（只留一份）。
- 启动时裁剪：`notice` 200 条、`event_log` 5000 条；运行中每 6 小时再裁一次（`pruneOldRows`）。
- 助手日志在 `%LOCALAPPDATA%\StudyGate-agent.log`（不在 `data/` 里）。

### 6.7 判题链路（`src/quiz.js`，v1.7.8 重写）

- `check(question, answer)` 返回 `{correct, mode}`；本地能判绝不打 AI。
- 选择题/判断题：纯字符串比较（选择存选项下标、判断存「对/错」）。
- 填空题：`singleTextMatch` / `mathAltMatch`（格式归一化 + 数学数值等价 + `numVariants` 展开所有等价写法，任一对上即对）；`isFormatStrict(q)` 题干含「最简/用小数表示/化成/列式/比较大小…」时不走数学互认；英语 `isStrictEn(q)` 题干要求大小写/标点时走 `normStrictEn`，否则 `normEn`（展开缩写、去标点小写）；纯标点空走 `pnorm/stripAllPunct`。
- 多空题：`blankSpans(prompt)` 数空 → `multiModel(q)` 产出 `{ok, n, groups, ambiguous}`：答案含 `；/;` 且段数=空数→每段即一组；含 `|` 且段数=空数→每空一组；否则按题干空之间的 `gapRaw` 切答案；都不行标 `ambiguous`。`multiMatch(q, groups)` 把用户输入按 `[，,、；;|｜\s]` 尽量分 n 份逐空比对（每空可含 `|` 备选），或整串组合比对。
- 需要 AI 的情况：`requiresAi(q)` = 简答或（多空且 `ambiguous`）；`needsAiJudge(q)` = `requiresAi` 或 `isOpenEnded`（开放题关键词 / 答案含「答案不唯一/示例/略」/ 主观题字数阈值）或 `check` 本地判错。`publicQuestion` 带 `needsAi`，`nextQuestion` 带 `aiConfigured`。
- 提交链路 `submitAnswer()`：`requiresAi && !ai.configured(db)` → 返回 `{needAi:true, code:428}`，**先 `tokens.get(token)` 不消耗**（配好 Key 后同一 token 还能提交）；判错后 `needsAiJudge` → 未配 Key 同样 428，配了 Key 走 `ai.judge`；AI 判对按答对计。`nextQuestion(..., skipIds)` 支持前端把必须 AI 的题跳过（`/api/quiz/next?skip=id1,id2`），全被跳过时返回 `{done:true, needAi:true}`。
- 数据约束：同一道题改答案只能改 `src/textbook-*.json` 源文件（重启幂等导入）；老库遗留坏题用 `db.js` 的 `fixBadQuestions(db)` 在 `migrate` 后幂等修。孩子已做过的旧 id 原地改 `type/options/answer` 即可保留记录。
- `_judge` 导出：`{ check, needsAiJudge, requiresAi, isOpenEnded, multiModel, normalize, normEn, normMath, compareRationals, parseNumeric, cnToNum }` 供单测脚本直接调用。

### 6.8 知识点三行提示（`src/knowledge-points.json`，v1.8.0）

- 文件是扁平映射：`"科目|年级|册次|单元|课名"` → `{point, meaning, method}`；共 1,486 条，覆盖 1–6 年级全册（英语 3–6 年级）五科 17,239 道课本题（覆盖率 100%，无悬空键）。v1.8.0 先写 4/5 年级 547 条，v1.10.0 由 AI 手写补 6 上 125 条 + 1–3 年级 677 条（802 条），v1.13.0 再补 6 年级下册 137 条（语文 34、数学 45、英语 20、科学 28、道法 10；对应 1,576 道题）。全部由 AI 手写，不调 DeepSeek、不用 Key。注意 6 下语文有超长课名（第六单元“回忆往事（……）”整段）和“快乐读书吧：：漫步世界名著花园”（两个冒号），键必须逐字照题库，不能手抄——做法是按题库出现顺序导出 keys 数组、提示按同一顺序写成数组再对位组装。
- `src/textbook-bank.js` 的 `loadRows()` 读入该文件并把内容哈希纳入 `textbook_bank_hash`；`seedTextbookBank()` 入库时用 `hintText(kp)` 拼成三行文本（`知识点：…\n意思：…\n怎么用：…`）写入 `question.hint`，与题同步 INSERT/UPDATE。改提示 JSON 后重启即自动刷新，无需动 `CONTENT_VERSION`、不丢作答记录。
- 前端 `public/index.html` 的 `hintBox`（宽 300px，`hintBody` 用 `white-space:pre-line` 保留三行）显示「💡 知识点提示」；所有科目/模式共用同一渲染路径。
- 新增课本课或改课名时，键必须与 JSON 里的 `unit`/`lesson` 字段完全一致，否则该课没有提示；可用 `node -e` 校验所有键都被至少一道题引用。

### 6.9 学期四模式与假期衔接（v1.9.0）

- `meta.term_mode` 只认 `A` 上册 / `B` 下册 / `W` 寒假衔接 / `S` 暑假衔接；老库里的 `auto`、空值由 `quiz.currentTerm(db, date, grade)` 用 `autoTerm()` 按日期折算（9–1 月 A，2–8 月 B）。
- 六年级没有暑假衔接：`currentTerm` 对 `grade >= 6` 的 `S` 返回按日期的 A/B；`PUT /api/parent/config`、`PUT /api/parent/identity` 直接拒绝 6 年级传 `S`（400）；`parent.html` 的 `syncTermOptions()` 隐藏+禁用暑假衔接，改年级为 6 时自动改回下册。
- 题源池 `quiz.bridgePools(term, grade)`：`W` → 温故 `{grade, A}`、知新 `{grade, B}`；`S` → 温故 `{grade, B}`、知新 `{grade+1, A}`。不另建衔接题库文件，直接用 `question` 表里对应年级册次的题。
- 配比：`nextQuestion()` 的 `getFresh()` 在衔接模式下读表 `bridge_pick(date, subject, picks)`；`picks % 4 === 3` 出知新、其余出温故（**3:1**）；每次实际抽到新题 `picks + 1`。知新优先 `hint` 非空的题，池空则退回整池；温故/知新都空则返回 null 走原来的错题兜底。表按日期+科目主键，天然按天重置。
- `/api/quiz/subjects` 的 `bankCounts` 在衔接模式下是「温故池 + 知新池」之和；`termLabel` 取 `TERM_LABEL`（上册/下册/寒假衔接/暑假衔接）；孩子端日期行显示 `termLabel`。
- 改配比就调 `picks % 4 === 3`（例如 2:1 改 `% 3 === 2`）；要限制衔接只对部分年级开放，在 `bridgePools` 里按年级返回 null 即可。

### 6.10 家长端「立即关闭」（v1.11.0 起，v1.12.0 起可逐个关）

- 入口：家长端总览「监控状态」卡片里的「查看并关闭正在运行的游戏 / 软件 / 网页」→ 先 `GET /api/parent/monitored-now` 列当前命中，再按行点「关闭这一个」（`POST /api/parent/close-now` body `{pids:[…]}`）或顶部「全部关闭」（不传 pids / 空则关全部）。都需要家长 token。
- `src/index.js`：`scanMonitoredHits()` 现扫一次进程（窗口标题取桌面助手 30 秒内上报的可见窗口 `ctx.getWindows()`），命中 = `findGameProcesses(procs, apps, ignores)`（`game/app/emulator`）+ `findSiteActivity(procs, sites)`（`site`，按浏览器窗口标题），按 pid 合并（同一浏览器命中多条网站规则时标签合并显示）；`listMonitoredNow()` 返回 `{ok, items:[{pid,name,kind,labels,label}]}`；`closeMonitoredNow(pids)` 若传 pids 只保留命中列表里 pid 匹配的项（列表外的 pid 一律忽略，防止借接口关别的进程），逐个 `enforcer.closeProcess()` 等全部回调，返回 `{ok, items:[{pid,name,label,kind,ok,graceful,forced}]}`；指定对象已经不在了返回 `{ok:true, items:[], stale:true}`；`manualCloseBusy` 防连点。
- **只关进程**：不调 `applyBlock` / `syncHosts`，不改防火墙 / hosts / `grace`；暂停监控时也能用（不检查 `pause_until`）。不动 `launcher / ignore / anticheat` 和不在监控列表里的进程。
- 注意：`closeProcess()` 的 `sent=false` 只表示普通关闭请求没发出去，8 秒后仍会强杀，结果以回调为准——不要在 `sent=false` 时提前 resolve 成失败（v1.11.0 初版踩过，导致回执误报「没关掉」）。
- `site` 命中会结束整个浏览器进程（窗口标题匹配的浏览器），无法只关单个标签页；前端文案写作「网页，关闭会关掉整个浏览器窗口」。新库默认规则带「抖音·网页版」，开发机上测这个功能要先在隔离库删默认规则或改用改名副本，否则本机开着的抖音页面浏览器会被关。
- 关闭后写事件日志 `家长端立即关闭：… → …`，并发 `notice('家长在家长端关闭了：…', 'block')` 给桌面助手；`diag.hits = []`（下一轮巡检 20 秒内会重算）。
- 测试要点（隔离数据目录 + 规则）：用一个改了名的 `node.exe` 副本当受监控游戏 / 冒牌浏览器（不要拿本机真 `chrome.exe` 或开着抖音页面的真浏览器测），`POST /api/agent/windows` 给冒牌浏览器 pid 配标题；确认 `monitored-now` 同时列出游戏与网页两条，传 `pids:[游戏pid]` 只结束游戏、冒牌浏览器仍在、列表外进程编号传进来也不生效，再全部关闭才关掉浏览器。

---

## 7. 改代码前必须知道的坑

| 坑 | 说明 |
|---|---|
| **改完不重启 = 没改** | 计划任务里的 `node` 进程不会自动重载。改完必须 `1-安装.cmd` 或重启电脑。 |
| **不要从 `since=0` 取通知** | 会把历史提示全弹一遍。见 6.3，这是 v1.0.0 的主因。 |
| **`notice` / `event_log` 必须有限制** | 无限增长会让助手启动变慢、重放变多，也会撑大数据库。 |
| **`event_log` 曾经不存在** | `log()` 之前一直静默失败。新增表时确认 `migrate()` 里真的建了。 |
| **不要用 `Global\` 命名互斥量做单实例** | 家长会话会占住锁，孩子会话的助手起不来。用 `Local\`。 |
| **Windows 上 `fs.renameSync` 覆盖已存在文件会失败** | 轮转日志前先 `unlink` 旧的 `.old`。 |
| **`Test-RealWindow` 的异常分支返回 `true`** | 有意为之：判断失败时宁可多算。改返回值要想清楚。 |
| **改题库要升 `CONTENT_VERSION`** | `db.js` 里的常量一变，启动时会**重建题库并清空作答记录**。只是改文案不要动它；改分值不用动它（`scoring.js` 启动时自动重算 `question.value`）。 |
| **hosts 区块有固定标记** | 只改 `# StudyGate-Block::` 之间的内容，别整文件重写。 |
| **防火墙规则名固定** | 安装时是 `StudyGate 8787`，拦截规则以 `StudyGate-Block::` 开头，卸载脚本按名字清理。 |
| **任务名有两个** | 新版安装直接叫 `WinUpdateHelper`，老版本升级前叫 `StudyGate`，看门狗是 `WinUpdateHelperCheck`；`updater.js` 两个名字都认。排查时找不到某个名字不代表没装。 |
| **没有账户豁免** | 所有账户都计时/拦截，包括管理员。家长临时用电脑走「暂停监控」，不要再加豁免名单。 |
| **两台电脑不要整包互相覆盖** | v1.2.0 就是这么回退的：另一台电脑的副本停在旧版本，覆盖后 v1.0～v1.1.2 的修复全没了。覆盖前先对 `package.json` 的版本号，或以一台为准单向同步。 |
| **`quickDay` 不要用 `toISOString()` 取日期** | 那是 UTC，北京时间 0:00～8:00 会算成昨天，「今天免管」会写到昨天。用 `todayLocal()`。 |
| **`task` / `task_record` 是空表** | 预留功能，不是数据损坏。 |
| **`data/` 是唯一需要备份的目录** | 但升级时**不要删**它，删了孩子当天的进度和额度就没了。 |

---

## 8. 改完怎么自检（每次都要做）

```bash
# 1. JS 语法（三个核心文件都过一遍）
node --check src/index.js && node --check src/server.js && node --check src/db.js

# 2. PowerShell 语法（改动过 .ps1 时）
powershell -NoProfile -Command "$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('D:\StudyGate\scripts\ui-agent.ps1',[ref]$null,[ref]$e); if($e.Count -eq 0){'OK'}else{$e}"

# 3. 临时端口试跑，别影响正在运行的 8787
STUDYGATE_PORT=8799 node src/index.js

# 4. 验证通知接口与版本
curl "http://127.0.0.1:8799/api/notices?head=1"
curl "http://127.0.0.1:8799/api/version"
curl "http://127.0.0.1:8799/api/state"
```

跑完记得**结束临时实例**，并确认它没留下假的 `last_heartbeat`（真服务每 20 秒会覆盖，一般没事）。

---

## 9. 发版流程（v1.4 起）

1. 改 `package.json`：`version` 递增、`releaseDate` 改成今天。
2. 在 `docs/CHANGELOG.md` **最上面**加一节（需求 / 改动 / 验证 / 升级注意）。
3. 自检：`node scripts/check-pages.js`，临时端口 + 临时数据目录（`STUDYGATE_PORT` / `STUDYGATE_DATA`）试跑。
4. 发布到 GitHub 仓库 `luyou1256/studygate`：运行 `node scripts/publish-update.js`（生成 `dist/gh-repo/` 里的 `latest.json`、`releases/v<版本>/files/...` 和全量包 `studygate-full-v<版本>.zip`，并打印/执行 git 推送与 `gh release create`）。
5. 本机先手动升一次，之后用家长端「设置 → 版本与更新」验证在线更新能拉到新版。

### 更新模块要点

- 清单 `latest.json`：`version / released / notes / files{相对路径:{sha256, enc?, repo?}}`；文件默认放 `files/<路径>`（文本）或 `.b64`（二进制），发布脚本显式写 `repo: releases/v<版本>/files/<路径>`，老版本文件保留在各自目录。
- 客户端 `src/updater.js` 只允许改 `src/ public/ scripts/ docs/ package.json README.md 安装与验证指南.md`，绝不碰 `data/ runtime/ .git/`；全部下载并校验通过才落盘，旧文件备份到 `data/_update_backup/`。当前版本取 `src/version.js` 的 `APP_VERSION`（运行版本），不读磁盘 `package.json`。
- `POST /api/update/apply`（孩子端，免登录）与 `POST /api/parent/update/apply`（家长端，需 token）共用 `server.js` 的 `applyUpdate()`；孩子端点更新后轮询 `/api/version` 等重启。
- 重启：`schtasks /End /TN StudyGate` → `schtasks /Run /TN StudyGate`（由分离 PowerShell 在旧进程退出后执行）；测试副本用 `STUDYGATE_NO_RESTART=1` 防止误动真实任务，本地模拟仓库用 `STUDYGATE_UPDATE_BASE=http://127.0.0.1:端口/`。
- 孩子端轮询 `GET /api/update/status`（只读内存缓存，不联网）；服务端启动后 8 秒检查一次、之后每 6 小时一次。

### 其它 v1.4 新增模块

- `src/ai.js`：`judge()` 宽松判分（结果缓存表 `ai_judge`）、`identifyProcesses()` 进程识别；Key/接口/模型存 meta `ai_api_key / ai_base_url / ai_model`。
- `src/github.js`：上报 issue。**服务以 SYSTEM 运行，读不到用户级 gh 登录**，所以：meta `github_token`（家长端「设置 → GitHub 上报」填）存在时直接走 REST API；没填才尝试 `gh` CLI；失败返回 `fallback.prefillUrl`（GitHub 新建 issue 页面，标题/正文预填），上报接口 502 响应带 `prefill_url`，前端弹窗一键打开。Token 保存前用 `/user` 校验（401 不保存）。
- `src/mdns.js`：UDP 5353 应答 `<主机名>.local` → 本机 IPv4。
- 数据文件：`src/math-mulan.json`（437 题）、`src/chinese-mujuan-4.json` / `-5.json`（484 题）；导入脚本 `scripts/import-mulan-math.js`、`scripts/import-chinese.js` 都是追加、幂等、不动 `content_version`。当前常规出题主体是 v1.7.0 的教材同步题库（`src/textbook-*.json`）、数学专项（`src/math-special.json`）与图形题（`src/math-figures.json` 104 题 + `src/subject-figures.json` 207 题），旧的知识点树题已按册停用。

---

## 10. 排障地图

| 现象 | 先看哪里 |
|---|---|
| 打不开网页 | 跑 `scripts\doctor.ps1` → `诊断报告.txt`；再确认 8787 是否在监听 |
| 开机就弹"时间到了" | `%LOCALAPPDATA%\StudyGate-agent.log` 开头几行：有没有 `收到通知 #旧编号`（有 = 又重放了） |
| 没玩游戏也在扣时间 | 家长端「总览 → 监控状态」看「当前命中」；「设置 → 运行状态」看「助手看到的窗口」；再用 `scripts\list-windows.ps1` 确认窗口状态 |
| 计时不准 / 少算 | 家长端「游戏 → 扫描进程」看真实进程名，核对 `game` 表规则 |
| 拦截不生效 | 家长端看「执行模式」是否演练模式、有无管理员权限 |
| 家长端打不开 / 忘了密码 | 跑 `scripts\doctor.ps1`；忘了密码用 `scripts\reset-password.ps1 -NewPassword 新密码`，或进设置页改 |
| 升级后功能没变 | 十成是服务没重启，看日志第一行的版本号 |
| 服务反复被杀 | `tamper` 表 + `event_log`；确认看门狗任务 `WinUpdateHelperCheck` 是否还在（v1.4.1 起安装自带，老版本要跑过修复/加固才有） |
