'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const content = require('./content');
const extra = require('./content-extra');
const extra2 = require('./content-extra2');
const { applyQuestionValues } = require('./scoring');
const { fixPoemChoiceOptions } = require('./choice-fix');

const DATA_DIR = process.env.STUDYGATE_DATA || path.join(__dirname, '..', 'data');

const CONTENT_VERSION = 21;

function openDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, 'gate.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  seedDefaults(db);
  // v1.5.1：按题型重算分值（阅读、应用题 5 分等）。放在 seed 之后，新装/重导也能对上
  applyQuestionValues(db);
  // 每次启动同步古诗原文（新增/补全的诗不用等 content_version 变动就能“看原文”）
  seedPoems(db);
  // v1.5.2：修正语文接句题里“改一个字”的近似干扰项（幂等）
  fixPoemChoiceOptions(db);
  // v1.7.8：修正旧题库里重复选项、答案不合理的题（幂等）
  fixBadQuestions(db);
  // v1.6.0：导入 2026 秋新版教材同步题库（科学/道法 4、5 年级上册，幂等）
  require('./textbook-bank').seedTextbookBank(db);
  applyQuestionValues(db);

  // 两张只增不减的队列表裁到固定上限：
  // notice 是"发给桌面的消息队列"，留太多，助手每次启动都会翻出几百条旧提示重放；
  // event_log 是运行日志，留最近 5000 条足够排查，长期跑也不会把磁盘写满。
  try {
    db.exec('DELETE FROM notice WHERE id NOT IN (SELECT id FROM notice ORDER BY id DESC LIMIT 200)');
    db.exec('DELETE FROM event_log WHERE id NOT IN (SELECT id FROM event_log ORDER BY id DESC LIMIT 5000)');
  } catch {
    /* 清理失败不影响启动 */
  }
  return db;
}

/** v1.7.8：老库里写死的坏题就地修正（幂等） */
function fixBadQuestions(db) {
  try {
    // 成语选择题选项重复（“乱七八糟”出现两次），答案仍是“井然有序”
    db.prepare(
      "UPDATE question SET options = ? WHERE subject = '语文' AND type = 'idiom_choice' AND prompt = ? AND options = ?"
    ).run(
      JSON.stringify(['乱七八糟', '井然有序', '手忙脚乱', '杂乱无章']),
      '形容说话或做事非常有条理、一点不乱的成语是：',
      JSON.stringify(['乱七八糟', '井然有序', '手忙脚乱', '乱七八糟'])
    );
  } catch {
    /* 修正失败不影响启动 */
  }
}

function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS policy (
  day_type   TEXT PRIMARY KEY,
  base_minutes INTEGER NOT NULL,
  earn_cap     INTEGER NOT NULL,
  carryover_cap INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_override (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  start_date    TEXT NOT NULL,
  end_date      TEXT NOT NULL,
  override_type TEXT NOT NULL,
  base_minutes  INTEGER,
  note          TEXT
);

CREATE TABLE IF NOT EXISTS game (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label      TEXT NOT NULL,
  exe_name   TEXT NOT NULL,
  exe_path   TEXT,
  kind       TEXT NOT NULL DEFAULT 'game',
  enabled    INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS daily (
  date          TEXT PRIMARY KEY,
  day_type      TEXT NOT NULL,
  base_minutes  INTEGER NOT NULL,
  earn_cap      INTEGER NOT NULL,
  earned_minutes INTEGER NOT NULL DEFAULT 0,
  used_seconds  INTEGER NOT NULL DEFAULT 0,
  carry_in      INTEGER NOT NULL DEFAULT 0,
  grace_started_at TEXT
);

-- 逐题制：题库
CREATE TABLE IF NOT EXISTS question (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  grade    INTEGER NOT NULL,
  subject  TEXT NOT NULL,
  type     TEXT NOT NULL,
  prompt   TEXT NOT NULL,
  options  TEXT,                 -- JSON 数组，选择题才有
  answer   TEXT NOT NULL,        -- 选择题存选项下标
  value    INTEGER NOT NULL DEFAULT 2,
  passage  TEXT,                 -- 阅读理解的文章
  figure   TEXT,                 -- 图形题配图（内联 SVG 源码）
  term     TEXT,                 -- A=上册 B=下册，NULL=通用
  hint     TEXT,                 -- 做题时显示在旁边的提示/口诀
  explanation TEXT,              -- 答案解析
  topic_id TEXT,                 -- 对应知识点（用于追根因）
  active   INTEGER NOT NULL DEFAULT 1
);

-- 逐题制：作答记录
CREATE TABLE IF NOT EXISTS quiz_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT NOT NULL,
  subject     TEXT NOT NULL,
  question_id INTEGER NOT NULL,
  correct     INTEGER NOT NULL,
  is_review   INTEGER NOT NULL DEFAULT 0,
  granted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL,
  at          TEXT NOT NULL
);

-- 逐题制：错题重排队列
CREATE TABLE IF NOT EXISTS quiz_queue (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT NOT NULL,
  question_id INTEGER NOT NULL,
  subject     TEXT NOT NULL,
  due_seq     INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 1,
  resolved    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS quiz_state (
  date TEXT PRIMARY KEY,
  seq  INTEGER NOT NULL DEFAULT 0
);

-- 假期衔接：每天每科出过几道新题，用来排 3:1 的温故/知新顺序
CREATE TABLE IF NOT EXISTS bridge_pick (
  date    TEXT NOT NULL,
  subject TEXT NOT NULL,
  picks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, subject)
);

-- 给孩子的提示（右下角弹窗失败时，网页里还能看到）
CREATE TABLE IF NOT EXISTS notice (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  at    TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  text  TEXT NOT NULL
);

-- 运行日志。index.js 的 log() 一直往这张表插，但以前从没建过表，
-- 每次写入都抛异常被 catch 静默吃掉，家长端也就查不到"到底扫到了什么"
CREATE TABLE IF NOT EXISTS event_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  level   TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL
);

-- 被强制停止的记录：家长端能看到"什么时候被停过、停了多久"
CREATE TABLE IF NOT EXISTS tamper (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  kind   TEXT NOT NULL,
  detail TEXT
);

-- 作文：题目（带分步引导）
CREATE TABLE IF NOT EXISTS writing_topic (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  grade   INTEGER NOT NULL DEFAULT 0,
  theme   TEXT NOT NULL,
  prompt  TEXT NOT NULL,
  steps   TEXT NOT NULL,          -- JSON: 引导问题
  words   INTEGER NOT NULL DEFAULT 100,
  minutes INTEGER NOT NULL DEFAULT 30,
  good_words     TEXT,            -- JSON: 好词
  good_sentences TEXT,            -- JSON: 例句
  active  INTEGER NOT NULL DEFAULT 1
);

-- 作文：提交与审阅
CREATE TABLE IF NOT EXISTS writing (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT NOT NULL,
  topic_id    INTEGER NOT NULL,
  theme       TEXT NOT NULL,
  outline     TEXT,               -- JSON: 分步回答
  content     TEXT NOT NULL,
  words       INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  minutes     INTEGER NOT NULL DEFAULT 30,
  feedback    TEXT,
  created_at  TEXT NOT NULL,
  reviewed_at TEXT
);

-- 抄作文：范文库（见 scripts/import-essays.js → src/essays.json）
-- grade：4/5/6 年级；term：A=上册、B=下册；孩子端只展示与「孩子年级」一致的那几册
CREATE TABLE IF NOT EXISTS essay (
  id          INTEGER PRIMARY KEY,
  grade       INTEGER NOT NULL DEFAULT 5,
  term        TEXT NOT NULL DEFAULT 'A',
  unit        INTEGER NOT NULL,
  unit_title  TEXT NOT NULL DEFAULT '',
  seq         INTEGER NOT NULL,
  title       TEXT NOT NULL,
  paragraphs  TEXT NOT NULL,        -- JSON 数组：正文段落
  notes       TEXT NOT NULL,        -- JSON 数组（与段落一一对应）：每段右侧的旁批
  review      TEXT,                 -- 名师点评 / 总评
  minutes     INTEGER NOT NULL DEFAULT 40,
  active      INTEGER NOT NULL DEFAULT 1
);

-- 抄作文：孩子点「我抄完了」的记录（待家长真人检查）
CREATE TABLE IF NOT EXISTS essay_copy (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  essay_id     INTEGER NOT NULL,
  date         TEXT NOT NULL,       -- 孩子提交的日期
  status       TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  minutes      INTEGER NOT NULL DEFAULT 40,
  submitted_at TEXT NOT NULL,
  reviewed_at  TEXT,
  reward_date  TEXT,                -- 审核通过当天（奖励记在这一天）
  feedback     TEXT
);
CREATE INDEX IF NOT EXISTS idx_essay_copy_essay ON essay_copy (essay_id, status);
CREATE INDEX IF NOT EXISTS idx_essay_copy_status ON essay_copy (status, id);

-- 掌握度跟踪：做错过的题会一直跟着，直到连续答对三次
CREATE TABLE IF NOT EXISTS question_state (
  question_id   INTEGER PRIMARY KEY,
  wrong_count   INTEGER NOT NULL DEFAULT 0,
  streak        INTEGER NOT NULL DEFAULT 0,   -- 连续答对次数
  mastered      INTEGER NOT NULL DEFAULT 0,   -- 连续 3 次答对后置 1
  next_due_date TEXT,
  updated_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_state_due ON question_state (mastered, next_due_date);

-- 古诗原文（用于"我记不住了"按钮）
-- AI 判分缓存：同一题同一答案不重复调 API
CREATE TABLE IF NOT EXISTS ai_judge (
  question_id INTEGER NOT NULL,
  answer_key  TEXT NOT NULL,
  correct     INTEGER NOT NULL,
  reason      TEXT,
  at          TEXT NOT NULL,
  PRIMARY KEY (question_id, answer_key)
);

-- 家长审题记录：没有记录 = 未审；approved = 已审（审题模式不再抽到）；flagged = 存疑（仍会抽到）
CREATE TABLE IF NOT EXISTS question_review (
  question_id    INTEGER PRIMARY KEY,
  status         TEXT NOT NULL,          -- approved | flagged
  ai_answer      TEXT,                   -- AI 重算的答案（未采纳，用户点采纳才写回 question）
  ai_explanation TEXT,
  ai_confidence  REAL,
  ai_at          TEXT,
  reviewed_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS poem (
  title TEXT PRIMARY KEY,
  lines TEXT NOT NULL
);

-- 知识点与先修关系（来自 cn-math-taxonomy）
CREATE TABLE IF NOT EXISTS topic (
  description TEXT,
  id      TEXT PRIMARY KEY,
  name    TEXT NOT NULL,
  grade   INTEGER,
  term    TEXT,
  subject TEXT,
  chapter TEXT
);
CREATE TABLE IF NOT EXISTS topic_prereq (
  topic    TEXT NOT NULL,
  prereq   TEXT NOT NULL,
  strength TEXT,
  reason   TEXT
);
CREATE INDEX IF NOT EXISTS idx_prereq ON topic_prereq (topic);

CREATE INDEX IF NOT EXISTS idx_q_subject ON question (grade, subject, active);
CREATE INDEX IF NOT EXISTS idx_log_date ON quiz_log (date, subject);
`);

  // 老版本遗留的整卷式表，保留但不再使用
  db.exec(`
CREATE TABLE IF NOT EXISTS task (
  id INTEGER PRIMARY KEY AUTOINCREMENT, grade INTEGER, subject TEXT, type TEXT,
  title TEXT, payload TEXT, reward INTEGER, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS task_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, task_id INTEGER,
  correct INTEGER, total INTEGER, passed INTEGER, minutes_granted INTEGER, created_at TEXT
);`);

  // 老库补列（已存在会报错，忽略即可）
  for (const sql of [
    'ALTER TABLE question ADD COLUMN passage TEXT',
    'ALTER TABLE question ADD COLUMN figure TEXT',
    'ALTER TABLE question ADD COLUMN term TEXT',
    'ALTER TABLE question ADD COLUMN hint TEXT',
    'ALTER TABLE question ADD COLUMN explanation TEXT',
    'ALTER TABLE question ADD COLUMN topic_id TEXT',
    'ALTER TABLE topic ADD COLUMN description TEXT',
    'ALTER TABLE writing_topic ADD COLUMN good_words TEXT',
    'ALTER TABLE writing_topic ADD COLUMN good_sentences TEXT',
    'ALTER TABLE essay ADD COLUMN grade INTEGER NOT NULL DEFAULT 5',
    "ALTER TABLE essay ADD COLUMN term TEXT NOT NULL DEFAULT 'A'"
  ]) {
    try {
      db.exec(sql);
    } catch {
      /* 列已存在 */
    }
  }
}

function seedDefaults(db) {
  const hasPolicy = db.prepare('SELECT COUNT(*) AS n FROM policy').get().n;
  if (!hasPolicy) {
    const ins = db.prepare(
      'INSERT INTO policy (day_type, base_minutes, earn_cap, carryover_cap) VALUES (?, ?, ?, ?)'
    );
    ins.run('weekday', 30, 90, 30);
    ins.run('friday', 120, 180, 30);
    ins.run('weekend', 120, 420, 30);
    ins.run('holiday', 120, 420, 30);
  }

  // 老库补"周五"这一档
  if (!db.prepare("SELECT 1 AS x FROM policy WHERE day_type = 'friday'").get()) {
    db.prepare('INSERT INTO policy (day_type, base_minutes, earn_cap, carryover_cap) VALUES (?, ?, ?, ?)').run(
      'friday',
      120,
      180,
      30
    );
  }

  // v1.4.3：周五、周末、假日的默认基础免费时长改为 120 分钟。
  // 只改仍为旧默认值 60 的，家长手动改过的数值不动。
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'policy_base120'").get()) {
    db.prepare("UPDATE policy SET base_minutes = 120 WHERE day_type IN ('friday','weekend','holiday') AND base_minutes = 60").run();
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('policy_base120', ?)").run(new Date().toISOString());
  }

  // v1.5.4：上课日可赚取上限默认 60 → 90 分钟。只改仍为旧默认值 60 的，家长手动改过的不动。
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'policy_weekday90'").get()) {
    db.prepare("UPDATE policy SET earn_cap = 90 WHERE day_type = 'weekday' AND earn_cap = 60").run();
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('policy_weekday90', ?)").run(new Date().toISOString());
  }

  const hasMeta = db.prepare("SELECT value FROM meta WHERE key = 'parent_password'").get();
  if (!hasMeta) {
    setParentPassword(db, '1234');
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('created_at', new Date().toISOString());
  }

  const hasGame = db.prepare('SELECT COUNT(*) AS n FROM game').get().n;
  if (!hasGame) {
    const ins = db.prepare('INSERT INTO game (label, exe_name, exe_path, kind) VALUES (?, ?, ?, ?)');
    ins.run('Steam', 'steam.exe', null, 'launcher');
    ins.run('WeGame', 'wegame.exe', null, 'launcher');
    ins.run('我的世界 Java 版', 'javaw.exe|minecraft', null, 'game');
    ins.run('安卓模拟器（通用）', 'dnplayer.exe', null, 'emulator');
    ins.run('安卓模拟器（腾讯手游助手）', 'AndroidEmulator.exe', null, 'emulator');
  }
  ensurePresets(db);

  const verRow = db.prepare("SELECT value FROM meta WHERE key = 'content_version'").get();
  const ver = verRow ? Number(verRow.value) : 0;
  if (ver < CONTENT_VERSION) {
    db.exec('DELETE FROM quiz_log; DELETE FROM quiz_queue; DELETE FROM quiz_state; DELETE FROM question;');
    seedQuestions(db);
    seedTaxonomy(db);
    seedPoems(db);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('content_version', ?)").run(
      String(CONTENT_VERSION)
    );
  }

  if (db.prepare('SELECT COUNT(*) AS n FROM writing_topic').get().n === 0) {
    seedWritingTopics(db);
  }

  seedEssays(db);
}

/** 旧版内联题目（已被 content.js 取代，保留仅为兼容） */
const LEGACY_WRITING_TOPICS = [
  {
    theme: '我的妈妈',
    prompt: '写一写你的妈妈，让没见过她的人也能"看见"她。',
    steps: [
      { q: '她长什么样？挑一个最有特点的地方写。', hint: '头发、眼睛、笑起来的样子、走路的样子……' },
      { q: '她常做的一个动作，或者常说的一句话是什么？', hint: '一个小习惯就能看出一个人' },
      { q: '有一件小事让你特别感动，或者特别想笑，是什么事？', hint: '写清楚：什么时候、发生了什么、你当时怎么想' },
      { q: '如果用一个词形容她，你会用哪个词？', hint: '这个词可以放在文章最后一句' }
    ]
  },
  {
    theme: '一件难忘的事',
    prompt: '写一件你亲身经历、到现在还记得的事。',
    steps: [
      { q: '这件事发生在什么时候、什么地方？', hint: '一句话交代清楚就行' },
      { q: '当时还有谁在？你们在做什么？', hint: '把场面写出来，读者才有画面' },
      { q: '最紧张或者最开心的那一刻，你心里在想什么？', hint: '写"心里的话"，文章就活了' },
      { q: '现在再想起来，你有什么感受？', hint: '这就是结尾' }
    ]
  },
  {
    theme: '我最喜欢的季节',
    prompt: '选一个你最喜欢的季节，写出它特别在哪里。',
    steps: [
      { q: '这个季节，天气和周围的样子有什么变化？', hint: '树、风、光、衣服……挑两三样写' },
      { q: '这个季节里，你最喜欢做的一件事是什么？', hint: '具体写你做了什么' },
      { q: '有没有一个画面，让你觉得"这就是我最喜欢的季节"？', hint: '像拍照一样描述它' },
      { q: '用一句话说说你为什么喜欢它。', hint: '放在结尾' }
    ]
  },
  {
    theme: '我家的小动物',
    prompt: '写一写你养过、或者特别熟悉的一只小动物。',
    steps: [
      { q: '它长什么样子？', hint: '从整体到局部，挑最有特点的地方' },
      { q: '它有什么让你觉得好笑的习惯动作？', hint: '动作写得越具体越好' },
      { q: '你和它之间发生过什么小故事？', hint: '一件事就够了，写清楚经过' },
      { q: '你想对它说一句什么话？', hint: '放在结尾' }
    ]
  },
  {
    theme: '假如我会飞',
    prompt: '想象一下：如果你真的会飞，你最想做什么？',
    steps: [
      { q: '你第一次飞起来是什么感觉？', hint: '风、高度、心跳……写身体的感觉' },
      { q: '你最先飞去哪里？看到了什么？', hint: '把看到的东西写具体' },
      { q: '在那里发生了什么有意思的事？', hint: '想象也要有"事情"，不能只有画面' },
      { q: '如果只能飞一次，你还会选这个地方吗？为什么？', hint: '结尾' }
    ]
  },
  {
    theme: '一次小小的成功',
    prompt: '写一件你努力之后做成的小事——哪怕很小。',
    steps: [
      { q: '这件事一开始你觉得难在哪里？', hint: '写清楚"难"的具体样子' },
      { q: '你试了几次？中间有没有想放弃？', hint: '失败的过程最真实，也最好看' },
      { q: '成功的那一刻，你做了什么、说了什么？', hint: '动作 + 语言，画面才立得住' },
      { q: '这件事让你明白了什么？', hint: '一句就够，别喊口号' }
    ]
  }
];

function seedWritingTopics(db) {
  const find = db.prepare('SELECT id FROM writing_topic WHERE theme = ?');
  const upd = db.prepare(
    'UPDATE writing_topic SET grade = ?, prompt = ?, steps = ?, good_words = ?, good_sentences = ? WHERE id = ?'
  );
  const ins = db.prepare(
    'INSERT INTO writing_topic (grade, theme, prompt, steps, words, minutes, good_words, good_sentences, active) VALUES (?, ?, ?, ?, 100, 30, ?, ?, 1)'
  );

  for (const t of content.WRITING_TOPICS) {
    const steps = JSON.stringify(t.steps);
    const words = JSON.stringify(t.words || []);
    const sentences = JSON.stringify(t.sentences || []);
    const row = find.get(t.theme);
    if (row) {
      upd.run(content.TOPIC_GRADE[t.theme] || 0, t.prompt, steps, words, sentences, row.id);
    } else {
      ins.run(content.TOPIC_GRADE[t.theme] || 0, t.theme, t.prompt, steps, words, sentences);
    }
  }
}

/** 后加的预置项：按名称补，不影响已有数据 */
const PRESETS = [
  // 关掉窗口后会缩到托盘继续挂着：要求「进程名 + 窗口标题」同时命中，关窗就不计时
  {
    label: '抖音（电脑客户端）',
    exe_name: 'both:douyin.exe|抖音,both:douyin.exe|Douyin',
    kind: 'app'
  },
  // 通过 Steam / WeGame 启动的游戏：按安装目录识别，不用逐个加游戏
  { label: 'Steam 游戏（按目录识别）', exe_name: 'path:steamapps\\common', kind: 'game' },
  // 腾讯系网游：很多不装在 WeGameApps 目录下，按进程名和窗口标题兜底
  {
    label: '三角洲行动',
    exe_name:
      'DeltaForceClient-Win64-Shipping.exe,DeltaForceClient.exe,both:DeltaForceClient-Win64-Shipping.exe|三角洲',
    kind: 'game'
  },
  {
    label: '腾讯其他网游（按窗口标题兜底）',
    exe_name:
      'title:穿越火线,title:地下城与勇士,title:英雄联盟,title:无畏契约,title:DNF,title:VALORANT',
    kind: 'game'
  },
  // 反作弊常驻进程：平时不计时；时间用完时会连同游戏一起结束（反作弊一停，游戏自己就退）
  {
    label: '反作弊程序（常驻，不计时）',
    exe_name:
      'ACE-Guard.exe,ACE-Guard Client.exe,ACEGuard.exe,ACE-Tray.exe,ACE-Base.exe,ACE-Service.exe,' +
      'SGuard64.exe,SGuardSvc64.exe,SGuard.exe,AntiCheatExpert.exe,AntiCheatExpertService.exe,' +
      'BEService.exe,BEService_x64.exe,BattlEye.exe,' +
      'EasyAntiCheat.exe,EasyAntiCheat_EOS.exe,EasyAntiCheatService.exe,' +
      'vgc.exe,vgtray.exe',
    kind: 'anticheat'
  },
  { label: 'WeGame 游戏（按目录识别）', exe_name: 'path:WeGameApps', kind: 'game' },
  // WeGame 自己的组件就装在 WeGameApps 里，会被目录规则误判成游戏
  {
    label: 'WeGame 内置组件（不计时）',
    exe_name:
      'CrossProxy.exe,browser.exe,WeGameLauncher.exe,WeGameAppHelper.exe,WeGameTray.exe,QQPCTray.exe',
    kind: 'ignore'
  },
  { label: '绝地求生 PUBG（Steam）', exe_name: 'TslGame.exe,TslGame_BE.exe', kind: 'game' },
  {
    label: '英雄联盟',
    exe_name:
      'LeagueClient.exe,LeagueClientUx.exe,League of Legends.exe,LeagueOfLegends.exe,title:League of Legends,title:英雄联盟',
    kind: 'game'
  },
  {
    label: '使命召唤（手游/模拟器）',
    exe_name:
      'title:使命召唤,title:Call of Duty,both:Androws.exe|使命召唤,both:Androws.exe|Call of Duty',
    kind: 'app'
  },
  // 手机版吃鸡跑在模拟器里，按窗口标题认
  {
    label: '和平精英（应用宝/模拟器）',
    exe_name: 'title:和平精英,title:PUBG Mobile,both:Androws.exe|和平',
    kind: 'app'
  },
  // 应用宝里的手游：按窗口标题识别（退游后标题消失，就不再计时）
  {
    label: '蛋仔派对（应用宝/模拟器）',
    exe_name: 'title:蛋仔派对,title:蛋仔,title:Eggy Party,both:Androws.exe|蛋仔',
    kind: 'app'
  },
  // 启动器本身不算在玩
  {
    label: '腾讯应用宝（只是启动器，不计时）',
    exe_name: 'YingYongBao.exe,应用宝.exe,TencentAppStore.exe,QQPCTray.exe',
    kind: 'launcher'
  },
  {
    label: '抖音·网页版',
    exe_name: [
      'douyin.com',
      'www.douyin.com',
      'v.douyin.com',
      'm.douyin.com',
      'iesdouyin.com',
      'www.iesdouyin.com',
      'douyinvod.com',
      'douyinpic.com',
      'douyinstatic.com',
      'snssdk.com',
      'amemv.com'
    ].join(','),
    kind: 'site'
  },
  {
    label: '哔哩哔哩（电脑客户端）',
    exe_name: 'both:bilibili.exe|哔哩,both:bilibili.exe|Bilibili,both:哔哩哔哩.exe|哔哩',
    kind: 'app'
  },
  {
    label: '哔哩哔哩·网页版',
    exe_name: [
      'bilibili.com',
      'www.bilibili.com',
      'm.bilibili.com',
      'space.bilibili.com',
      'live.bilibili.com',
      'api.bilibili.com',
      'b23.tv',
      'bilivideo.com',
      'bilivideo.cn',
      'hdslb.com'
    ].join(','),
    kind: 'site'
  },
  // ---------------- 4399 等网页小游戏平台（hosts 屏蔽） ----------------
  {
    label: '4399·网页小游戏',
    exe_name: [
      '4399.com',
      'www.4399.com',
      's.4399.com',
      'i.4399.com',
      'u.4399.com',
      'w.4399.com',
      'a.4399.com',
      'cdn.4399.com',
      'res.4399.com',
      'static.4399.com',
      '4399.cn',
      'www.4399.cn'
    ].join(','),
    kind: 'site'
  },
  {
    label: '7k7k·网页小游戏',
    exe_name: ['7k7k.com', 'www.7k7k.com', 's.7k7k.com', 'i.7k7k.com', 'cdn.7k7k.com'].join(','),
    kind: 'site'
  },
  {
    label: '3366·网页小游戏',
    exe_name: ['3366.com', 'www.3366.com', 's.3366.com'].join(','),
    kind: 'site'
  },
  // ---------------- 在线游戏平台（v1.7.3，参考 3DM《网页游戏链接大全2025》/《免费小游戏秒开入口在线玩》及国内主流小游戏站清单） ----------------
  // 每个平台一条，label 中「·」前的关键字同时用作浏览器窗口标题识别，便于单独启停
  {
    label: 'PlayFan·游戏平台',
    exe_name: ['playfan.online', 'www.playfan.online'].join(','),
    kind: 'site'
  },
  { label: 'PlayFan 启动器', exe_name: 'title:PlayFan', kind: 'game' },
  {
    label: '2345小游戏·休闲游戏',
    exe_name: ['xiaoyouxi.2345.com', 'www.xiaoyouxi.2345.com'].join(','),
    kind: 'site'
  },
  {
    label: '2144·小游戏与页游',
    exe_name: ['2144.cn', 'www.2144.cn', '2144.com', 'www.2144.com'].join(','),
    kind: 'site'
  },
  {
    label: '17yoo·在线小游戏',
    exe_name: ['17yoo.cn', 'www.17yoo.cn'].join(','),
    kind: 'site'
  },
  {
    label: '360小游戏·休闲游戏',
    exe_name: ['fun.360.cn'].join(','),
    kind: 'site'
  },
  {
    label: '360游戏导航·游戏入口',
    exe_name: ['g.360.cn'].join(','),
    kind: 'site'
  },
  {
    label: 'hao123·游戏频道',
    exe_name: ['game.hao123.com'].join(','),
    kind: 'site'
  },
  {
    label: '小猪秒玩·在线游戏',
    exe_name: ['cn.pigame.cc', 'pigame.cc'].join(','),
    kind: 'site'
  },
  {
    label: '游侠小游戏·免下载',
    exe_name: ['u.ali213.net'].join(','),
    kind: 'site'
  },
  {
    label: '咪咕快游·云游戏',
    exe_name: ['migufun.com', 'www.migufun.com'].join(','),
    kind: 'site'
  },
  {
    label: '畅玩空间·云游戏',
    exe_name: ['play.wo1wan.com', 'wo1wan.com'].join(','),
    kind: 'site'
  },
  {
    label: '小霸王·在线红白机',
    exe_name: ['yikm.net', 'www.yikm.net'].join(','),
    kind: 'site'
  },
  {
    label: 'Poki·在线小游戏',
    exe_name: ['poki.com', 'www.poki.com', 'poki.cn', 'www.poki.cn'].join(','),
    kind: 'site'
  },
  {
    label: 'CrazyGames·在线游戏',
    exe_name: ['crazygames.com', 'www.crazygames.com'].join(','),
    kind: 'site'
  },
  {
    label: 'Y8·在线小游戏',
    exe_name: ['y8.com', 'www.y8.com', 'zh.y8.com'].join(','),
    kind: 'site'
  },
  {
    label: 'KBHGames·在线游戏',
    exe_name: ['kbhgames.com', 'www.kbhgames.com'].join(','),
    kind: 'site'
  },
  {
    label: 'Friv·在线小游戏',
    exe_name: ['friv.com', 'www.friv.com'].join(','),
    kind: 'site'
  },
  {
    label: 'Lagged·在线游戏',
    exe_name: ['lagged.com', 'www.lagged.com'].join(','),
    kind: 'site'
  },
  {
    label: 'PacoGames·在线游戏',
    exe_name: ['pacogames.com', 'www.pacogames.com'].join(','),
    kind: 'site'
  },
  {
    label: 'AllWebGames·在线游戏',
    exe_name: ['allwebgames.com', 'www.allwebgames.com'].join(','),
    kind: 'site'
  },
  {
    label: 'iogames.space·IO游戏',
    exe_name: ['iogames.space', 'www.iogames.space'].join(','),
    kind: 'site'
  },
  {
    label: 'GamesForTheBrain·益智游戏',
    exe_name: ['gamesforthebrain.com', 'www.gamesforthebrain.com'].join(','),
    kind: 'site'
  },
  {
    label: 'Kiz10·在线游戏',
    exe_name: ['kiz10.com', 'www.kiz10.com'].join(','),
    kind: 'site'
  },
  {
    label: 'Foddy·在线小游戏',
    exe_name: ['foddy.net', 'www.foddy.net'].join(','),
    kind: 'site'
  },
  {
    label: '经典网页游戏·清单合集',
    exe_name: [
      'classic.minecraft.net', 'pvz.heheda.top', 'fn.heheda.top', 'ngu.heheda.top',
      'vw.heheda.top', 'cs-online.club', 'game.chronodivide.com', 'taiko.bui.pm'
    ].join(','),
    kind: 'site'
  },
  // ---------------- 4399 相关客户端 ----------------
  {
    label: '4399 游戏盒（启动器，不计时）',
    exe_name: '4399Box.exe,4399GameBox.exe,4399游戏盒.exe,4399BoxUpdate.exe',
    kind: 'ignore'
  },
  {
    label: '4399 下载的游戏（按目录识别）',
    exe_name: 'path:4399',
    kind: 'game'
  },
  // 壁纸软件常驻后台，装在 Steam 目录里会被当成游戏，单独排除
  {
    label: '壁纸软件 Wallpaper Engine（不计时）',
    exe_name: 'wallpaper64.exe,wallpaper32.exe',
    kind: 'ignore'
  },
  { label: '迷你世界', exe_name: 'MiniWorld.exe,迷你世界.exe', kind: 'game' },
  { label: '我的世界 网易版', exe_name: 'Minecraft.Windows.exe', kind: 'game' },
  { label: '网易我的世界启动器（不计时）', exe_name: 'WPFLauncher.exe', kind: 'ignore' },
  { label: '我的世界 启动器（官方/其他）', exe_name: 'MinecraftLauncher.exe', kind: 'launcher' }
];

function ensurePresets(db) {
  for (const p of PRESETS) {
    const row = db.prepare('SELECT id FROM game WHERE label = ?').get(p.label);
    if (row) {
      // 预置项随版本更新域名列表，但保留家长改过的启用/停用状态
      db.prepare('UPDATE game SET exe_name = ?, kind = ? WHERE id = ?').run(p.exe_name, p.kind, row.id);
    } else {
      db.prepare('INSERT INTO game (label, exe_name, exe_path, kind, enabled) VALUES (?, ?, NULL, ?, 1)').run(
        p.label,
        p.exe_name,
        p.kind
      );
    }
  }
}

function setParentPassword(db, plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(plain, salt, 32).toString('hex');
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('parent_salt', salt);
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('parent_password', hash);
}

function checkParentPassword(db, plain) {
  const salt = db.prepare("SELECT value FROM meta WHERE key = 'parent_salt'").get();
  const hash = db.prepare("SELECT value FROM meta WHERE key = 'parent_password'").get();
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(plain, salt.value, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(hash.value, 'hex'));
}

// ------------------------------------------------------------------ 题库
// 全部为公版诗文 / 自编题目，仅用于跑通流程。

const POEMS = {
  4: [
    { title: '静夜思', lines: ['床前明月光', '疑是地上霜', '举头望明月', '低头思故乡'] },
    { title: '春晓', lines: ['春眠不觉晓', '处处闻啼鸟', '夜来风雨声', '花落知多少'] },
    { title: '登鹳雀楼', lines: ['白日依山尽', '黄河入海流', '欲穷千里目', '更上一层楼'] },
    { title: '咏鹅', lines: ['鹅鹅鹅', '曲项向天歌', '白毛浮绿水', '红掌拨清波'] },
    { title: '池上', lines: ['小娃撑小艇', '偷采白莲回', '不解藏踪迹', '浮萍一道开'] },
    { title: '小池', lines: ['泉眼无声惜细流', '树阴照水爱晴柔', '小荷才露尖尖角', '早有蜻蜓立上头'] },
    { title: '望天门山', lines: ['天门中断楚江开', '碧水东流至此回', '两岸青山相对出', '孤帆一片日边来'] },
    { title: '早发白帝城', lines: ['朝辞白帝彩云间', '千里江陵一日还', '两岸猿声啼不住', '轻舟已过万重山'] },
    { title: '绝句', lines: ['两个黄鹂鸣翠柳', '一行白鹭上青天', '窗含西岭千秋雪', '门泊东吴万里船'] }
  ],
  5: [
    { title: '望庐山瀑布', lines: ['日照香炉生紫烟', '遥看瀑布挂前川', '飞流直下三千尺', '疑是银河落九天'] },
    { title: '江雪', lines: ['千山鸟飞绝', '万径人踪灭', '孤舟蓑笠翁', '独钓寒江雪'] },
    { title: '悯农', lines: ['锄禾日当午', '汗滴禾下土', '谁知盘中餐', '粒粒皆辛苦'] },
    { title: '赠汪伦', lines: ['李白乘舟将欲行', '忽闻岸上踏歌声', '桃花潭水深千尺', '不及汪伦送我情'] },
    { title: '题西林壁', lines: ['横看成岭侧成峰', '远近高低各不同', '不识庐山真面目', '只缘身在此山中'] },
    { title: '饮湖上初晴后雨', lines: ['水光潋滟晴方好', '山色空蒙雨亦奇', '欲把西湖比西子', '淡妆浓抹总相宜'] },
    { title: '枫桥夜泊', lines: ['月落乌啼霜满天', '江枫渔火对愁眠', '姑苏城外寒山寺', '夜半钟声到客船'] },
    { title: '山行', lines: ['远上寒山石径斜', '白云生处有人家', '停车坐爱枫林晚', '霜叶红于二月花'] },
    { title: '元日', lines: ['爆竹声中一岁除', '春风送暖入屠苏', '千门万户曈曈日', '总把新桃换旧符'] },
    { title: '九月九日忆山东兄弟', lines: ['独在异乡为异客', '每逢佳节倍思亲', '遥知兄弟登高处', '遍插茱萸少一人'] }
  ]
};

const IDIOMS = [
  ['守株待', '兔'],
  ['掩耳盗', '铃'],
  ['画蛇添', '足'],
  ['亡羊补', '牢'],
  ['井底之', '蛙'],
  ['对牛弹', '琴'],
  ['刻舟求', '剑'],
  ['揠苗助', '长'],
  ['自相矛', '盾'],
  ['滥竽充', '数']
];

const PINYIN = {
  4: [
    ['观潮', ['guān cháo', 'guàn cháo', 'guān chāo', 'guǎn cháo'], 0],
    ['笼罩', ['lǒng zhào', 'lóng zhào', 'lǒng zào', 'lóng zào'], 0],
    ['屹立', ['yì lì', 'qǐ lì', 'yì lǐ', 'qì lì'], 0],
    ['霎时', ['shà shí', 'chà shí', 'shā shí', 'xià shí'], 0],
    ['人声鼎沸', ['rén shēng dǐng fèi', 'rén shēng dǐng fú', 'rén shēng dǐng bó', 'rén shēn dǐng fèi'], 0]
  ],
  5: [
    ['窃读', ['qiè dú', 'qiē dú', 'qiè dòu', 'qì dú'], 0],
    ['踮脚', ['diǎn jiǎo', 'diàn jiǎo', 'diān jiǎo', 'tiǎn jiǎo'], 0],
    ['贪婪', ['tān lán', 'tān làn', 'tán lán', 'tān lǎn'], 0],
    ['饥肠辘辘', ['jī cháng lù lù', 'jī cháng lū lū', 'jī cháng lǔ lǔ', 'jī chǎng lù lù'], 0],
    ['屋檐', ['wū yán', 'wū yàn', 'wù yán', 'wū yián'], 0]
  ]
};

const ENGLISH = {
  4: [
    ['apple', '苹果'], ['banana', '香蕉'], ['teacher', '老师'], ['school', '学校'],
    ['book', '书'], ['water', '水'], ['friend', '朋友'], ['family', '家庭'],
    ['morning', '早上'], ['orange', '橙子'], ['window', '窗户'], ['bread', '面包'],
    ['pencil', '铅笔'], ['rabbit', '兔子'], ['garden', '花园']
  ],
  5: [
    ['holiday', '假期'], ['library', '图书馆'], ['homework', '家庭作业'], ['weekend', '周末'],
    ['favourite', '最喜欢的'], ['delicious', '美味的'], ['mountain', '山'], ['river', '河流'],
    ['photo', '照片'], ['dancing', '跳舞'], ['village', '村庄'], ['question', '问题'],
    ['exercise', '锻炼'], ['festival', '节日'], ['different', '不同的']
  ]
};

function seedQuestions(db) {
  const ins = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insEn = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value, passage, term) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insHint = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value, passage, term, hint) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insPassage = db.prepare(
    'INSERT INTO question (grade, subject, type, prompt, options, answer, value, passage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );

  // 阅读理解（4、5 年级都用）
  for (const grade of [4, 5]) {
    for (const item of content.READING_ITEMS) {
      for (const q of item.questions) {
        insPassage.run(
          grade,
          '语文',
          'reading',
          q.q,
          JSON.stringify(q.options),
          String(q.a),
          3,
          `${item.title}\n\n${item.passage}`
        );
      }
    }
    // 成语 / 词语辨析
    for (const q of content.IDIOM_ITEMS) {
      ins.run(grade, '语文', 'idiom_choice', q.q, JSON.stringify(q.options), String(q.a), 2);
    }
  }

  // 补充内容：古诗文（按各自年级）
  for (const p of extra.POEMS_EXTRA) {
    [1, 3].forEach((i) => {
      ins.run(p.grade, '语文', 'poem_fill', `《${p.title}》：${p.lines[i - 1]}，______。`, null, p.lines[i], 2);
    });
  }

  // 补充内容：近反义词 / 成语（按各自年级）
  for (const q of extra.ANTONYM_ITEMS) {
    ins.run(q.grade, '语文', 'word_meaning', q.q, JSON.stringify(q.options), String(q.a), 2);
  }
  for (const q of extra.IDIOM_EXTRA) {
    ins.run(q.grade, '语文', 'idiom_choice', q.q, JSON.stringify(q.options), String(q.a), 2);
  }

  // 补充内容：分级阅读理解
  for (const item of extra.READING_EXTRA) {
    for (const grade of item.grades) {
      for (const q of item.questions) {
        insPassage.run(
          grade,
          '语文',
          'reading',
          q.q,
          JSON.stringify(q.options),
          String(q.a),
          3,
          `${item.title}\n\n${item.passage}`
        );
      }
    }
  }

  // 第二批：古诗 + 成语 + 词语 + 阅读（6 年级加厚）
  for (const p of extra2.POEMS2) {
    [1, 3].forEach((i) => {
      ins.run(p.grade, '语文', 'poem_fill', `《${p.title}》：${p.lines[i - 1]}，______。`, null, p.lines[i], 2);
    });
  }
  for (const q of extra2.IDIOM2) {
    ins.run(q.grade, '语文', 'idiom_choice', q.q, JSON.stringify(q.options), String(q.a), 2);
  }
  for (const q of extra2.WORD2) {
    ins.run(q.grade, '语文', 'word_meaning', q.q, JSON.stringify(q.options), String(q.a), 2);
  }
  for (const item of extra2.READING2) {
    for (const grade of item.grades) {
      for (const q of item.questions) {
        insPassage.run(
          grade,
          '语文',
          'reading',
          q.q,
          JSON.stringify(q.options),
          String(q.a),
          3,
          `${item.title}\n\n${item.passage}`
        );
      }
    }
  }

  // 语文：古诗接句
  for (const grade of Object.keys(POEMS)) {
    for (const p of POEMS[grade]) {
      [1, 3].forEach((i) => {
        ins.run(Number(grade), '语文', 'poem_fill', `《${p.title}》：${p.lines[i - 1]}，______。`, null, p.lines[i], 2);
      });
    }
  }

  // 语文：成语补全
  for (const grade of [4, 5]) {
    for (const [head, tail] of IDIOMS) {
      ins.run(grade, '语文', 'idiom_fill', `成语补全：${head}（　）`, null, tail, 2);
    }
  }

  // 语文：字音辨析
  for (const grade of Object.keys(PINYIN)) {
    for (const [word, options, ans] of PINYIN[grade]) {
      ins.run(Number(grade), '语文', 'word_choice', `「${word}」的正确读音是：`, JSON.stringify(options), String(ans), 2);
    }
  }

  // 数学：口算（按年级调整数值范围）
  const rnd = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const MATH_RANGES = {
    1: { min: 1, max: 20, bMax: 9, ops: ['+', '-'] },
    2: { min: 2, max: 100, bMax: 9, ops: ['+', '-', '×'] },
    3: { min: 10, max: 999, bMax: 9, ops: ['+', '-', '×'] },
    4: { min: 12, max: 99, bMax: 9, ops: ['+', '-', '×'] },
    5: { min: 12, max: 999, bMax: 9, ops: ['+', '-', '×'] },
    6: { min: 100, max: 9999, bMax: 99, ops: ['+', '-', '×'] }
  };
  for (const grade of Object.keys(MATH_RANGES)) {
    const cfg = MATH_RANGES[grade];
    const seen = new Set();
    let made = 0;
    while (made < 40) {
      let a = rnd(cfg.min, cfg.max);
      let b = rnd(2, cfg.bMax);
      const op = cfg.ops[rnd(0, cfg.ops.length - 1)];
      if (op === '-' && a < b) {
        const t = a;
        a = b;
        b = t;
      }
      const key = `${a}${op}${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let ans;
      if (op === '+') ans = a + b;
      else if (op === '-') ans = a - b;
      else ans = a * b;
      ins.run(Number(grade), '数学', 'mental_math', `${a} ${op} ${b} = ?`, null, String(ans), 2);
      made++;
    }
  }

  // 英语：按 PEP 年级 + 上下册出题（词义 / 中译英 / 连线 / 对话）
  const shuffle4 = (opts, answer) => {
    const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    const shuffled = order.map((x) => opts[x]);
    return { shuffled, ans: shuffled.indexOf(answer) };
  };

  const en = require('./content-en');
  const byGradeTerm = new Map();
  for (const [g, t, word, cn] of en.WORDS) {
    const key = `${g}-${t}`;
    if (!byGradeTerm.has(key)) byGradeTerm.set(key, []);
    byGradeTerm.get(key).push([word, cn]);
  }

  for (const [key, list] of byGradeTerm) {
    const [g, t] = key.split('-');
    const grade = Number(g);

    for (let i = 0; i < list.length; i++) {
      const [word, meaning] = list[i];

      // 英 → 中
      const cnOpts = [meaning];
      for (let k = 1; k <= 3; k++) cnOpts.push(list[(i + k) % list.length][1]);
      const a1 = shuffle4(cnOpts, meaning);
      insEn.run(grade, '英语', 'en_meaning', `「${word}」的意思是：`, JSON.stringify(a1.shuffled), String(a1.ans), 2, null, t);

      // 中 → 英
      const enOpts = [word];
      for (let k = 1; k <= 3; k++) enOpts.push(list[(i + k * 3) % list.length][0]);
      const a2 = shuffle4(enOpts, word);
      insEn.run(grade, '英语', 'en_word', `「${meaning}」用英语怎么说？`, JSON.stringify(a2.shuffled), String(a2.ans), 2, null, t);
    }

    // 连线：5 对一组
    for (let i = 0; i + 5 <= list.length; i += 5) {
      const chunk = list.slice(i, i + 5).map(([w, c]) => ({ en: w, cn: c }));
      insEn.run(grade, '英语', 'match', '把英文和中文连起来', JSON.stringify(chunk), '0', 3, null, t);
    }
  }


  // 数学补充：公式题 + 单位换算（程序生成，答案由程序算）
  const mathExtra = require('./content-math');
  for (const g of [3, 4, 5, 6]) {
    for (const r of mathExtra.buildGrade(g)) {
      const isChoice = r.type === 'choice';
      insHint.run(
        g,
        '数学',
        isChoice ? 'formula_choice' : 'formula_text',
        r.prompt,
        isChoice ? JSON.stringify(r.options) : null,
        r.answer,
        2,
        null,
        null,
        r.hint || null
      );
    }
  }


  // 判断题（全科目）：数学/英语/语文 程序生成，科学/道法 手写常识
  const judgeExtra = require('./content-judge');
  for (const g of [1, 2, 3, 4, 5, 6]) {
    for (const r of judgeExtra.buildGrade(g)) {
      insHint.run(
        g,
        r.subject,
        'judge',
        r.prompt,
        JSON.stringify(r.options),
        r.answer,
        2,
        null,
        null,
        r.hint || null
      );
    }
  }

  // 对话选择题
  for (const d of en.DIALOGUES) {
    insEn.run(d.g, '英语', 'dialogue', d.q, JSON.stringify(d.opts), String(d.a), 2, null, d.t);
  }

  // 对话自由回答（答案用 | 分隔多个可接受写法）
  for (const d of en.DIALOGUE_INPUT) {
    insEn.run(
      d.g,
      '英语',
      'dialogue_input',
      `${d.q}\n\n提示：${d.hint}`,
      null,
      d.answers.join('|'),
      3,
      null,
      d.t
    );
  }

  // 语法「公式」题：每道都带口诀，显示在题目旁边
  const grammar = require('./content-grammar');
  for (const q of grammar.GRAMMAR) {
    insHint.run(q.g, '英语', 'grammar', q.q, JSON.stringify(q.opts), String(q.a), 2, null, q.t, q.hint);
  }
}

/** 导入 cn-math-taxonomy 精简题库（语数英 1-6 年级，带上下册、提示、解析） */
/** 导入 cn-math-taxonomy 精简题库（1-6 年级 · 语数英科道 · 带上下册/提示/解析/知识点） */
function seedTaxonomy(db) {
  const qPath = path.join(__dirname, 'seed-taxonomy.json');
  const tPath = path.join(__dirname, 'seed-topics.json');

  db.exec('BEGIN');
  try {
    if (fs.existsSync(tPath)) {
      const meta = JSON.parse(fs.readFileSync(tPath, 'utf8'));
      const insTopic = db.prepare(
        'INSERT OR REPLACE INTO topic (id, name, grade, term, subject, chapter, description) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const t of meta.topics || []) insTopic.run(...t);
      const insEdge = db.prepare(
        'INSERT INTO topic_prereq (topic, prereq, strength, reason) VALUES (?, ?, ?, ?)'
      );
      for (const e of meta.edges || []) insEdge.run(...e);
    }

    if (fs.existsSync(qPath)) {
      const rows = JSON.parse(fs.readFileSync(qPath, 'utf8'));
      const ins = db.prepare(
        'INSERT INTO question (grade, subject, type, prompt, options, answer, value, term, hint, explanation, topic_id, passage) VALUES (?, ?, ?, ?, ?, ?, 2, ?, ?, ?, ?, ?)'
      );
      for (const r of rows) {
        const [grade, subject, type, prompt, options, answer, term, hint, explanation, topicId, passage] = r;
        ins.run(
          grade,
          subject,
          type,
          prompt,
          options ? JSON.stringify(options) : null,
          answer,
          term,
          hint,
          explanation,
          topicId,
          passage || null
        );
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}


/** 范文库：每次启动按 src/essays.json 更新（id 固定，不动孩子的抄写记录） */
function seedEssays(db) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(path.join(__dirname, 'essays.json'), 'utf8'));
  } catch {
    return;
  }
  if (!Array.isArray(list) || !list.length) return;
  const up = db.prepare(
    `INSERT INTO essay (id, grade, term, unit, unit_title, seq, title, paragraphs, notes, review, minutes, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET
       grade = excluded.grade, term = excluded.term, unit = excluded.unit, unit_title = excluded.unit_title, seq = excluded.seq,
       title = excluded.title, paragraphs = excluded.paragraphs, notes = excluded.notes,
       review = excluded.review, minutes = excluded.minutes`
  );
  for (const e of list) {
    up.run(
      e.id,
      Number(e.grade) || 5,
      e.term === 'B' ? 'B' : 'A',
      e.unit,
      e.unitTitle || '',
      e.seq,
      e.title,
      JSON.stringify(e.paragraphs || []),
      JSON.stringify(e.notes || []),
      e.review || '',
      Number(e.minutes) || 40
    );
  }
}

/** 古诗原文入库，供"我记不住了"按钮展示 */
function seedPoems(db) {
  const ins = db.prepare('INSERT OR REPLACE INTO poem (title, lines) VALUES (?, ?)');
  const add = (title, lines) => ins.run(title, lines.join('\n'));

  for (const grade of Object.keys(POEMS)) {
    for (const p of POEMS[grade]) add(p.title, p.lines);
  }
  for (const p of extra.POEMS_EXTRA) add(p.title, p.lines);
  for (const p of extra2.POEMS2) add(p.title, p.lines);
}
module.exports = { openDb, setParentPassword, checkParentPassword, DATA_DIR, CONTENT_VERSION };



























