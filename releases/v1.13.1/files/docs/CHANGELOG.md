# StudyGate 更新记录

> 这份文件回答一个问题：**某一版改了什么、为什么改、改在哪里。**
> 项目功能与文件结构见同目录的 `PROJECT-GUIDE.md`。

## 记录规则（下次改代码时照这个来）

1. 改 `package.json` 的 `version` 和 `releaseDate`（唯一版本源）。
2. 在本文件**最上面**加一节，四件事写清楚：
   - **现象**：用户看到什么（原话最好），怎么复现；
   - **原因**：定位到的具体代码/逻辑；
   - **改动**：改了哪些文件、哪一段；
   - **验证**：怎么确认修好了（命令或观察点）。
3. 如果是"改坏了回滚"，也记一节，注明回到哪个版本。

版本号规则（语义化，够用即可）：

| 变更类型 | 版本位 | 例子 |
|---|---|---|
| 修 bug、改文案、调参数 | 第三位 | 1.0.0 → 1.0.1 |
| 加功能、加页面、加规则 | 第二位 | 1.0.1 → 1.1.0 |
| 改数据库结构、改安装方式、要重装 | 第一位 | 1.1.0 → 2.0.0 |

版本号会显示在三个地方，出问题时先对一下：

- 家长端「总览 → 监控状态」卡（`程序版本 vX.Y.Z`），以及「设置 → 运行状态」末尾的「程序版本」
- `http://127.0.0.1:8787/api/version`
- `data/study-gate.log` 启动行（`版本 vX.Y.Z　管理员权限：…`）

---

## v1.13.1 — 2027-01-02（修正五年级上册「小数乘整数」一道答案错误的题）

- **现象**：孩子端出现题目「一根绳子长2.5米，剪成6段同样长的绳子，每段长多少米？」，显示「正确答案：2.5×6=15（米），15÷6=2.5（米），答：每段长2.5米。」——答案明显不对（应是 2.5÷6≈0.42 米）；孩子答 0.416 被 AI 判「应为约0.42米」，同一屏又显示本地答案 2.5 米，前后矛盾。家长反馈「这题不对吧」。
- **原因**：`src/textbook-shuxue-5a.json` 的「二 小数乘法 / 小数乘整数」里混进了一道平均分的除法题（题目生成本身写错），答案用「先乘 6 再除以 6」凑回原长 2.5，导致题目、答案、知识点都对不上。
- **改动**：把这道题改写为同课的小数乘整数题——题目「一根绳子长2.5米，买6根这样的绳子一共长多少米？」，答案「2.5×6=15（米），答：一共长15米。」，解析相应改写；保持「科目/年级/册次/单元/课名」不变，知识点提示「小数乘整数」继续对应；同课其余 10 题逐题检查无误。`package.json` 1.13.1、README 版本行与包名同步。
- **验证**：隔离新库 `openDb()`：该课 11 题，旧错题题干已不存在、新题提示为「知识点：小数乘整数」三行正常；全库课本题 17,239 道带提示仍为 17,239 道。老库重启时 `textbook_bank_hash` 变化触发重播种：按题干匹配不到旧题，没做过的直接删除、做过的停用，做过记录的题保留在 `quiz_log`（不丢作答记录）。

## v1.13.0 — 2027-01-02（补齐 6 年级下册知识点三行提示 137 条，课本题 17,239 道 100% 覆盖）

- **现象**：v1.10.0 补齐 6 上和 1–3 年级后，6 年级下册五科 1,576 道课本题一直没写提示；用户要求「6 年级下册知识点提示现在补上」。
- **改动**：`src/knowledge-points.json` 由 1,349 条扩到 1,486 条（新增 137 条，旧条目不动；改前备份 `backup/knowledge-points-v1.12.0-*.json`）。新增：语文 34、数学 45、英语 20、科学 28、道法 10，全部由 AI 手写（不调 DeepSeek、不用 Key），按题库顺序对位组装（6 下语文有超长课名和双冒号课名，不能手抄键）。`package.json` 1.13.0、README 提示说明与包名、PROJECT-GUIDE 6.8 同步。
- **说明**：至此 1–6 年级全册（英语 3–6 年级）五科课本题 **17,239 道全部带三行提示**；数学专项、图形题按原设计不带提示。
- **验证**：
  - 键覆盖：全量比对课本题库，17,239 道课本题全部命中提示键（覆盖率 100%），无悬空键；1486 条全部 `point≥2 字 / meaning / method` 非空，科学、道法 meaning 无拉丁字母。
  - 隔离新库跑 `openDb()`：课本题 17,239 道带提示 17,239 道、无提示 0 道；带提示题三行格式全部合格；6 下带提示题分布 语文 395 / 数学 489 / 英语 236 / 科学 336 / 道法 120。
  - 6 年级下册（学期设 B）逐科抽题：语文/科学/道法 6 道课本题全带三行提示；数学、英语抽到的课本题全部带提示（混到的专项题按原设计无提示）。

## v1.12.0 — 2027-01-02（家长端「立即关闭」改成先看列表、可单独关某一个）

- **现象**：家长问 v1.11.0 的「立即关闭」是一键全关还是能单独关一个——例如同时开着游戏和抖音网页版，只想关游戏。v1.11.0 是一键全关当前所有命中，不能挑。
- **改动**：
  - `src/index.js`：抽出 `scanMonitoredHits()`（按 pid 合并命中，同一浏览器命中多条网站规则时标签合并显示）、`listMonitoredNow()`（只读返回当前命中列表）；`closeMonitoredNow(pids)` 支持只关指定 pid——**只认当前命中列表里的 pid**，传列表外的进程号一律忽略；指定对象已不在时返回 `{ok:true, items:[], stale:true}`。`ctx` 挂上 `listMonitoredNow` 并让 `closeMonitoredNow` 接收 pids。
  - `src/server.js`：新增 `GET /api/parent/monitored-now`；`POST /api/parent/close-now` 支持 body `{pids:[…]}`（只关这几个），不传或空则关全部；非法 pids 返回 400。
  - `public/parent.html`：按钮改为「查看并关闭正在运行的游戏 / 软件 / 网页」：点击先扫描列出当前命中（名称 + 进程名/进程号；网页项注明「关闭会关掉整个浏览器窗口」），每行有「关闭这一个」，顶部有「全部关闭」；关完自动重新扫描刷新列表，逐项显示「已关闭 / 强制结束 / 没关掉」。
  - `package.json` 1.12.0、README 该节改名并更新用法、PROJECT-GUIDE 6.10 同步。
- **验证**：
  - `node --check src/index.js src/server.js`、`scripts/check-pages.js` 通过。
  - 隔离实例（端口 18997，先删默认规则再加测试规则，暂停监控）+ 模拟进程：受监控游戏 `sgtestgame.exe`、冒牌浏览器 `vivaldi.exe`（标题「测试站 - Vivaldi」命中「测试站·网页版」）、列表外对照 `other.exe`。`GET monitored-now` 同时列出两条；`POST close-now {pids:[游戏pid]}` 约 10 秒只关游戏（`ok:true, forced:true`），冒牌浏览器和 `other.exe` 仍存活；`monitored-now` 只剩网页一条；传 `{pids:[other.exe 的 pid]}` 返回 `items:[]` 且 `other.exe` 不动；不带 pids 再关全部 → 浏览器被关、列表清空。
  - zip 解压冒烟（18998，包内 runtime）：`/api/version`=v1.12.0，`/parent` 含新按钮文案，未登录调 `monitored-now` / `close-now` 均 401。

## v1.11.0 — 2027-01-02（家长端「立即关闭」：一键关掉正在运行的受监控游戏 / 软件 / 网页）

- **现象**：家长问能不能在家长端后台手动关掉孩子电脑上正在运行的游戏或应用；原版本只有「暂停 / 恢复监控」和额度用完自动关闭，没有手动关的入口。
- **改动**：
  - `src/index.js`：新增 `closeMonitoredNow()` 并挂到 `ctx`：现扫一次进程（窗口标题以桌面助手 30 秒内上报为准），只取当前命中——受监控游戏 / 软件 / 模拟器（`findGameProcesses`）+ 标题命中受监控网站的浏览器窗口（`findSiteActivity`）；按 pid 去重后 `enforcer.closeProcess()`（先礼后兵，最多 8 秒强杀），返回 `{ok, items:[{pid,name,label,kind,ok,graceful,forced}]}`。不写防火墙、不改 hosts、不改计时；暂停监控时也能用；不碰 launcher / ignore / anticheat 及监控列表以外的任何进程。
  - `src/server.js`：新增 `POST /api/parent/close-now`（需家长 token）。
  - `public/parent.html`：总览「监控状态」卡片加「立即关闭当前游戏 / 软件 / 网页」按钮 + 结果提示；点前二次确认，关闭后自动刷新状态。
  - `package.json` 1.11.0、README 新增「家长端『立即关闭』」一节、PROJECT-GUIDE 6.10。
- **说明**：`site` 规则只能按窗口整体关掉浏览器进程，不能只关单个标签页；受反作弊保护关不掉的进程会如实回显「没关掉」，仍按原规则等额度用完自动注销。初版把 `closeProcess()` 的 `sent=false` 当失败提前返回，导致回执误报「没关掉」（进程其实 8 秒后被杀），已改为等回调。
- **验证**：
  - `node --check src/index.js src/server.js`、`scripts/check-pages.js` 通过。
  - 隔离实例（端口 18997，暂停监控状态）+ 模拟进程（`node.exe` 改名的 `sgtestgame.exe`、`vivaldi.exe`，另有不在监控列表的 `other.exe` 作对照；`POST /api/agent/windows` 给冒牌浏览器配标题「测试站 - Vivaldi」）：添加游戏规则 `sgtestgame.exe` 与网站规则「测试站·网页版」后 `POST /api/parent/close-now` 约 10 秒返回两条均 `ok:true, forced:true`（先礼失败后强杀），两个命中进程已结束、`other.exe` 仍存活、本机真实 Chrome 进程未受影响；再点一次返回 `items: []`；日志记录「家长端立即关闭：测试游戏、测试站·网页版（网页） → 已强制结束、已强制结束」。

## v1.10.1 — 2027-01-02（修复孩子端更新写完后报「removed is not defined」）

- **现象**：孩子端（v1.7.4）点「立即更新」到 v1.10.0，文件下载校验通过后报错「更新失败：removed is not defined」，版本号仍显示 v1.7.4；v1.10.0 的文件其实已经全部写到磁盘。
- **原因**：`src/updater.js` 的 `apply()` 在最后组装返回值时写了 `removed` 字段，但 `const removed = []` 只在 `check()` 里定义，`apply()` 里没有——文件全部落盘后抛 `ReferenceError`，被外层 catch 包成「更新失败：…」返回，前端以为没更新成功就不会重启服务。v1.7.4 起就有这个隐患，只是以前没走到成功返回那一行。
- **改动**：`apply()` 里补 `const removed = [];`（apply 不删旧文件，返回空数组）。`package.json` 升 1.10.1，README 版本行与部署包名同步。
- **验证**：本地静态镜像（把发布目录挂到 127.0.0.1 端口，`STUDYGATE_UPDATE_BASE` 指过去）用 v1.7.4 旧副本走一遍 `apply()`：文件全部更新到 1.10.1，旧代码仍会抛 removed 错误；重启后运行 1.10.1，`/api/version` 为 v1.10.1，再次 `apply()` 返回「已是最新版本」。用一份把版本号改回 1.7.4 的 1.10.1 副本走 `apply()`：返回 `ok:true`，188 个文件全部校验通过写入，不再抛错。

## v1.10.0 — 2027-01-02（补齐 6 上 + 1–3 年级知识点三行提示，共 802 个知识点）

- **现象**：v1.9.0 交付时 4、5 年级上下册有知识点提示，但 6 年级上册和 1–3 年级的题（含 5 年级暑假衔接预习 6 上的题）没有提示；用户要求「先把 6 上、1–3 年级的知识点提示补上」。
- **改动**：
  - `src/knowledge-points.json`：由 547 条扩到 1,349 条（新增 802 条，旧 547 条不动）。新增覆盖：6 上五科 125 条（语文 34、数学 27、英语 25、科学 28、道法 11）；1–3 年级 677 条（语文 1A42/1B37/2A36/2B36/3A34/3B35；数学 1A43/1B38/2A42/2B26/3A50/3B31；英语 3A19/3B19；科学 1A–2B 各 13、3A24/3B24；道法 1A16/1B16/2A16/2B16/3A13/3B12）。全部由 AI 手写，不调 DeepSeek、不用 Key。
  - `package.json` 1.10.0、`README.md`、`docs/PROJECT-GUIDE.md` 6.8 同步更新覆盖范围与包名。
- **说明**：**6 年级下册（语文 395、数学 489、英语 236、科学 336、道法 120，共 1,576 道课本题）仍未写提示**，本轮不在范围内；数学专项、图形题按原设计不带提示。
- **验证**：
  - 隔离新库跑 `openDb()`：active 18,045 题，课本题 17,239 道中带提示 15,663 道（数学 4,589 / 科学 2,782 / 英语 2,007 / 语文 4,500 / 道法 1,785），无空提示；未带提示的 1,576 道全部在 6 年级下册；带提示课本题的三行格式全部完整（`知识点：/意思：/怎么用：` 各一行）。抽题验证 1/2/3/6 年级上册五科，课本题均带三行提示，混到的数学专项/图形题按原设计无提示。
  - 老库升级模拟：改坏一条提示并把 `textbook_bank_hash` 置旧值后重开 `openDb()`，提示被刷回、`content_version` 不变、带提示题仍为 15,663 道。
  - 隔离实例 HTTP 冒烟（端口 18996）：`/api/version` 返回 `v1.10.0 (2027-01-02)`；1 年级上册语文、6 年级上册语文/数学/科学/英语/道法抽题返回的课本题 `hint` 均为三行。前端 `hintBox`（v1.8.0 起未改动，`white-space:pre-line` 渲染 `question.hint`）沿用同一路径。

## v1.9.0 — 2027-01-02（学期改四模式：上册 / 下册 / 寒假衔接 / 暑假衔接，去掉自动）

- **现象**：原来学期只有「自动 / 上册 / 下册」三项，「衔接」没有单独选项；寒假和暑假都用同一个「衔接」的话，暑假会按「上册接下册」出错题（应该接下一个年级上册）。另外用户明确「自动」不再需要，由家长手选。
- **改动**：
  - `src/quiz.js`：`currentTerm(db, date, grade)` 支持 `A` 上册 / `B` 下册 / `W` 寒假衔接 / `S` 暑假衔接；老库 `auto` 或空值走 `autoTerm()` 按日期折算；**六年级选 `S` 自动退回按日期的上/下册**。新增 `bridgePools()`（W：温故=本年级上册、知新=本年级下册；S：温故=本年级下册、知新=下一年级上册）、`bridgePicks()/bumpBridgePicks()`；`nextQuestion()` 新题改为 `freshFrom(年级, 册次, 是否只挑带提示)`，衔接模式按 `picks % 4 === 3` 决定知新，即 **温故 3 : 知新 1**，知新优先带知识点提示的题；温故/知新池互补兜底。
  - `src/db.js`：新建表 `bridge_pick (date, subject, picks)` 记录每天每科出过几道衔接新题（重启不掉、按天重置）。
  - `src/server.js`：`/api/quiz/subjects` 返回的 `term/termLabel` 按新四模式，衔接模式题量 = 温故池 + 知新池；`/api/parent/overview` 的 `config.term_mode` 把老库 `auto` 折算成当前 A/B、六年级不保留 S；`PUT /api/parent/config` 与 `PUT /api/parent/identity` 只收 `A/B/W/S`（`auto` 报错），六年级选 `S` 返回 400「六年级不做暑假衔接，请选上册或下册」；年级改成六年级时若原来是 `S` 自动退回按日期学期。
  - `public/parent.html`：学期下拉改为 上册 / 下册 / 寒假衔接 / 暑假衔接（**去掉自动**），旁边说明写清四种模式、3:1 比例、六年级无暑假衔接；`syncTermOptions()` 在年级切到六年级时隐藏并禁用「暑假衔接」、已选则改回下册。
  - `public/index.html`：孩子端日期行显示当前学期（`termLabel`，如「4 年级 · 寒假衔接」）。
  - `package.json` 1.9.0、README 新增「学期四种模式」表、PROJECT-GUIDE 6.9。
- **说明（与原计划的差异）**：原计划另写约 1,000 道下册重点衔接题，实际**没有另写新题**——衔接的温故、知新直接取现有同步题库（每科每册 150–600 道，全部按课本+带知识点提示），覆盖面比 1,000 道更大，也避免手写题与课本脱节；知新题优先挑带三行提示的题（4/5 年级全册有，6 上及 1–3 年级暂无提示）。
- **验证**：
  - 隔离库直接调 `nextQuestion`（数学 4 年级，1/2 当天）：W 模式序列 `4A 4A 4A 4B 4A 4A 4A 4B`；S 模式 `4B 4B 4B 5A 4B 4B 4B 5A`；A 模式全 `4A`、B 模式全 `4B`；老库 `auto` 按日期得 A；`currentTerm(grade=6, S)` 返回 A（1 月）。
  - HTTP 冒烟（18994）：4 年级 W → subjects `term=W, termLabel=寒假衔接`，数学题量 1053（上册 321+下册 462+专项/图形等）；六年级 W 正常；6 年级 S → 400 带中文提示；config 传 `auto` → 400；库里手改 `term_mode=auto` 后 overview 折算为 `A`；5 年级 S → subjects `term=S`，`/api/quiz/next?subject=数学` 连抽 4 道依次为 5 下、5 下、5 下、6 上（第 4 道无提示，6 上还没写知识点）。
  - 无头 Chrome 家长端：5 年级学期下拉 4 项可选；年级切 6 → 暑假衔接隐藏+禁用且自动改成下册，保存成功；切回 5 → 重新可选。

---

## v1.8.0 — 2027-01-02（4/5 年级五科 547 个知识点三行提示，覆盖 6,306 题）

- **现象**：家长反馈孩子做题时旁边的提示不够好，应直接指出用到哪个知识点、解释知识点意思，并给公式/方法，让孩子举一反三。原题库 `hint` 只有零星几道题有，绝大部分题右侧提示框是空的。
- **改动**：
  - 新增 `src/knowledge-points.json`：按「科目|年级|册次|单元|课」索引 547 个知识点（语文 135、数学 151、英语 108、科学 104、道法 49），每条含 `point`（知识点）、`meaning`（意思）、`method`（怎么用：公式/方法/口诀/易错点）。
  - `src/textbook-bank.js`：`loadRows()` 读入知识点文件并计入 `textbook_bank_hash`；新题入库写 `hint`、老题更新同步刷新 `hint`（`UPDATE ... hint = ?`）；`hintText()` 拼三行文本。
  - `public/index.html`：提示框标题改「💡 知识点提示」，宽度 220→300px，正文 `white-space:pre-line` 分三行显示；所有科目/模式共用。
  - `package.json`、`README.md`、`docs/PROJECT-GUIDE.md`：版本 1.8.0、包名 `studygate-full-v1.8.0.zip`；新增 README「知识点三行提示」说明与 PROJECT-GUIDE 6.8 节。
- **验证**：
  - 新库 `openDb()`：active 18,045 题，带知识点提示 6,306 题（语文 1,543 / 数学 1,665 / 英语 1,263 / 科学 1,247 / 道法 588），547 个知识点全部被至少一道题引用、无悬空键。
  - 老库升级模拟：清空 100 条 hint 并把 `textbook_bank_hash` 改为过期值后重新 `openDb()` → 6,306 条提示全部恢复、active 仍 18,045、原题 id 与记录不变。
  - 隔离实例 `/api/quiz/next?subject=语文` 返回的 `hint` 为三行文本；无头 Chrome 打开孩子端点击「语文」：右侧「💡 知识点提示」三行正常显示（300px 宽，约 220px 高，不挤题干）。

---

## v1.7.8 — 2027-01-02（判题全面重做 + 拼音题改选择 + 24 处题库数据修正 + AI 未配置拦截）

- **现象**：用户反馈新题库判题「有些题设置非常不合理」——括号中文/英文、少一个标点就被判错，明明做对却判错，打击孩子；拼音声调填空题声调符号难打；简答题没配 AI 时也会出给孩子。
- **原因**：`src/quiz.js` 原先只做字符串/数值的简单归一化，多空题按「整串或逐备选」比对，英语不认缩写、严格题反而宽；`src/textbook-*.json` 中 24 处答案本身写错或与题干空数不符；部分拼音填空题答案依赖带调拼音字母；`submitAnswer()` 只在判错后对 `short` 走 AI，没配 Key 仍让题出给孩子。
- **改动**：
  - `src/quiz.js`：新增/改写 `normEn`、`expandEn`、`isStrictEn`、`normStrictEn`、`normMath`、`parseNumeric`（含分数/小数/百分数/带分数/中文数字/元角/余数）、`numVariants`、`isFormatStrict`、`mathAltMatch`、`blankSpans`、`multiModel`、`splitParts`、`multiMatch`、`check`；多空题按题干空位/`|`/`；`拆组逐空比对，数学与英语各自做等价匹配，纯标点空做半角/全角统一；`isOpenEnded`（开放题关键词 + 答案含「答案不唯一/合理即可/示例/略」+ 主观题字数阈值）、`requiresAi`（简答或拆不开的多空题）、`needsAiJudge`；`publicQuestion` 多返回 `needsAi`；`nextQuestion` 多返回 `aiConfigured` 并支持 `skipIds`（已跳过题不再出）；`submitAnswer` 遇到必须 AI 而没配 Key 返回 `{needAi:true, code:428}` 且不消耗凭证、不判错；`_judge` 导出供测试。
  - `src/server.js`：`/api/quiz/next` 接收 `skip` 逗号列表；`/api/quiz/answer` 转发错误时带 `needAi` 给前端。
  - `public/index.html`：新增 `skippedIds`；题目 `needsAi && aiConfigured===false` 时显示 AI 提示页和【先换一道题】；提交返回 `needAi` 时显示提示（含家长端路径）并恢复提交按钮，不判错。
  - `src/textbook-yuwen-*.json`（全部 12 册语文）：46 道带调拼音/读音填空题（`type:'fill'`）改成四选一选择题（`type:'choice'`，正确读音 + 3 个换声调干扰项，答案存下标），其中「笋芽儿 / 出没风波里 / 京口瓜洲一水间 / 单韵母四声」4 道另行构造选项。
  - 全部 `src/textbook-*.json` 数据修正 24 处：英语宽松化或答案修正 2 处；多空答案补/删空 9 处（竖式余数、方程、分成、比等）；答案补全 7 处（“正”字笔画、「17 里面」、平移方向、「听声音/看颜色」等）；中文数字补阿拉伯备选 6 处。
  - `src/db.js`：新增 `fixBadQuestions(db)`（幂等），修正 4/5 年级旧题库成语选择题选项重复（`["乱七八糟","井然有序","手忙脚乱","乱七八糟"]` → 末项改「杂乱无章」）；`src/content.js` 同步。
  - `src/ai.js`：判分 system prompt 首句改为「你是一位小学老师，在判断孩子各科填空题/简答题的答案对不对」。
  - 从 GitHub 仓库 `luyou1256/studygate`（公开）重新拉取核实：仓库最新发布为 v1.7.4，本副本在其基础上叠加 v1.7.5–v1.7.7 改动，无冲突；补回 3 个 v1.7.4 原有脚本（`scripts/clean-mulan-math.js`、`scripts/extract-mulan-math.py`、`scripts/import-mulan-math.js`）。
  - 文档：README 新增「判题规则」一节；`docs/PROJECT-GUIDE.md` 增补 6.7 判题链路说明；版本号 1.7.8、包名 `studygate-full-v1.7.8.zip`。
- **验证**：
  - `node --check` 全部核心文件通过；隔离数据目录 `tmp/v178` 新建库：active 18,045 题（choice 6082 / fill 5416 / judge 3881 / short 2666）；46 道拼音题均为 `choice`，无残留拼音填空；成语重复选项 0；6 处题干修正、5 处答案修正生效。
  - 判题单测 51 例通过：全半角括号、多空只填一个判错、顿号/逗号连写判对、分号分组、带单位、`*`/`x`/全角、方程 x 不误判、角度/元角小数、分数↔小数↔百分数、最简/用小数表示从严、带分数、中文数字、口诀阿拉伯、余数 `...`/`余`、缩写与全称、`shouldn't` 写 `do not` 判错、严格大小写/标点、英语多空短语/词序反判错、「有的…有的…」判为歧义交给 AI。
  - 全库自检：除 1 条纯标点多空题（修复 `pnorm` 后已过）外，无「标准答案自己判错」。
  - 老库升级模拟（`tmp/legacy`）：拼音题 id 7770 原地 `fill → choice`；旧坏题停用并插入新题 25728；历史作答记录保留。
  - 流程测试（`tmp/flowdb` + 本地 mock AI 18992）：未配 AI 时简答题返回 `needsAi`、`aiConfigured:false`、提交 428 且凭证不消耗；配 Key 后同 token 提交走 AI 判对；多空歧义题跳过后返回「剩下的题需要家长配置 AI 判分后才能做」；配 Key 后可正常出题判分。
  - 无头 Chrome（CDP 19223）：语文科目遇到简答题显示 🤖 提示与【先换一道题】；点击后显示结束页说明；开放填空题提交本地不认识的答案时提示找家长配置、提交按钮恢复可用；填参考答案判对 +2 分钟。

---

## v1.7.7 — 2027-01-02（家长端日历：修好区间选择，重叠设置只切重叠段）

- **现象**：家长端「日历」点「📅 点选日期区间」后，只能选中某一天，没法一次设一段（比如把 1 月 18 日到 2 月 25 日整段设为假日）。
- **原因**：
  - `public/parent.html` 的 `pickDay()` 第一次点击就把开始日和结束日同时设成同一天，第二次点击又因「结束日已有值」重置成新的单日，区间永远选不出来。
  - `src/server.js` 的日历 POST 只允许 `holiday / school_day / free`，前端下拉里的「周五」「周末」会被拒（参数不对）。
  - 重叠处理是直接 `DELETE` 整个旧区间：先设了整段寒假，再单独把某个周六设成补课（或点「今天免管」时正好落在整段假期里），整段寒假会被一起删掉。
- **改动**：
  - `public/parent.html`：`pickDay()` 改成「第一次点选开始日、第二次点选结束日、选完后再点重新开始」；只点开始日就点确定按单日处理；弹窗内提示与下方说明同步改写（跨月先翻月再点结束日）。
  - `src/server.js`：`POST /api/parent/calendar` 放行 `friday`、`weekend`；校验日期格式（`YYYY-MM-DD`）；重叠时改为把旧区间被覆盖的中间段切出来、两侧剩余日期保留插入（新记录 id 最大、优先生效），不再整条删除。以上写在同一事务里。
  - `package.json`、`README.md`：版本号 1.7.7、部署包名 `studygate-full-v1.7.7.zip`，README 日历说明同步。
- **验证**（隔离数据目录 18950 端口 + 无头 Chrome）：
  - 弹窗点 2027-01-18 → 提示「开始 · 再点结束日」；切到 2 月点 2027-02-25 → 选中 1/18 至 2/25；确定后点「添加」→ 日历表新增一条 `2027-01-18 ~ 2027-02-25 holiday`。
  - 只点 2027-01-15 直接确定 → 按单日添加入库。
  - 再设 2027-02-06 单日补课 → 原寒假自动切成 `1/18–2/5`、`2/6 上课日`、`2/7–2/25` 三段，其余日期按假日解析；跨多条旧记录部分重叠同样正确切割，非法区间被拒。
  - 「周五」类型可保存，preview 返回 `friday（手动指定）`；「今天免管」落在长区间内只改当天，不再删整段。

---

## v1.7.6 — 2027-01-01（补四、五、六年级下册 72 篇范文 + 按上下册区分展示）

- **现象**：v1.7.5 只补齐了四、五、六年级**上册**的范文，春季学期（下册）孩子没有可抄的作文；且前端文案写死「X 年级上册」，四年级同一「第一单元」在上、下册里主题完全不同（上册「推荐一个好地方」下册「我的乐园」），不区分册次会把两册单元混在一起。
- **改动**：
  - `src/essays.json`：新增四、五、六年级下册原创范文 72 篇（4 年级 8 个单元 × 3 篇、5 年级 8 个单元 × 3 篇、6 年级 6 个单元 × 4 篇，含逐段旁批与名师点评），全库 122 → 194 篇；原有条目补 `term: "A"`，下册条目 `term: "B"`，下册 id 用 5 位编号（`年级*10000+单元*100+篇序`，如 40101、50101、60101），不与上册冲突。
  - `src/db.js`：`essay` 表新增 `term TEXT NOT NULL DEFAULT 'A'`（`migrate()` 里 `ALTER TABLE essay ADD COLUMN term`，老库自动补列，已有抄写记录不动）；`seedEssays()` 的 upsert 同步写 `term`。
  - `src/server.js`：`GET /api/essays` 按「上册在前、下册在后」排序，并按「册次 + 单元」分组（每组带 `term`），响应条目与 `parseEssay()` 多返回 `term`；家长端 `essay-copies` 查询带上 `e.term`。
  - `public/index.html`：首页卡片文案改为「X 年级 · 范文 N 篇」（不再写死上册），列表分组标题显示「上册/下册 · 第X单元 · 主题」，展示页顶部与元信息标明册次。
  - `public/parent.html`：待检查记录的元信息显示「X年级上册/下册」。
  - `scripts/import-essays.js`：重建 5 年级上册时只替换 5 年级上册条目，其他册次与其他年级原样保留；生成的条目带 `term: "A"`。
  - `package.json`、`README.md`、`docs\PROJECT-GUIDE.md`、`安装与验证指南.md`：版本号 1.7.6、范文 194 篇说明、部署包名 `studygate-full-v1.7.6.zip`。
- **验证**：隔离数据目录启动（18790 端口）→ `essay` 194 篇（4 上 24 / 4 下 24 / 5 上 74 / 5 下 24 / 6 上 24 / 6 下 24）；年级切 4/5/6 → `/api/essays` 返回 48/98/48 篇，分组数 16/15/14，下册组数 8/8/6；六年级下册《我穿越到了2080年》详情返回 term=B、6 段旁批 → 提交 → 家长端待检查显示「6年级下册」→ 通过 → 孩子端状态 done、当日考核记录 +40；模拟旧库（删掉 `term` 列）重启 → 自动补列、194 篇重新分册、原抄写记录保留；无头浏览器检查首页卡片显示「6 年级 · 范文 48 篇」。

---

## v1.7.5 — 2027-01-01（抄作文扩到四、六年级 + 按孩子年级展示）

- **现象**：抄作文范文库只有五年级上册 74 篇，但孩子端对所有年级都展示同一批五年级作文；六年级、四年级孩子抄的是不属于自己年级的单元作文。
- **原因**：`src/essays.json` 只有 5 年级 7 个单元的数据，且 `essay` 表没有年级字段；`GET /api/essays` 直接 `SELECT ... WHERE active = 1` 返回全库，没有按孩子端「年级」设置过滤。
- **改动**：
  - `src/essays.json`：原有 74 篇补 `grade: 5`；新增四年级上册 24 篇（8 个单元 × 3 篇，id 4101–4803）与六年级上册 24 篇（8 个单元 × 3 篇，id 6101–6803），共 122 篇；新篇均为原创范文（含段落旁批与名师点评），不依赖外部 docx。
  - `src/db.js`：`essay` 表新增 `grade INTEGER NOT NULL DEFAULT 5`（`migrate()` 里 `ALTER TABLE essay ADD COLUMN grade`，老库自动补列，已有抄写记录不动）；`seedEssays()` 的 upsert 同步写 `grade`。
  - `src/server.js`：`GET /api/essays` 按 `ctx.getMeta('grade')` 过滤（`WHERE active = 1 AND grade = ?`），响应多返回 `grade`；`parseEssay()` 与家长端 `essay-copies` 查询带上 `grade`。
  - `public/index.html`：首页卡片显示「X 年级上册 · 范文 N 篇」，列表顶部标年级，空列表提示「X 年级暂时没有可抄的范文」，范文展示页 meta 加年级。
  - `public/parent.html`：待检查列表标出 `X年级`。
  - `scripts/import-essays.js`：重建 5 年级范文时保留 `essays.json` 里其他年级的条目，不再整文件覆盖。
  - `package.json`：1.7.4 → 1.7.5（2027-01-01）。
- **验证**：隔离数据目录启动（18788 端口）→ `essay` 122 篇（4 年级 24 / 5 年级 74 / 6 年级 24）；切 meta `grade` 为 4/5/6/2 → `/api/essays` 分别返回 24/74/24/0 篇，标题与单元对应正确；四年级提交一篇 → 家长端待检查显示「4年级」→ 通过 → 孩子端该篇变「已抄」、当日 earned +40；模拟旧库（删掉 `grade` 列）重启 → 自动补列、122 篇重新分级、原抄写记录保留；无头浏览器检查首页卡片显示「4 年级上册 · 范文 24 篇」。

---

## v1.7.4 — 2026-12-28（修快捷方式 + 孩子端可自助更新）

- **现象**：另一台电脑下载全量包安装后，① 双击公共桌面「答题攒分」弹「无法打开此 Internet 快捷方式。协议 `http` 没有注册的程序」；② 孩子端弹「🔒 需要更新后才能继续（v1.4.2 → v1.7.3）」，只有「我已请家长更新，重新检查」按钮，必须去家长端点更新，否则答不了题。
- **原因**：
  1. `scripts/install.ps1` / `scripts/harden.ps1` 在公共桌面创建的是 `答题攒分.url`（`[InternetShortcut]`），双击依赖系统 `http` 协议关联；目标电脑该协议未注册即报错。
  2. `public/index.html` 的更新遮罩只提示去家长端点「立即更新」；`/api/update/apply` 不存在，只有需家长登录的 `/api/parent/update/apply`。
  3. `src/updater.js` 的 `currentVersion()` 读磁盘 `package.json`，全量包覆盖后旧进程会误以为自己已是新版。
- **改动**：
  - 新增 `scripts/shortcut.ps1`（UTF-8 BOM）：按 Edge/Chrome/Firefox/IE 顺序找本机浏览器，创建 `答题攒分.lnk` 直接指向浏览器 exe + `http://127.0.0.1:8787/`，不再依赖 `http` 协议关联；同时删除旧 `.url`。`install.ps1`、`harden.ps1` 改为调用它，`uninstall.ps1` 同时清 `.url` 和 `.lnk`。
  - `src/server.js`：抽出 `applyUpdate()`，新增无需家长登录的 `POST /api/update/apply`，家长端接口复用同一函数。
  - `public/index.html`：更新遮罩加「立即更新」主按钮 + 状态行 +「重新检查」，点更新后轮询 `/api/version` 等重启并自动恢复答题。
  - `src/updater.js`：`currentVersion()` 改用 `src/version.js` 的运行版本 `APP_VERSION`，避免磁盘与运行版本不一致导致误判。
- **验证**：`node --check` 与前端内联脚本语法通过；PowerShell Parser 检查 4 个 ps1 无语法错，`Find-StudyGateBrowser` 命中 Edge；隔离实例（18787）实测 `/api/update/apply` 无家长 token 返回 200「当前已是最新版本」、`/api/parent/update/apply` 无 token 仍 401、孩子端页面含「立即更新」按钮。
- **注意**：v1.4.2 的旧页面本身没有「立即更新」按钮，需先双击 `1-安装.cmd` 切到 v1.7.4 服务；之后所有版本更新在孩子端或家长端都能一键完成。

---

## v1.7.3 — 2026-12-28

**主题：PlayFan 加入监控名单，并按公开清单预置 25 个在线游戏平台。**

### 现象
- 用户问「现在的规则能识别在线游戏的网站吗」，并要求把 `playfan.online` 加入监控名单、找一份在线游戏清单加入，以及了解是否有同类聚合平台。
- v1.7.2 的 `kind='site'` 仅预置抖音、哔哩哔哩、4399、7k7k、3366 共 5 个网站；其余在线小游戏站/游戏平台不在名单里。
- 核查 `playfan.online`：它不是浏览器即玩的网页小游戏站，而是需安装的 Windows 游戏启动器/商店（Store/Community/Library），主推 5v5 射击 SEKTRA，客户端通过夸克网盘分发，因此既要挡网站域名，也要能识别客户端窗口。

### 改动
- `src/db.js` `PRESETS` 新增 25 条 `kind='site'` 规则 + 1 条 `kind='game'` 规则，共 30 条网站规则、98 个去重域名：
  - PlayFan：`PlayFan·游戏平台`（`playfan.online,www.playfan.online`）+ `PlayFan 启动器`（`title:PlayFan`，按窗口标题识别）。
  - 国内在线小游戏/页游/云游戏：2345小游戏、2144、17yoo 易起游、360小游戏、360游戏导航、hao123游戏频道、小猪秒玩、游侠小游戏、咪咕快游、畅玩空间、小霸王在线红白机。
  - 海外在线游戏：Poki、CrazyGames、Y8、KBHGames、Friv、Lagged、PacoGames、AllWebGames、iogames.space、GamesForTheBrain、Kiz10、Foddy。
  - 经典网页游戏合集：classic.minecraft.net、pvz.heheda.top、fn.heheda.top、ngu.heheda.top、vw.heheda.top、cs-online.club、game.chronodivide.com、taiko.bui.pm。
  - 参考清单：3DM《网页游戏链接大全2025》《免费小游戏秒开入口在线玩》及国内主流小游戏站；**未收录**扣哒世界、少儿编程网等游戏化学习站点，避免误伤学习。
- 每个平台单独一条规则，label 中「·」前关键字同时供浏览器窗口标题识别，家长端可逐个启停；`ensurePresets` 按 label 幂等更新，保留家长改过的启用/停用状态。
- 文档：README、`docs/PROJECT-GUIDE.md` 同步。

### 验证
- 真实库副本 `openDb()` 导入后：网站规则 30 条、去重域名 98 个，`PlayFan·游戏平台` 与 `PlayFan 启动器` 均存在。
- 标题识别抽查：PlayFan、Poki、4399 浏览器窗口均命中对应规则；百度首页 0 误伤。

---

## v1.7.2 — 2026-12-28

**主题：语文 / 英语 / 科学 / 道法图形题（207 道，全科目配图覆盖）。**

### 现象
- v1.7.1 只补了数学图形题 104 道；用户要求「其他科目图形题也一起补上」。
- 原有 17,734 道教材同步题里，非数学科目几乎全为纯文本，科学实验仪器读数、电路、食物链，英语看图识词/方位/钟面，语文象形字/田字格/古诗配图，道法标志/分类/平面图等题型缺少配图。

### 改动
- 新增 `scripts/gen-subject-figures.js`（不调 AI，纯代码绘内联 SVG + 参数化出题）→ `src/subject-figures.json`，**207 题**：科学 62、英语 66、语文 43、道法 36；按年级 1/2/3/4/5/6 为 22/24/53/39/42/27；choice 179 / fill 24 / judge 4，399 KB。
  - 科学：温度计、量筒、弹簧测力计、天平读数，串/并联电路与开关，杠杆动力臂，月相，食物链，天气符号，风向标，植物器官，昆虫结构，磁铁磁极，影子方向，校园生物分布图图例。
  - 英语：水果/动物/文具/颜色/食物/交通工具看图选词与数数，方位介词，钟面时间，身体部位，季节，价签问答，课程表。
  - 语文：象形字演变，田字格笔画与结构，看图猜成语，古诗配图选句，方位看图，统计图表信息提取。
  - 道法：交通信号灯，交通/安全标志，垃圾分类，情绪表情，家庭关系树，校园平面图，作息时间表，国旗，传统节日，地图方向。
- 图形与答案由同一组参数计算，脚本内置自检（SVG 完整、坐标范围、选项互异、答案下标/非空、填空线、题干去重）；不依赖图片文件，复用 v1.7.1 的 `question.figure` 与孩子端/家长端渲染。
- `src/textbook-bank.js`：`loadRows()` 读 `subject-figures.json` 并计入内容哈希，共用 `TAG3='【图形】'` 与停用排除规则；其余链路（导入、出题、渲染、判分、审题）无需改动。
- 文档：README、`docs/PROJECT-GUIDE.md` 同步。

### 验证
- 真实库副本 `openDb()`：总题 26,634，图形题 311（数学 104 + 科学 62 + 英语 66 + 语文 43 + 道法 36），`figure` 均非空且 `active=1`，旧知识点树题 active 残留 0；二次启动哈希跳过、题数不变。
- 测试库副本放开额度回归：336 次随机出题（带图 13 次）、28 次故意答错均判错并返回正确答案；停用非图形题后定向出题覆盖 311/311 道图形题，按正确答案全部判对，异常 0。
- 16 张代表性配图 headless 截图抽查渲染正常（修复了天平砝码标签拥挤、方位题球未绘制、苹果图形不直观三处瑕疵）；SVG 坐标越界 0。

---

## v1.7.1 — 2026-12-28

**主题：数学图形题试点（104 道带内联 SVG 配图，1–6 年级）。**

### 现象
- 用户问「这次有带图的题吗」。v1.7.0 的 17,734 题全是纯文本：题库 JSON 无图片字段、`question` 表只有 `passage`（阅读材料文本）、前端 `passageBox.textContent` 纯文本渲染；仅 89 道题含「看图/如图/（图：…）」等文字占位描述（数学 66、科学 13、英语 8、语文 2），不看图也能答但不直观。
- 教材站点只抓了课时划分与题型、没取原图；DeepSeek 生成的是纯文本 JSON，也没有图形资源。

### 改动
- 新增 `scripts/gen-math-figures.js`（不调 AI，纯代码绘内联 SVG + 参数化出题）→ `src/math-figures.json`，**104 题**，1–6 年级分别 18/20/20/15/16/15 题，题型 fill 65 / choice 33 / judge 6，219.7 KB。覆盖数一数、比多少、分与合、位置、乘法阵列、线段图（和差/和倍）、钟面、尺子刻度、方格面积周长、分数涂色、条形/折线/扇形统计图、轴对称、角的度量、平行四边形格点、组合图形、长方体、数轴、圆、位置与方向、圆柱等 22 类图形。图形与答案由同一组参数计算，脚本内置自检（SVG 完整、选项互异、答案下标、填空线、题干去重）。
- `src/db.js`：`question` 表加 `figure TEXT`（内联 SVG 源码），迁移数组加 `ALTER TABLE question ADD COLUMN figure TEXT`。
- `src/textbook-bank.js`：新增 `TAG3='【图形】'`，`loadRows()` 读 `math-figures.json` 并计入内容哈希；`ins`/`upd` 写入 `figure`；existing/tagged 清理与按册停用规则排除 `【图形】`（避免 `term=NULL` 被上册停用误伤）。
- `src/quiz.js` `publicQuestion()`、`src/server.js` `questionOut()` 返回 `figure`。
- `public/index.html`：新增 `#figureBox`，用 `img` + `data:image/svg+xml` 渲染（不执行 SVG 内脚本）；`public/parent-bank.js`：题库详情/随机审题显示配图，列表标注「有配图」。
- 文档：README、`docs/PROJECT-GUIDE.md` 同步。

### 验证
- 真实库副本 `openDb()`：总题 26,427，图形题 104 且 `figure` 均非空、`active=1`，旧知识点树题 active 残留 0；二次启动哈希跳过、题数不变。
- 测试库副本放开额度后回归：420 次随机出题全部来自新题库，图形题自然出现 11 次且 `figure` 与库中一致；40 次故意答错均判错并返回正确答案；停用其他题后定向出题 104 次，覆盖 104/104 道图形题且按正确答案全部判对，异常 0。
- 10 张代表性配图 headless 截图抽查渲染正常；前端 JS 语法检查通过。

---

## v1.7.0 — 2026-12-28

**主题：1–6 年级全科目教材同步题库 + 数学经典专项（共 17,734 题）。**

### 现象
- 孩子反馈科学、道法题少又单一，希望按教材原版与课后练习/课时练习的样式出题；数学题针对性不强，希望覆盖和差问题、鸡兔同笼、交换律/结合律/分配律、简便计算等经典专题。
- 21世纪教育网有配套《课时作业》《同步练习》，但完整题目与答案需登录/付费，网页只给课时划分与片段；因此**按它的课时划分 + 课后练习题型原创出题**，不抄原题。

### 改动
- 新增 `scripts/fetch-textbook-outlines.js`、`scripts/enrich-textbook-outlines.js`、`scripts/textbook-outlines/*.json`：从电子课本网抓 1–6 年级 5 科上下册共 **56 册**目录（语文统编版、数学人教版、英语人教 PEP、科学教科版、道法统编版），补齐 1496 课每课 4~6 条考点；只有单元名的新教材目录按实际课时拆分。4–6 年级下册新教材未出，按现行版出题并标注。
- 改造 `scripts/gen-textbook-bank.js`：各科按课后练习/课时练习的题型配比出题（语文 4 选择+2 判断+4 填空+2 简答；数学 3+2+5+2，含口算/竖式/解决问题；英语 4+2+4+2；科学/道法 5+4+2+1），每题带解析；校验题型/选项/答案/重复，失败带错误重试，缓存 `_gen/textbook/` 支持断点续跑；合并时跳过目录板块名（如「阅读」）并去掉同册重复题干。结果 56 册 `src/textbook-*.json`，去重后 **17,239 题**。
- 新增 `scripts/math-special-outline.json`（33 个专题、145 条方法考点）与 `scripts/gen-math-special.js` → `src/math-special.json`，**495 题**，按用户选择并入常规题库随机出题，解析以 `【专项】` 开头。
- `src/textbook-bank.js` 扩到 56 册 + 专项：按 `subject+grade+term+prompt` 幂等 upsert、内容哈希（`textbook_bank_hash`）没变跳过；每册首次导入写 `textbook_<册>_v1` 并停用该科目+年级+学期的旧知识点树题；`【专项】` 题 `term=NULL` 不被上册停用规则误伤；不动 `CONTENT_VERSION` 与答题记录。
- `src/quiz.js`：填空题支持 `>` `<` `=`（含全角）与纯标点答案（如填「：」「；」）的本地判分；英语填空忽略大小写。
- 文档：README、`docs/PROJECT-GUIDE.md` 同步。

### 验证
- 56 册 + 专项共 17,734 题，结构异常 0（低年级简答参考答案较短属正常）；全库重复题已在合并阶段去除。
- 真实库副本 `openDb()` 约 1 秒：导入 17,239 课本题 + 495 专项题，旧知识点树题 active 残留 0；二次启动 0 新增（哈希跳过）。
- 临时服务实测 6 个年级 × 4~5 科、224 次随机出题全部来自新题库（旧题 0 次），选择/判断/填空/简答答对均判对并正常发时长，故意答错正常判错并返回解析；定向验证比较符号与纯标点填空判分。
- 本机需更新并重启到 v1.7.0 后生效（双击 `1-安装.cmd` 或家长端一键更新重启）；重启后 v1.5.4 的上课日 90 分钟上限迁移也会生效。

---

## v1.6.0 — 2026-12-28

**主题：科学 / 道法 4、5 年级上册按 2026 秋新版教材同步出题（每课 12 题，共 924 题）。**

### 现象
- 孩子反馈科学、道法题目太少太单一（原有题库按知识点树生成，四上/五上上册合计科学约 180 题、道法约 110 题，且多为重复套路的判断题/选择题）。

### 改动
- 新增 `scripts/textbook-outlines/{kexue-4a,kexue-5a,daofa-4a,daofa-5a}.json`：四册新版教材目录与每课考点（科学教科版四上 24 课、五上 28 课；道法统编版四上 12 课、五上 13 课）。
- 新增 `scripts/gen-textbook-bank.js`：调用 DeepSeek 按考点每课生成 12 题（5 选择 + 4 判断 + 2 填空 + 1 简答，每题带解析），校验题型/选项/答案/重复，失败重试；结果写 `src/textbook-<册>.json`。
- 新增 `src/textbook-bank.js`：启动时幂等导入以上四册（`explanation` 以 `【课本】年级上册 · 单元 · 课名` 开头）；首次四册齐全后一次性停用 4/5 年级上册（`term` 为 `A` 或 `NULL`）的旧科学/道法题（`active=0`），下册（`term='B'`）旧题保留；写 meta `textbook_bank_v1`，同科同题干更新不重复插入。
- `src/db.js`：`openDb()` 在 `fixPoemChoiceOptions()` 之后调用 `seedTextbookBank(db)`。不动 `CONTENT_VERSION`，孩子已有答题记录不受影响。新题分值按 `scoring.js` 默认 2 分钟。
- 文档：README、`docs/PROJECT-GUIDE.md` 同步。

### 验证
- 四册题量：科学四上 288、五上 336、道法四上 144、五上 156，共 924 题，每课题型分布齐全；全库仅 1 组同课同考点 choices/fill 变式，结构异常 0。
- 真实库副本跑 `openDb()`：插入 924、旧四/五年级上册科学道法题全部停用（active=0 残留 0）、下册旧题保留、二次启动 0 新增；临时服务实测 `/api/quiz/next` 四、五年级科学与道法均出到课本题（旧题 0 次），选择/判断/填空/简答答对均判对并正常发时长，答错正常判错并返回解析。
- 本机需更新并重启到 v1.6.0 后生效（双击 `1-安装.cmd` 或家长端一键更新重启）。

---

## v1.5.4 — 2026-12-28

**主题：上课日可赚取上限默认 60 → 90 分钟。**

- 改动：`src/db.js` `seedDefaults` 新库 weekday `earn_cap` 写 90；新增迁移 meta `policy_weekday90`，只把仍为旧默认 60 的改成 90（家长手动改过的不动）。单科上限仍为 `earn_cap ÷ 4`，上课日每科 22 分钟。
- 文档：README 时长表、`public/parent.html` 题数估算文案同步。
- 验证：临时库 `openDb()` 后 weekday earn_cap=90；手动改成 100 后重跑不被覆盖。
- 效果：本机需更新并重启到 v1.5.4 后生效（或家长端在「时长规则」里手动把上课日上限改 90）。

---

## v1.5.3 — 2026-12-28

**主题：GitHub 上报（游戏 → 上报）失败修复。**

### 现象
- 家长端点「上报」弹出：`自动上报没成功：GitHub 上报失败：To get started with GitHub CLI, please run: gh auth login`。

### 原因
- StudyGate 服务以 **SYSTEM** 账户运行（防孩子结束进程），而 `gh` 的登录凭据在用户「小许」的 Windows 凭据里，SYSTEM 下的 `gh` 读不到 → 报未登录；库里又没配 `github_token`，于是失败。
- 网络本身没问题：服务端直连 `api.github.com` 正常。

### 改动
- `src/github.js`：配了 `github_token` 时优先走 REST API（401 提示 Token 无效/过期，403/404 提示权限不足）；没配才试 `gh`；失败时生成 `prefillUrl`（`https://github.com/luyou1256/studygate/issues/new?title=…&body=…`），错误文案改成能看懂的指引。
- `src/server.js`：新增 `GET/PUT /api/parent/github`（读配置/保存 Token，保存前用 `/user` 校验并返回登录名，支持传空清除）；`POST /api/parent/games/report` 502 响应带 `prefill_url`。
- `public/parent.html`：设置页加「GitHub 上报（可选）」卡（Token 输入、保存、生成步骤说明）；加 `#reportFailModal` 失败弹窗。
- `public/parent-games.js`：上报失败弹出窗口，显示原因，提供【打开 GitHub 新建页（内容已填好）】【复制内容】按钮；同时自动复制到剪贴板。

### 验证
- 临时库 + `GH_CONFIG_DIR` 指向空目录模拟 SYSTEM 未登录 gh：无 Token 上报返回 502 + 指引文案 + `prefill_url`（标题带程序名）；假 Token 格式校验 400；假 Token 被 GitHub 401 拒绝不保存；真 gh Token 保存后返回 `login=luyou1256`、提示打码 `gho_M5p…QoLp`；库里坏 Token 上报返回 401 明确提示；清空 Token 后 `configured=false`。
- 用真 Token 调 `createIssue` 验证 REST 建 issue 成功（issue #2，已删除）；测试误建的 issue #1 也已删除。

---

## v1.5.2 — 2026-12-28

**主题：修正语文接句选择题的“改字干扰项”（选对了却判错）。**

### 现象（用户截图）
- 题：「我劝天公重抖擞」的下一句是哪一句？选项 B「不拘一格降人材」、D「不拘一格降人才」；孩子选了 B 被判错，正确答案显示 D。
- 原因不是判分错：选择题按选项下标精确判分，答案下标指向 D。问题在题库出题方式——一批接句题用“给正确诗句改一个字”（人才→人材、挂前川→挂前山、疑是银河落九天→落九川）造干扰项，题面却只问“下一句是哪一句”，没提示要辨认错别字，孩子按背诵印象选到改字句就被判错。

### 排查（`data/gate.db` 全量扫描）
- 语文 `choice` 接句/最后一句类且选项与答案只差一个字的题：**91 道**；其中 2 道是《江南》“鱼戏莲叶东/西/南/北/间”这种原诗本来就有的一字排比句（不是改字），需要修的是 **89 道**。
- 其它语文/数学/英语/科学的近似选项（如拼音声调、近义词、公式 ×/+、英语方位词）共 68 道，属于正常辨析题，不动。
- 孩子做错过的不同题目只有 1 道，正是截图这道 #5128。选项重复、答案下标越界：没有。

### 改动
- 新增 `src/choice-fix.js`：`fixPoemChoiceOptions(db)` 扫描语文 `choice` 接句类题，保留正确答案和正常干扰项，只把“与答案只差一个字且不在原诗里的”干扰项换掉——优先同诗剩余句子，其次同年级同字数其它诗句；选句避开与答案/其它选项相近，且尽量分散不重复使用。选项顺序和答案下标都不变；`openDb()` 在 `seedPoems()` 之后调用，幂等（修过再跑无改动）。
- `src/db.js`：每次启动用 `seedPoems()` 同步 `poem` 表（原来只在 `content_version` 变化时导），并调用 `fixPoemChoiceOptions()`。
- `src/content-extra2.js`：补全《江南》为 7 句；补录 5 首原诗表缺失的诗（咏柳、闻官军收河南河北、西江月·夜行黄沙道中、七律·长征、十五夜望月），共 83 首。
- 不动 `CONTENT_VERSION`，孩子已有答题记录不受影响。
- `docs/PROJECT-GUIDE.md` 文件树/说明同步。

### 验证
- 临时库副本跑 `openDb()`：改正 89 道、答案下标 0 变化、选项无重复；修后仅剩《江南》2 道排比题保留。
- 抽样：`#5128` 变为「万马齐喑究可哀 / 九州生气恃风雷 / 家祭无忘告乃翁 / 不拘一格降人才」；`#4034`、`#4150`、`#5596`、`#5577` 等替换合理；二次运行 0 改动。

---

## v1.5.1 — 2026-12-28

**主题：按题型给分（阅读/应用题 5 分）+ 中断提醒可关闭/清空 + 修复更新重启误报中断。**

### 现象（用户原话整理）
- 家长端首页一直显示「保护程序被停止过：2026/12/28 03:12:10，服务中断 55 分钟」，希望能关掉。
- 新增的语文阅读材料题、数学应用题还是只给 2 分太少，想按难度适当多给，改成 5 分；上限冲突多几分没关系。
- 问目前有没有带图的题。

### 原因
- 中断记录来自 `tamper` 表，首页红条没有任何关闭/清空入口；这条记录实际是 v1.4.0 → v1.4.2 自动更新重启时，旧版退出前没清 `last_heartbeat`，被新版本误判成"服务中断 55 分钟"。安装/修复脚本 `schtasks /End` 强停也会留下同样误报。
- `question.value` 列一直存在（阅读题早已标 3 分），但 `quiz.js` 发时长写死 `QUESTION_VALUE = 2`，孩子端标题按字段显示、实际只发 2 分钟；且发放被 `status.remaining` 截断，高难度题做到最后只给剩余 1~2 分钟。
- 题库表没有图片字段、孩子端也不渲染图片，现有 8589 题全部是纯文字（带图/表的题在导入时已被剔除）。

### 改动
- 新增 `src/scoring.js`：分值规则集中一处——语文 `reading`、数学 `short`（解答/应用题）5 分；数学 `formula_text` / `calc`、英语 `match` / `dialogue_input` 3 分；其余 2 分。`peekValue()` 看原文只拿一半（5→2、3→1、2→1）。
- `src/db.js`：`openDb()` 在 seed 之后调用 `applyQuestionValues()`，老库升级/重导后自动重算 `question.value`（只更新不一致的行，不动 `CONTENT_VERSION` 和孩子答题记录）。
- `src/policy.js`：`grantMinutes()` 增加 `{ allowOvershoot: true }`——还有额度时按整题分值发，允许超出单科/每日上限几分（最多一题分值）。
- `src/quiz.js`：答对按 `question.value` 发放、看原文给一半；`remaining <= 0` 才停止出题（差 1 分也能做最后一道）；`subjectStatus()` 按当前年级平均分值估算剩余题数（`allSubjectStatus` 传年级）。
- `src/server.js`：`/api/parent/overview` 的 `recentTamper` 只返回 `id > meta.tamper_ack_id` 的新记录，另返回 `tamperTotal`；新增 `POST /api/parent/tamper/ack`（关闭红条）与 `POST /api/parent/tamper/clear`（清空记录）；题库导入/分值按规则。
- `public/parent.html`：红条右侧加「关闭」按钮；周报「保护程序中断记录」加「清空记录」按钮；顺手修正"单科上限三分之一"文案为四分之一。
- `public/parent-bank.js`：题库列表显示每题分值。
- `public/index.html`：文案改为按难度 2～5 分钟；看原文按钮提示本题一半分值。
- `src/index.js`：启动时先看 `data/restart.flag`（10 分钟内有效），有则清心跳、不记中断。
- `scripts/install.ps1` / `harden.ps1` / `reset-password.ps1`：主动停服务前写入 `data/restart.flag`。
- 文档：README、PROJECT-GUIDE 同步分值、上限溢出、重启标记与关闭提醒说明。

### 验证
- 临时库（复制正式库）+ 临时端口测过：非 2 分题型数量（阅读 106→5、数学应用题 306→5、公式应用 345→3、脱式计算 53→3、英语连线 32→3、情景问答 5→3）；阅读题答对发 5 分钟；剩 2 分额度做 5 分题仍出题并实发 5（13→18），到上限后不出题；看原文答对 5 分题得 2 分钟；数学应用题 5 分、公式应用 3 分。
- 中断提醒：关闭后 overview 不再返回该条但 `tamperTotal` 保留；插入新记录重新显示；清空后记录为 0。
- 全新库 `--seed-only` 后分值规则正确；带 `restart.flag` 启动不会新增中断记录且标记被消费。
- `node --check` 相关 JS、`node scripts/check-pages.js`、PowerShell 脚本解析均通过。

### 升级注意
- 不删 `data/`，不动孩子答题记录；首次启动 v1.5.1 自动重算分值。
- 已有的那条误报记录：升级后在首页点「关闭」即可（或周报里点「清空记录」）。

---

## v1.5.0 — 2026-12-28

**主题：家长端题库新增「审题」功能（普通题目浏览/编辑 + 随机审题 + AI 重算答案）。**

### 需求（用户原话整理）
- "后台题库页面需要增加审题功能，我有时间可以查看每一道题，检查合理性，还有答案正不正确，现在的方案我只能在孩子端那里一题一题去刷。"
- "两个模式：普通模式按默认顺序查看全部题目和答案，只提供编辑功能；审题模式随机出题，提供已审、存疑、编辑按钮。已审的后续不再出现，存疑的跑一次 AI 重新算答案。"
- 确认：编辑保存后直接标记为「已审」；存疑题继续留在随机池；AI 答案需手动点采纳；审题默认当前孩子年级，可切换。

### 改动
- `src/db.js`：新增 `question_review` 表（question_id、status=approved/flagged、AI 建议答案/解析/把握/时间、审题时间）。无记录 = 未审；不动题目表和孩子答题记录，不改 CONTENT_VERSION。
- `src/ai.js`：新增 `solveQuestion()`（独立重算答案，选择题映射选项字母/原文，附解析、把握度、备注）、`mapChoice()`、`normAns()`、题型中文名表。
- `src/server.js`：新增家长端接口
  - `GET /api/parent/questions/list`：筛选（年级/科目/题型/关键词/状态）+ 分页 + 状态计数 + 题型分布
  - `GET /api/parent/questions/review-stats`：状态计数与题型分布
  - `GET /api/parent/questions/random`：随机抽未审/存疑题（跳过已审）
  - `POST /api/parent/questions/:id/review`：标记已审 / 存疑 / 撤回未审
  - `POST /api/parent/questions/:id/ai-answer`：AI 重算并保存建议（不覆盖原题答案）
  - `POST /api/parent/questions/:id/ai-adopt`：采纳 AI 答案写回题目，清掉判分缓存，状态回到未审
  - `PUT /api/parent/questions/:id`：编辑题干/选项/答案/解析/提示，保存后自动标已审；选择题答案支持字母或选项原文
  - `POST /api/parent/questions/review-reset`：按筛选范围清空审题记录
- `public/parent.html`：题库页改为双模式布局（题目浏览 / 审题模式）+ 筛选栏 + 进度统计 + 编辑弹窗；引入 `parent-bank.js`。
- `public/parent-bank.js`：列表分页、展开详情、编辑保存、随机审题卡片、已审/存疑/编辑按钮、AI 结果对比面板、采纳 AI 答案、抽完提示与重置。
- 文档：README 功能清单与审题说明、PROJECT-GUIDE（文件树与表说明）。

### 验证
- 临时库 + 模拟 AI 接口测过：列表筛选/分页/计数（8589 题）、随机、已审后跳过、存疑调用 AI（一致/不一致标记）、采纳写回并回未审、编辑保存即已审、撤回未审、按范围重置、无 Key 时降级提示 `no_key`、无效选项答案被拒。
- 孩子端 `/api/state`、`/api/quiz/next` 正常；`node scripts/check-pages.js` 与 `node --check public/parent-bank.js` 通过。

---

## v1.4.3 — 2026-12-28

**主题：周五/周末/假日默认基础免费改为 120 分钟；修复家长端其他标签页底部串出游戏区卡片的问题。**

### 现象
- 用户要求：周五、周末和假日的基础免费改为默认 120 分钟，其他不变。
- 家长端周报、题库、抄作文、设置页面看起来都一样，除总览外每页底部都出现了「添加网站」「监控列表」。

### 原因
- `src/db.js` 里 policy 表默认值 friday / weekend / holiday 的 base_minutes 都是 60。
- `public/parent.html` 游戏区 aiBox 后多了一个 `</div>`，提前闭合了外层结构，导致后面的「添加网站」「监控列表」两张卡片掉出了 `#tab-games`，在所有标签页都显示。

### 改动
- `src/db.js`：新库默认 friday/weekend/holiday 基础免费 120 分钟（可赚取上限、结转上限不变）；老库首次启动时一次性把仍为旧默认 60 的那三档改为 120（家长手动改过的不动，meta 记 `policy_base120`）。
- `public/parent.html`：删掉多余 `</div>`，游戏区恢复完整闭合。
- `README.md`：默认时长表补上周五并列全，修正「按周末白给 120 分钟」。

### 验证
- 正式库升级后 policy：weekday 30 / friday 120 / weekend 120 / holiday 120（上限不变）；新库同样。
- 标签嵌套检查通过（无未闭合/错位）；`node scripts/check-pages.js` 通过。

---

## v1.4.2 — 2026-12-28

**主题：根目录只留 3 个脚本（安装 / 修复 / 卸载）+ 桌面「答题攒分」快捷方式。**

### 需求（用户原话整理）
- “除了安装，加固和卸载，其他脚本没有用了吧，感觉可以删了”。
- “安装的时候，同步在桌面生成一个快捷方式，名字就叫答题攒分，双击即可开始答题”。
- “还有加固那个，名字改成修复，这样直观一点”。

### 改动
- 删除根目录 9 个脚本：`2-演练模式.cmd`、`4-公共快捷方式.cmd`、`6-诊断.cmd`、`7-解锁目录.cmd`、`8-查进程.cmd`、`9-查窗口.cmd`、`10-更新记录.cmd`、`start-trial.cmd`、`重置密码.cmd`。对应能力仍保留在 `scripts\` 下（`doctor.ps1`、`reset-password.ps1`、`list-procs.ps1`、`list-windows.ps1`、`public-shortcuts.ps1`），需要时手动跑；家长端扫描/识别已覆盖原先查进程的需求。
- `5-加固.cmd` 改名为 `2-修复.cmd`（`harden.ps1` 不变，仍是修复用）。
- `scripts/install.ps1`、`scripts/harden.ps1`：在公共桌面创建 `答题攒分.url`（指向 `http://127.0.0.1:8787/`），所有账户可见；`scripts/uninstall.ps1` 卸载时删除该快捷方式。
- `src/updater.js`：更新落盘后自动删除上面那批旧 cmd（老机器一键更新也会变干净），返回 `removed` 列表。
- 家长端游戏页提示文字不再引用 `8-查进程.cmd`；README / 安装与验证指南 / PROJECT-GUIDE 同步。

### 验证
- `node --check src/updater.js` 通过；PowerShell 解析 install.ps1 / harden.ps1 / uninstall.ps1 0 错误；`node scripts/check-pages.js` 通过。

---

## v1.4.1 — 2026-12-28

**主题：安装一步到位（安装即加固）+ 更新重启兼容加固后的任务名。**

### 现象
- 用户原话：“为什么要安装，还要加固，就不能运行安装就直接跑完全流程吗”。装完还要再点一次 `5-加固.cmd`，忘了点就没有看门狗。

### 原因
- `install.ps1` 只建基础任务 `StudyGate`；任务改名、看门狗、桌面助手重建、目录权限恢复都写在 `harden.ps1` 里，要另点一次。
- `src/updater.js` 的 `hasTask()` / `scheduleRestart()` 写死任务名 `StudyGate`，加固成 `WinUpdateHelper` 后一键更新会报“没能自动重启”。

### 改动
- `scripts/install.ps1`：合并原加固步骤，直接创建 `WinUpdateHelper` 主任务 + `WinUpdateHelperCheck` 看门狗（每 5 分钟）+ `WinUpdateHelperUI` 桌面助手 + 防火墙 8787 + 目录权限恢复，并清理旧的 `StudyGate` 任务。
- `scripts/harden.ps1` / `5-加固.cmd`：保留为“修复模式”（看门狗任务丢失、老版本手动升级后用），文案标明安装已包含。
- `src/updater.js`：新增 `findTask()` 自动探测 `WinUpdateHelper` / `StudyGate`，更新后重启用实际存在的那个名字。
- 文档：README、安装与验证指南（3.5 改为“安装已包含加固”，3.6 手动升级去掉再点加固）、PROJECT-GUIDE 同步。

### 验证
- PowerShell 语法解析 `install.ps1` / `harden.ps1` / `unlock.ps1` 均 0 错误；沙箱里 schtasks 被禁，实际安装需在本机双击 `1-安装.cmd` 后看输出“安装完成（安装 + 加固一步到位）”，且 `schtasks /Query /TN WinUpdateHelper`、`/TN WinUpdateHelperCheck` 都存在。

---

## v1.4.0 — 2026-12-28

**主题：家长端更好用（登录/局域网/更新）+ 4、5 年级数学语文题库 + 语文主观题 AI 判分 + 游戏扫描列表与 AI 识别 + GitHub 在线更新。**

### 需求（用户原话整理）

- 家长端登录没法被浏览器保存密码、输入密码不能回车进入；局域网访问时本机 IP 时间一长会变。
- 题库偏少、题型单一：把《木兰北大 小学阶段所有数学》L4/L5 教材与配套习题书整理进对应年级；语文先用现有资料，把 4、5 年级考点密卷 OCR 整理成字词、默写、课文理解基础题（阅读理解等找到资料再加）；接入 API 后主观题让 AI 判分，判宽一点（答到要点就算对）。
- 《我的世界》等游戏没被识别；后台扫描结果只塞在一个下拉框里，不方便看；需要 AI 识别可疑进程、列出来点【加入监控】；上报直接做成 GitHub issue 进新版默认监控。
- 项目完善后再上 GitHub，按「常识补给站-出片台」的更新模式：GitHub 存清单+文件，老电脑按需更新，孩子端发现新版强制弹窗。

### 改动

- **登录**：`src/server.js` 家长 token 从内存 Map 改成 HMAC 签名（`base64url(payload).sig`，secret 存 meta `parent_token_secret`，30 天有效），服务重启/更新重启后不用重新登录；`public/parent.html` 登录区改成真正的 `<form>`，密码框带 `autocomplete`，浏览器可保存密码、回车登录，token 存 localStorage。
- **局域网访问**：新增 `GET /api/parent/lan`，设置页「局域网访问」卡片列出本机所有网卡地址 + `<主机名>.local` 地址；`src/mdns.js` 就是局域网 mDNS 应答器（UDP 5353），手机/其他电脑用 `主机名.local:8787/parent` 可不依赖 IP；IP 变化改路由器 DHCP 静态绑定，说明写在卡片和 README。
- **数学题库**：`scripts/extract-mulan-math.py` 从 L4/L5 教材（典型例题）和配套习题书（巩固与练习）的扫描 PDF 抽题、清洗答案与解析、纯算式复算校验；`scripts/clean-mulan-math.js` 清洗残片/串题/尾部讲次 → `src/math-mulan.json`（437 题，4 年级 252、5 年级 185；calc/fill/short）；`scripts/import-mulan-math.js` 追加进 `question` 表（grade 4/5、数学、term 通用，hint 记「第N讲 讲次名」，explanation 存解析），按 年级+题干 去重、不动 `content_version`，已有答题记录不受影响。
- **语文题库**：4、5 年级上册考点密卷是扫描图片，用 RapidOCR 识别后对照答案页整理成 `src/chinese-mujuan-4.json`、`src/chinese-mujuan-5.json`（共 484 题：多音字、易读错字音、看拼音写词语、近义词、反义词、古诗/课文/日积月累默写、课文理解；选择题导入时打乱选项）；`scripts/import-chinese.js` 追加入库（语文 4/5 年级，term=上册，hint 记「第N单元 · 考点」）。
- **AI 判分**：`src/ai.js` 走 DeepSeek 兼容接口（默认 `https://api.deepseek.com` / `deepseek-chat`，Key 存 meta 表，不进代码和仓库）；`GET/PUT /api/parent/ai` 配置，设置页新增「AI 判分」卡片。`src/quiz.js` `submitAnswer` 改异步：`type=short` 本地比对不上时先查 `ai_judge` 缓存，再调 AI 宽松判分（system 提示明说意思对/要点对/同义替换/语序不同都算对），结果缓存；没配 Key 或失败返回 `gradedBy:fallback`，不阻塞。
- **孩子端**：`public/index.html` 主观题改多行输入（Ctrl+Enter 提交）；答对时显示「AI 判分：意思对」；AI 判错显示原因；降级时提示「AI 判分暂时不可用，按参考答案对照，意思对了请家长口头算对」。
- **游戏识别**：`GET /api/parent/games/scan` 返回完整列表（进程名、窗口标题、路径、命令行、是否有窗口、是否已被现有规则覆盖）；另修 PowerShell 输出编码（`[Console]::OutputEncoding = UTF8`），中文标题不再乱码。`POST /api/parent/games/ai-identify` 把有窗口/有命令行的进程交给 AI 判断 game/launcher/emulator/anticheat，返回建议规则+置信度+理由，前端表格展示，每行【加入监控】【上报】；`POST /api/parent/games/report` 先记 `data/game-reports.jsonl`，再通过 `src/github.js`（优先本机 gh CLI，其次 meta `github_token` 走 REST）在当前仓库建 issue。`public/parent-games.js` 放扫描/AI/上报逻辑，监控列表每行加【上报】。
- **在线更新**：`src/updater.js` 从 `luyou1256/studygate` 拉清单校验后覆盖（白名单路径、sha256 全校验、备份到 `data/_update_backup/`、多线路 raw→gh-proxy.org→gh-proxy.com→jsDelivr→fastly）；`POST /api/parent/update/check|apply`、`GET /api/update/status`、`POST /api/update/check`；家长端设置页「版本与更新」卡片（检查更新 / 立即更新 / 重启等待）；更新含 `src/` 或 `package.json` 时用分离 PowerShell 调 `schtasks /End` + `/Run` 重启计划任务。孩子端每 15 秒轮询 `/api/update/status`，有新版弹全屏遮罩「需要更新后才能继续」，更新完成自动恢复并重新取题；请求失败不锁。
- 文档：README、安装与验证指南、docs/PROJECT-GUIDE.md 同步。

### 验证

- 临时端口 8799 + 临时数据目录：登录、`/api/parent/lan`、题库统计（4 年级数学 605、5 年级数学 573；语文 4 年级 690、5 年级 682）、扫描接口中文标题正常、未配 Key 时 `short` 提交返回 `gradedBy: fallback` 并带 `expected`。
- `node scripts/check-pages.js` 两个页面脚本语法 OK；`src/updater.js` 用本地模拟仓库（`STUDYGATE_UPDATE_BASE` + 副本目录 + `STUDYGATE_NO_RESTART=1`）跑通检查→下载校验→写入→备份→版本变更，`current` 由 1.4.0 变 1.4.1；真实 GitHub 线路与重启在下发版后验证。

### 升级注意

- **v1.3.0 及更早的电脑没有更新模块，需要手动升一次到 v1.4.0**（停任务 → 解压全量包保留 data → 重新安装/加固）。从 v1.4.0 开始后续版本都能在家长端「设置 → 版本与更新」一键更新。
- 语文主观题 AI 判分需要在家长端设置里填 DeepSeek API Key；不填不影响做题，只是主观题显示参考答案对照。
- `content_version` 未变，题库是追加导入，原有答题/错题/掌握记录保留。

---

## v1.3.0 — 2026-12-21

**主题：把「今日作文」改成「抄作文」——范文库展示 + 孩子抄在作业本上 + 家长真人检查后奖励 40 分钟。**

### 需求

- 原来的作文入口（按日期轮换题目、两步引导写作、提交正文）整体下线，换成「抄作文」。
- 范文来源：`C:\baidunetdiskdownload\【5】5年级上册语文\【单元作文】5年级上册语文 范文展示+名师点评+素材积累` 里的 7 个 docx（第 1、2、3、4、5、6、8 单元，缺第 7 单元），共 74 篇佳作。
- 列表按单元分组，标题后显示状态：未抄 / 待检查 / 已抄（退回可重抄）；待检查、已抄的不能重复点。
- 详情页左边是标题和正文，右边是与段落对应的旁批框（原文档的点评尽量贴到对应段落），文末附名师点评 / 总评。
- 孩子抄在作业本上，点「我抄完了」纯提交；家长在「抄作文」页对照范文检查，通过奖励 40 分钟（记在**审核通过当天**，不占答题额度），退回可填原因。
- 不限提交篇数、不限每天通过篇数；待检查算已抄（锁住该篇）；退回后恢复可重抄。

### 改动

- `src/db.js`：新增 `essay`（范文库）、`essay_copy`（抄写记录：pending / approved / rejected，reward_date 记审核通过当天）；启动时从 `src/essays.json` upsert 范文（不动旧的 `writing` / `writing_topic` 记录）。
- `src/server.js`：移除旧 `/api/writing/*`、`/api/parent/writing/*`；新增 `GET /api/essays`、`GET /api/essays/:id`、`POST /api/essays/:id/submit`、`GET /api/parent/essay-copies?status=`、`POST /api/parent/essay-copies/:id`（approve 时给当天 `daily.earned_minutes` +40，并发一条 notice）。`/api/parent/home` 的待批数改为统计待检查抄写。
- `scripts/import-essays.js`：新增范文提取脚本（解析 docx 文本框与普通段落，去重、去水印、拆粘连标题、去圈码、对齐旁批），生成 `src/essays.json`。
- `src/essays.json`：74 篇范文（每篇含标题、段落、按段对齐的旁批、名师点评，固定 40 分钟）。
- `public/index.html`：作文卡片改为「抄作文 · 范文库 74 篇」，新增范文列表页与展示页（右侧旁批框、底部「我抄完了」），移除旧引导写作弹窗。
- `public/parent.html`：作文页改为「抄作文」待检查列表（可展开对照原文、通过 +40 分钟 / 退回）+ 已审核记录表。
- `package.json`：版本 1.3.0（2026-12-21）。
- `README.md` / `安装与验证指南.md` / `docs/PROJECT-GUIDE.md`：同步抄作文说明、文件树、验收步骤（验证清单第 13、14 条）。

### 验证

- `node --check src/index.js src/server.js src/db.js`、`node scripts/check-pages.js` 通过。
- 临时端口 8799 + 临时数据目录自测：
  - `GET /api/essays` 返回 7 个单元共 74 篇，初始全为 `todo`；
  - 同一篇重复提交返回「已经交给家长了」；不同篇可连续提交；
  - 家长通过后 `/api/state` 的 `earnedMinutes` +40、抄写状态变 `done`；重复通过返回「已经处理过了」；
  - 退回后可重新提交同一篇；`/api/parent/home` 的 `writing.pending` 正确统计待检查数。

### 升级注意

- 改完必须重启服务才生效。
- 范文重新提取：`node scripts/import-essays.js`（默认读上面的百度网盘目录，也可传目录参数）。
- 旧 `writing` 表的提交记录保留不动，只是新版不再展示。
- 部署包：`StudyGate-v1.3.0-deploy.zip`（解压得到 `StudyGate\` 文件夹，**不含 `data\`**，新电脑首次启动自动建库并导入 74 篇范文；`runtime\node.exe` 已带上，目标电脑不用另装 Node）。

---

## v1.2.0 — 2026-11-23

**主题：把另一台电脑的修复合并进来，同时恢复被覆盖掉的 v1.0~v1.1.2 修复。**

### 现象

在这台电脑上用 `1-安装.cmd` 装好后，又拿另一台电脑（原始开发机）改过的文件**整包覆盖**了
`src/`、`scripts/`、`public/`。覆盖后出现：

1. 开机没开任何软件又弹「时间到了」，而且不止一个框 —— v1.0 修过的通知重放回来了；
2. 家长端退回旧的 8 个标签页，总览仪表盘没了，「大人豁免」也回来了；
3. 「关不掉时自动注销」默认变回 0，注销逻辑退回一天一次 + GBK 乱码解析；
4. 版本的来源 `package.json` 退回 0.1.0，`/api/version` 又变成 404。

另一台电脑带来的两个修复本身是好的，必须保留：

- 重启后闪一个 PowerShell 黑框，几秒才消失；
- 「今日免管」偶尔不生效。

### 原因

两台电脑各自在**同一份代码的两个分叉**上改：这台电脑的 v1.0～v1.1.2 只存在于本机，
另一台电脑的副本停在 11-08 之前。整包覆盖 = 用旧文件盖新文件，不会合并。

- `package.json`（0.1.0）、`src/index.js`、`src/server.js`、`src/db.js`、`src/enforcer.js`、
  `scripts/ui-agent.ps1`、`public/parent.html` 全部回退到覆盖前的状态；
- `docs/` 和 `data/` 没被覆盖，所以更新记录和数据库还在（数据库里 `event_log` 表、
  `logout_after_seconds=60` 也是旧的，没有跟着回退）。

另一台电脑的两个修复，原因分别是：

1. **黑框**：计划任务直接调 `powershell.exe`，即使带 `-WindowStyle Hidden`，
   进程启动瞬间也会先创建控制台窗口。改用 `wscript.exe` 启动 `.vbs`，由它 `Run(..., 0, False)`，
   窗口自始至终不存在（`ui-agent.vbs` / `watchdog.vbs`）。
2. **今日免管失效**：`quickDay()` 用 `new Date().toISOString().slice(0,10)` 取日期，
   那是 **UTC**：北京时间 0:00～8:00 会算成昨天，于是"今天免管"写到了昨天的日历覆盖上。
   改成 `todayLocal()` 用本地年月日拼。

### 改动

**保留（另一台电脑的修复）**

| 文件 | 内容 |
|---|---|
| `scripts/ui-agent.vbs`（新增） | 用 WScript 隐藏启动 `ui-agent.ps1` |
| `scripts/watchdog.vbs`（新增） | 同上，隐藏启动看门狗 |
| `scripts/install.ps1`、`scripts/harden.ps1` | 计划任务 `/TR` 改为 `wscript.exe //B "...vbs"` |
| `public/parent.html` | `todayLocal()`；`quickDay()` 用它取日期 |

**恢复（本机 v1.0～v1.1.2 的修复）**

| 文件 | 恢复内容 |
|---|---|
| `src/db.js` | 补建 `event_log` 表；`openDb()` 裁剪 `notice` 200 条 / `event_log` 5000 条 |
| `src/index.js` | 版本记录 `recordVersion()`；`pruneOldRows()` + 每 6 小时执行；日志轮转先删 `.old`；提示 10 分钟冷却；助手 3 分钟内有心跳不再用 `msg` 弹第二个框；冷启动不再连弹两条；启动 60 秒内不弹"已开始计时"；`applyBlock(hits, rules)` 路径反查 + 规则回查；注销默认 60 秒、5 分钟冷却；启动清理残留断网规则；删除账户豁免 |
| `src/server.js` | `/api/notices` 支持 `head=1`、返回 `maxId`/`more`、每页 50；`/api/version`；`/api/state` 与 overview 带版本；新增 `/api/parent/home`；overview/export/import/config 移除 `exempt_*`；`logout_after_seconds` 默认 60 |
| `src/enforcer.js` | `findExeByName()` / `resolveExePath()`（按文件名反查安装路径）；`setFirewallBlock()` 回查规则；`clearStaleFirewallRules()`；`logoffConsole()` 改用 explorer.exe 的 `SessionId` |
| `scripts/ui-agent.ps1` | `Get-NoticeHead()` 启动对齐到最新 id；`if ($id -le $since) { continue }` 旧消息不弹；互斥量 `Global\` → `Local\`；`IsIconic` 最小化不计时 |
| `scripts/install.ps1`、`scripts/uninstall.ps1` | 启停前结束在跑的 `ui-agent.ps1` / `watchdog.ps1` |
| `public/parent.html` | 总览仪表盘（今日大卡 + 监控状态 + 6 张模块卡）；「本机身份」移到设置并改名「孩子信息」；删除「大人豁免」；`.hidden{display:none!important}`；`#identityBadge` 初始隐藏 |
| `package.json` | 版本回到 1.2.0，补 `releaseDate` |

### 验证

- `node --check` 五个 JS 全过；`check-pages.js` 两个页面脚本 OK；四个 `.ps1` 解析器校验通过。
- 隔离数据目录（`STUDYGATE_DATA`）临时端口 8799 实测：
  - `/api/version` → `{"version":"1.2.0","releaseDate":"2026-11-23","label":"v1.2.0 (2026-11-23)"}`；
  - `/api/parent/home` → `week/bank/writing/quizToday` 四项齐全；
  - overview 的 `config` 已无 `exempt_*`，`versionLabel` 正确；带旧 `exempt_admins` 字段保存配置返回 `ok`（被忽略，不报错）。
- 通知重放：先插 3 条历史提示，`Get-NoticeHead` 返回 `3`，从 `head` 之后拉取 **0 条**；
  从 0 拉取才有 3 条 —— 证明对齐逻辑生效。
- 无头 Chrome：900px 两列、420px 单列，标签自动换行；登录页只有密码框，无空胶囊、无设置卡片。

### 教训

1. **两台电脑不要各自整包覆盖**。以后只覆盖 `src/`、`public/`、`scripts/` 也照样会踩；
   正确做法是先在这台电脑上改，再把整包同步过去，或者每次覆盖前先看 `docs/CHANGELOG.md`
   对一下版本号——这次覆盖进来的是 0.1.0，本机是 1.1.2。
2. 覆盖后先跑三件事：`node --check`、`node scripts/check-pages.js`、`curl /api/version`。
   版本号对不上就说明有文件回退了。
3. 新增文件（`*.vbs`、`docs/`）不会被旧包覆盖掉，但**旧包里的同名文件会盖掉新的**。

## v1.1.2 — 2026-11-08

**主题：家长端未登录时页面上多出「修改家长密码」卡片（v1.1.1 改出来的回归）。**

### 现象

打开家长端登录页，标题下面是密码框，**再往下还挂着一张「修改家长密码」卡和「运行状态」卡**。
不用登录就能看到（虽然点保存会 401）。上一版没有。

### 原因

v1.1.1 改「锁定与提醒」的说明文案时，`old_string` 只截到了说明的**第一行**，
于是原来的后半段文字和它的 `</div>` 留在了页面里，变成一个**多余的 `</div>`**：

```html
  <div class="muted">…新说明…</div>
    <b>有些游戏带反作弊，进程关不掉</b>…（旧文案残留）
  </div>          ← 把 <div class="card"> 关了
</div>            ← 多余的，把 <section id="tab-settings"> 也关了
<div class="card"><h2>修改家长密码</h2>   ← 从此掉到 #app 里、section 外
```

`#app` 一关，后面的卡片就跑到 `#app` 外面，`hidden` 管不到它们，所以登录页也显示。

### 改动

- `public/parent.html`
  - 删掉残留的旧文案和多余的 `</div>`，「修改家长密码」回到 `#tab-settings` 内部。
  - `.hidden{display:none}` → `display:none!important`：`.pill` 定义在它后面，
    `display:inline-block` 会把隐藏覆盖掉，导致未登录时标题右边挂着个空胶囊。
  - `#identityBadge` 初始加 `hidden`，登录后由 `load()` 重写 `className` 时自动显示。

### 验证

- 自写的标签平衡检查（剔除 `<script>` 内容后逐标签配对）：**全部平衡**，无多余闭合、无未闭合。
- 无头 Chrome 渲染 `parent.html`（未登录态）：页面上只有标题 + 密码登录卡，
  标题右侧空胶囊已消失。
- 强制显示 `#app` + `#tab-settings` 后渲染：卡片依次为
  孩子信息 / 配置导入导出 / 错题复现 / 锁定与提醒 / 修改家长密码 / 运行状态，说明文字完整。
- `parent.html` 是静态文件，服务每次请求都现读（`Cache-Control: no-store`），
  **这次不用重启服务，浏览器 Ctrl+F5 就生效**。

### 教训（下次改 HTML 记一条）

用 Edit 替换带 `<div>` 的段落时，`old_string` 必须覆盖到**完整闭合标签**，
否则会留下孤立的 `</div>`。改完跑一次标签平衡检查最省事。

---

## v1.1.1 — 2026-11-08

**主题：时间用完后游戏关不掉（反作弊保护）、提示每 20 秒重复一次。**

### 现象

把额度调成 0 后启动游戏：

1. `无畏契约` 一启动就被拦下（正常）。
2. `三角洲行动` 能正常进游戏，反复提示"今天的宽限期已经用过了"，**每 20 秒弹一次**，游戏始终不退。
3. `study-gate.log` 里每 20 秒一组：

```
17:34:18 [提示·助手] 今天的宽限期已经用过了，这次直接关闭。做几道题就能换时间。
17:34:18 [warn] 宽限期今天已用过，直接结束进程
17:34:18 [error] 无法结束 DeltaForceClient-Win64-Shipping.exe(20284)
17:34:26 [warn] DeltaForceClient-Win64-Shipping.exe(20284) 结束失败
```

### 原因（四条，要一起看）

1. **提示没有冷却**：`notice()` 每调用一次就弹一次。而额度用完后
   `if (!grace.active) { ... notice(...) }` 每轮巡检都会重新进入（`grace.active`
   在 `enforceNow` 之后被重置为 false），于是 20 秒一次，永远刷同一句话。
2. **反作弊保护杀不掉**：三角洲挂 ACE，即使服务以 SYSTEM 运行，
   `taskkill /T` 和 `taskkill /T /F` 都返回"拒绝访问"。不是权限不够，是内核驱动在拦。
3. **断网也做不了**：`Win32_Process.ExecutablePath` 对这个进程返回空（实测），
   `applyBlock()` 里 `if (h.path && ...)` 直接跳过，**静默什么都不做**。
4. **注销兜底实际没生效**：
   - `logout_after_seconds` 默认 `0`（关闭），这台机器也是 0 → 完全没兜底；
   - 判断条件是 `logoutDate !== date`，一天只注销一次，孩子注销后重新登录就自由了；
   - `logoffConsole()` 用 `query session` 解析：该命令输出是 **GBK**，
     Node 按 utf8 读全是乱码，而且它经常"有输出但 exit code 1"，
     `execFileSync` 直接抛异常 → 掉进 `shutdown /l` 兜底 →
     **SYSTEM 跑的服务执行 `shutdown /l` 只会注销 SYSTEM 自己**，却返回 true，日志写"已注销"。

### 改动

- `src/index.js`
  - `notice(text, level, cooldownMs = 10 分钟)`：同一句话在冷却期内只弹一次（也不写库），
    `Map` 上限 80 条自动清空。这是"一直重复提示"的直接修复。
  - 「宽限期已用过」那条改成 30 分钟冷却。
  - 新增 `stuckPids`：结束失败的 pid 每 5 分钟才记一条日志，不再每轮刷屏。
  - `applyBlock()`：进程路径为空时**明确记一条**"路径不可见、无法按程序断网，只能靠注销"，
    不再假装断网成功。
  - 注销兜底：
    - `logoutDate !== date`（一天一次）→ `now - lastLogoutAt > 5 分钟`（防死循环，但重新登录仍会被踢）；
    - 注销前先弹一次"游戏无法关闭，N 秒后将退出登录"（10 分钟冷却），避免像系统崩溃；
    - 默认值 `0` → `60`。
- `src/enforcer.js`
  - `logoffConsole()` 重写：改用 `Get-CimInstance Win32_Process -Filter "Name='explorer.exe'"` 取 `SessionId`
    （explorer 只在用户会话，session 0 是服务会话），再 `logoff <sid>`；
    不再依赖 GBK 的 `query session`，不再在失败时误报成功。
  - **新增 `findExeByName()` / `resolveExePath()`**：反作弊把进程路径藏起来时，
    按 exe 文件名去 `path:` 规则推出的候选根目录（如 `C:\WeGameApps`）里反查真实路径。
    实测 `DeltaForceClient-Win64-Shipping.exe` → `C:\WeGameApps\rail_apps\DeltaForce(2001918)\DeltaForce\Binaries\Win64\...`，耗时 23 ms。
  - `setFirewallBlock()` 加规则后回查一次 `netsh ... show rule`，确认真的建上了才返回 true
    （原来无条件返回 true，规则没加上日志也写"已阻断"）。
  - **新增 `clearAllBlocks()`**：启动时清掉上次残留的 `StudyGate-Block::*` 规则。
    原来这些规则是持久的，服务重启后 `blockedPaths` 是空的，旧规则会一直生效。
- `src/index.js`
  - `applyBlock()` 在 `h.path` 为空时调用 `resolveExePath()` 反查；断网成功后日志写真实路径，
    失败写"断网规则没加上（多半权限不足）"，不再静默跳过。
  - `enforceNow(hits, sites, rules)` 增加规则表参数，供路径反查用。
  - 启动时调用 `clearAllBlocks()` 并记日志。
- `public/parent.html`
  - 「设置 → 关不掉时自动注销」说明补上：三角洲/无畏契约这类反作弊游戏进程关不掉，
    只能靠这条；填 0 意味着游戏会一直开着。
- `package.json`、`src/version.js`：1.1.0 → 1.1.1。

### 验证

- `node --check src/index.js src/server.js src/enforcer.js`、`node scripts/check-pages.js` 全过。
- `Get-CimInstance Win32_Process -Filter "Name='explorer.exe'"` 实测返回 `SessionId = 1`，解析正确。
- `findExeByName('DeltaForceClient-Win64-Shipping.exe', ['C:\\WeGameApps'])` 实测 **23 ms** 命中真实路径。
- **隔离实例跑 45 秒**（`STUDYGATE_DATA` 指向临时目录 + 演练模式 + 造出"额度耗尽且宽限期已用"）：
  日志里「今天的宽限期已经用过了」只出现 **1 次**，之后 20 秒一轮的巡检完全静默
  （改之前是每轮一条）。测试用的是独立数据目录，没碰真实库，也没真的拦截。
- 重启后观察点：
  - 额度为 0 再开三角洲 → 提示只出现 1 次；先断网（日志写真实 exe 路径），60 秒后自动注销；
  - `study-gate.log` 不再每 20 秒重复"宽限期已经用过了"。

### 已知限制（不是 bug，是 Windows 的硬边界）

1. 反作弊保护的游戏进程**无法被外部结束**，即使 SYSTEM 也不行（ACE 通过内核回调拦截）。
   所以"时间到 → 游戏立刻消失"只能靠断网掉线或注销实现。
2. 断网规则按 exe 路径加，只影响**新建立的连接**；已经连上的对局会先超时才掉线。
   断网后游戏通常几十秒内掉线，不会瞬间退出。
3. 断网依赖"按文件名找回安装路径"。如果游戏装在 `path:` 规则没覆盖的目录
   （比如自定义盘符/目录），反查会失败，就只能靠注销。此时日志会写
   `... 的路径不可见（反作弊保护），也找不到安装位置`。
4. 想更快可以调小「关不掉时自动注销」（如 30 秒）；填 0 等于关掉最后一道兜底。

---

## v1.1.0 — 2026-11-08

**主题：家长端改成总览仪表盘；移除「大人豁免」。**

### 改动 1：家长端首页改为总览仪表盘

**原因 / 需求**
原来进家长端直接落在「今日」，8 个标签平铺，想看"还剩多少、在监控什么、这周用了多久"要来回切页；设置类入口和查看类入口混在一起。

**改动**

- `public/parent.html`
  - 新增 `#tab-home` 作为首页：
    - 顶部今日大卡：剩余分钟（大字）、已用比例进度条、基础/已赚/结转/已用四项、快捷「今天免管 / 按假日算 / 按上课日算」
    - 7 张模块卡：监控状态、时长规则、日历、游戏与网站、周报、题库、作文
    - 每张卡显示关键数字 + 1~2 个快捷按钮，**点卡片或按钮进入对应详情页**
    - 手机上自动单列（`@media max-width:620px`），标签栏换行，不出现横向滚动
  - 原「今日」页拆解：监控开关并入首页「监控状态」卡；「本机身份」移到「设置 → 孩子信息」；今日数字由首页大卡承担
  - 顶部第一个标签由「今日」改为「总览」
  - 新增 `renderHome()`（用 overview 渲染）、`loadHomeStats()`（补周报/题库/作文数字）、`goScan()`（跳游戏页并自动扫描进程）
  - 删除 `renderToday()`、`#todayBox`、`#pauseCard`（`renderPause` 不再改卡片样式）

- `src/server.js`
  - 新增 `GET /api/parent/home`：一次返回近 7 天用量与日均、题库总数、待巩固错题、作文待批阅数、今日答题统计，避免首页并发打三个接口

### 改动 2：移除「大人豁免」

**原因 / 需求**：用不上，留着反而是个可以绕开限制的口子。

**改动**

- `public/parent.html`：「设置 → 大人豁免」整块删除；`load()` / `saveConfig()` 去掉 `exempt_users` / `exempt_admins`
- `src/server.js`：`/api/parent/overview`、`/api/parent/export` 不再返回这两个字段；`config` PUT 与 `import` 不再接受（旧客户端发来会被忽略，不报错）
- `src/index.js`：删除每轮巡检里的豁免判定（原逻辑：命中豁免名单或管理员账户 → `releaseAll()` 并跳过限制）；`diag` 不再有 `exempt` / `exemptReason`
  - 当前登录账户仍然读取，只用于家长端显示
- `README.md`：「谁会被限制：账户与豁免」改为「谁会被限制」，说明所有账户都监控，临时用电脑改用「暂停监控」
- 数据库：`meta` 里若残留 `exempt_users` / `exempt_admins` 不再被读取（本机本来就没有这两个键）

**副作用（有意为之）**
家长自己用管理员账户登录时**也会被计时和拦截**，需要点首页「暂停监控」。这是移除豁免后的直接结果，不是 bug。

### 验证

- `node --check`（index / server / db / version）与 `scripts/check-pages.js` 通过
- 临时端口 8799：`/api/parent/home` 返回 `week / bank / writing / quizToday`；`overview` 里已无 `exempt*`；`PUT /api/parent/config` 正常返回 `{ok:true}`
- 无头 Chrome 实测 900px 与 375px：桌面两列、手机单列，标签换行，`scrollWidth == innerWidth`（无横向溢出）

### 升级注意

- 改了服务端和页面，**必须重启服务**才生效；家长端页面按 `Ctrl+F5` 强刷一次
- 数据、题库、时长规则都没有变化，不需要迁移

---

## v1.0.0 — 2026-11-08

**主题：修掉"什么都没打开就弹时间到"，并给项目建立版本记录。**
这是第一个有版本号、有更新记录的版本。此前迭代见文末「v0.x」。

### 问题 1（本次主因）：开机后没开任何软件，却弹出"时间到了"和一张倒计时卡

**现象**
安装好重启电脑，进入桌面几秒后，先后弹出两张卡片：一张说时间到了（实际还有时间），另一张开始倒计时；当天额度已用完时，会连弹两个"时间到了"。

**原因**（三个缺陷叠加，缺一个都不会复现）

1. `scripts/ui-agent.ps1` 启动时 `$script:since = 0`，向服务要"第 1 条以来的所有提示"。
2. `src/server.js` 的 `/api/notices` 按 `LIMIT 20` 分页；助手只用 `$script:first` 跳过**第一批**，第二批开始照弹。启动 4～5 秒后就能在 `%LOCALAPPDATA%\StudyGate-agent.log` 看到把前一天的通知 #21、#41 重放一遍。
3. `notice` 表从来没有清理逻辑，历史越攒越多，重放的内容也越来越多。

**改动**

- `scripts/ui-agent.ps1`
  - 新增 `Get-NoticeHead()`：启动时先问服务"当前最新一条是几号"，从它之后开始显示；旧版服务没有 `head` 接口时自动翻页兜底。
  - 轮询里加 `if ($id -le $since) { continue }`，比已读更旧的提示一律不弹。
  - 单实例锁从 `Global\StudyGateUIAgent` 改成 `Local\`：原写法在家长先登录时会占住全局锁，孩子会话的助手反而起不来、一个弹窗都收不到。
- `src/server.js`
  - `/api/notices` 支持 `?head=1`，只返回 `{ maxId }`；正常响应附带 `maxId` / `more`；每页 20 → 50 条。
- `src/db.js`
  - `openDb()` 启动时把 `notice` 裁到最近 200 条。
- `scripts/install.ps1`、`scripts/uninstall.ps1`
  - 启停服务前先结束正在跑的 `ui-agent.ps1`，避免新旧两个助手并存、各弹一次。

**验证**
重启后 `%LOCALAPPDATA%\StudyGate-agent.log` 第一行应为
`助手就绪，只显示 #NN 之后的新提示`（NN 是当时最新一条的编号），其后不再出现 `收到通知 #旧编号`，桌面无弹窗。

### 问题 2：同一件事弹两个框（系统消息 + 助手卡片）

**原因**：助手在线时，`notice()` 仍然会调 `enforcer.notify()` 弹一次系统消息，等于同一句话走了两条通道；另外同一轮巡检里"冷启动没时间"和"超时使用"会各弹一条。

**改动**（`src/index.js`）

- 助手 3 分钟内有心跳时，不再走系统消息通道。
- 同一轮只弹一条："冷启动没时间"与"超时使用"互斥。
- 服务启动 60 秒内检测到游戏只写日志、不弹"已开始计时"（开机自启的抖音/WeGame 托盘会触发）。

### 问题 3：窗口最小化到任务栏仍然在计时

**原因**：`Test-RealWindow` 只用 `IsWindowVisible` 判断，最小化窗口仍算"可见"。原来靠"坐标 ≤ 0"的副作用挡住了大部分情况，语义不明确。

**改动**（`scripts/ui-agent.ps1`）：显式加 `IsIconic()` 判断，最小化一律视为"不在用"，不上报窗口标题。

> 注意：**窗口被别的窗口挡住仍然计时**，这是有意设计（后台播放确实在看）。

### 问题 4：日志表其实一直没建成，日志文件没有上限

**原因**：`index.js` 的 `log()` 一直往 `event_log` 插数据，但 `db.js` 从没建过这张表，每次写入抛异常后被 `catch {}` 静默吞掉——所以数据库里查不到任何运行日志。

**改动**

- `src/db.js`：补建 `event_log` 表；`openDb()` 裁剪 `notice`（200 条）与 `event_log`（5000 条）。
- `src/index.js`：新增 `pruneOldRows()`，每 6 小时执行一次；日志文件轮转前先删旧 `.old`（Windows 上 `rename` 覆盖已存在文件会失败）。
- `README.md`：补充上述行为说明。

### 本版新增：版本号体系

- `src/version.js`：从 `package.json` 读取 `version` / `releaseDate`，导出 `APP_VERSION`、`versionLabel()`。
- `package.json`：`version: 1.0.0`，新增 `releaseDate` 字段。
- `src/index.js`：`recordVersion()` 把版本写进 `meta`（`app_version`、`app_version_at`），版本变化时在日志里记 `版本更新：vX → vY`。
- `src/server.js`：新增 `/api/version`；`/api/state`、`/api/parent/overview` 附带版本字段。
- `public/parent.html`：家长端「今日」状态卡显示「程序版本」。
- 新增 `docs/CHANGELOG.md`（本文件）、`docs/PROJECT-GUIDE.md`、`10-更新记录.cmd`。

### 升级注意

- **必须重启服务才生效**：`node` 进程不会热加载。以管理员双击 `1-安装.cmd`，或直接重启电脑。
- 本次没有改数据库结构（只补建了一张原本就该存在的表），`data/` 不用备份也能升；但**升级前建议复制一份 `data/gate.db`**。
- 装过加固的机器，升级前先跑 `7-解锁目录.cmd`，改完再跑 `5-加固.cmd`。

---

## v0.x — 无版本号时期（2026-11-04 ～ 11-07）

这几版没有留版本号和记录，只能按功能演进大致划分。列在这里是为了说明**现在的代码不是一次写完的**，遇到"以前没有这个问题"时，先确认是哪一版引入的。

| 阶段 | 大致内容 |
|---|---|
| 0.1 | 逐题制答题换时长、额度计算（基础 + 赚取 + 结转）、孩子端 + 家长端、SQLite 存储 |
| 0.2 | 题库扩充（数学 / 英语 / 语文 / 判断题 / 语法 / 古诗 / 作文），知识点与前置关系，错题阶梯复习 |
| 0.3 | 进程扫描 + 结束进程 + 防火墙阻断、演练/强制两种模式、hosts 屏蔽网页版抖音 |
| 0.4 | 桌面提示助手（卡片 + 语音）、按窗口标题识别模拟器游戏、通知表 `notice` |
| 0.5 | 家长端周报、题库银行、作文批改页、设置项（宽限时间、免管账户、学期模式） |
| 0.6 | 服务化安装（计划任务）、防拆（心跳 + 篡改记录）、看门狗、目录加固、诊断脚本 |

> 这一时期的教训写进了 `PROJECT-GUIDE.md` 的「改代码前必须知道的坑」，值得先读一遍再动手。

---

## 模板（下一版直接复制改）

```md
## v1.0.1 — YYYY-MM-DD

**主题：一句话说清这版干了什么**

### 问题
现象：
复现步骤：

### 原因
（定位到文件/函数/具体逻辑；不确定就写"怀疑"，别写成结论）

### 改动
- `src/xxx.js`：……

### 验证
- 命令 / 观察点 / 预期结果

### 升级注意
- 是否需要重启、是否动数据库、是否需要重新加固
```
