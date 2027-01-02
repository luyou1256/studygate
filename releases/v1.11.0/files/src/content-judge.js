'use strict';

/**
 * 判断题题库
 * - 数学 / 英语 / 语文：程序生成，答案由程序判定，不会错
 * - 科学 / 道法：手写常识题（数据源里没有判断题）
 */

const { IDIOM_ITEMS, IDIOM_EXTRA, ANTONYM_ITEMS } = { ...require('./content'), ...require('./content-extra') };
const en = require('./content-en');

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const rint = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));

/** 生成一条判断题，answer 为 1 表示"对" */
function judge(prompt, isTrue, hint) {
  return {
    type: 'judge',
    prompt,
    options: ['对', '错'],
    answer: isTrue ? '0' : '1',
    hint: hint || null
  };
}

// ---------------------------------------------------------------- 数学
const MATH_FACTS = {
  3: [
    ['1 米 = 100 厘米', true],
    ['1 千克 = 1000 克', true],
    ['长方形的面积 = 长 × 宽', true],
    ['长方形的周长 = 长 + 宽', false],
    ['正方形有四条相等的边', true],
    ['0 乘任何数都得 0', true],
    ['1 米 = 10 厘米', false]
  ],
  4: [
    ['三角形的面积 = 底 × 高', false],
    ['平行四边形的面积 = 底 × 高', true],
    ['1 千米 = 1000 米', true],
    ['1 吨 = 100 千克', false],
    ['直角是 90 度', true],
    ['平角是 180 度', true],
    ['1 小时 = 100 分钟', false],
    ['两位小数比一位小数大', false]
  ],
  5: [
    ['梯形的面积 = (上底 + 下底) × 高 ÷ 2', true],
    ['长方体的体积 = 长 × 宽 × 高', true],
    ['1 小时 = 60 分钟', true],
    ['1 平方米 = 100 平方分米', true],
    ['小数乘法的积一定比乘数小', false],
    ['2 是质数', true],
    ['1 是质数', false],
    ['假分数一定大于 1', false]
  ],
  6: [
    ['圆的面积 = 圆周率 × 半径 × 半径', true],
    ['圆的周长 = 圆周率 × 直径', true],
    ['1 公顷 = 10000 平方米', true],
    ['1 立方分米 = 1 升', true],
    ['所有奇数都是质数', false],
    ['半径越大，圆的面积越大', true],
    ['1 天 = 24 小时', true],
    ['百分数可以大于 100%', true]
  ]
};

function buildMathJudge(rng, g) {
  const out = [];
  const facts = MATH_FACTS[g] || [];
  for (const [text, isTrue] of facts) {
    out.push({ g, ...judge(text + '。', isTrue, '回忆一下这个知识点') });
  }

  // 计算式判断
  for (let i = 0; i < 24; i++) {
    const a = rint(rng, 2, g <= 3 ? 9 : 30);
    const b = rint(rng, 2, g <= 3 ? 9 : 12);
    const real = a * b;
    const right = rng() > 0.4;
    const shown = right ? real : real + pick(rng, [1, -1, 2, -2, 10, -10]);
    out.push({ g, ...judge(`${a} × ${b} = ${shown}。`, right, `${a} × ${b} 应该等于 ${real}`) });
  }
  if (g >= 4) {
    for (let i = 0; i < 12; i++) {
      const a = rint(rng, 10, 99);
      const b = rint(rng, 10, 60);
      const real = a + b;
      const right = rng() > 0.4;
      const shown = right ? real : real + pick(rng, [1, -1, 10, -10, 100]);
      out.push({ g, ...judge(`${a} + ${b} = ${shown}。`, right, `先算个位，再算十位`) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 英语
function buildEnJudge(rng, g) {
  const out = [];
  const words = en.WORDS.filter(([gg]) => gg === g).map(([, , w, c]) => [w, c]);
  if (words.length < 4) return out;

  for (let i = 0; i < 30; i++) {
    const [w, c] = words[i % words.length];
    const right = rng() > 0.45;
    const shown = right ? c : pick(rng, words)[1];
    if (!right && shown === c) continue;
    out.push({ g, ...judge(`「${w}」的意思是「${shown}」。`, right, `想一想 ${w} 的中文意思`) });
  }
  for (let i = 0; i < 10; i++) {
    const [w, c] = words[i % words.length];
    const right = rng() > 0.45;
    const shownW = right ? w : pick(rng, words)[0];
    if (!right && shownW === w) continue;
    out.push({ g, ...judge(`「${c}」用英语说是「${shownW}」。`, right, '注意中文意思和单词对上没有') });
  }
  return out;
}

// ---------------------------------------------------------------- 语文
function buildCnJudge(rng, g) {
  const out = [];

  // 成语有两种题干：一种给释义问成语，一种给成语问释义
  const idioms = [
    ...IDIOM_ITEMS.map((x, i) => ({ ...x, grade: 4 + (i % 3) })),
    ...IDIOM_EXTRA
  ].filter((x) => Number(x.grade) === g);

  for (const item of idioms) {
    if (out.length >= 20) break;
    const q = String(item.q);
    const ans = item.options[item.a];
    const right = rng() > 0.45;

    const mDef = /^形容(.+)的成语是/.exec(q);
    const mMean = /^「(.+?)」的意思是/.exec(q);

    if (mDef) {
      const def = mDef[1];
      if (right) out.push({ g, ...judge(`「${ans}」形容${def}。`, true, '想一想这个成语的意思') });
      else {
        const other = pick(rng, [...IDIOM_ITEMS, ...IDIOM_EXTRA]);
        const otherOpt = other.options[other.a];
        if (otherOpt && otherOpt !== ans) {
          out.push({ g, ...judge(`「${ans}」形容${otherOpt}。`, false, `正确意思：形容${def}`) });
        }
      }
    } else if (mMean) {
      const word = mMean[1];
      if (right) out.push({ g, ...judge(`「${word}」的意思是「${ans}」。`, true, '想一想这个词的意思') });
      else {
        const other = pick(rng, [...IDIOM_ITEMS, ...IDIOM_EXTRA]);
        const otherOpt = other.options[other.a];
        if (otherOpt && otherOpt !== ans) {
          out.push({ g, ...judge(`「${word}」的意思是「${otherOpt}」。`, false, `正确意思：${ans}`) });
        }
      }
    }
  }

  const words = ANTONYM_ITEMS.filter((x) => Number(x.grade) === g);
  for (const item of words) {
    if (out.length >= 34) break;
    const ans = item.options[item.a];
    const base = String(item.q).replace(/的[近反]义词是：.*$/, '');
    const right = rng() > 0.45;
    if (right) out.push({ g, ...judge(`${base} 和「${ans}」意思最接近。`, true, '想清楚再判断') });
    else {
      const bad = pick(rng, item.options.filter((o) => o !== ans));
      if (bad) out.push({ g, ...judge(`${base} 和「${bad}」意思最接近。`, false, `正确的应该是「${ans}」`) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 科学 / 道法（手写常识）
const SCIENCE = {
  1: [
    ['小草是有生命的，会慢慢长大。', true],
    ['石头会自己长出新的石头。', false],
    ['小狗需要吃东西才能长大。', true],
    ['植物不需要水和阳光也能活。', false],
    ['我们可以用眼睛观察植物的颜色。', true],
    ['所有的植物都会开花。', false]
  ],
  2: [
    ['水是没有颜色、没有气味的。', true],
    ['冰是水结成固体后的样子。', true],
    ['木头能导电，所以可以用来做电线。', false],
    ['磁铁能吸住铁钉。', true],
    ['把所有的物体放进水里都会沉下去。', false],
    ['空气看不见，但确实存在。', true]
  ],
  3: [
    ['水在 0 摄氏度时会结冰。', true],
    ['水蒸气是看不见的。', true],
    ['所有金属都能被磁铁吸引。', false],
    ['植物的根能吸收水分和养料。', true],
    ['声音可以在真空中传播。', false],
    ['一天中太阳从东边升起、西边落下。', true]
  ],
  4: [
    ['声音是由物体振动产生的。', true],
    ['光沿直线传播。', true],
    ['食物在口腔里就被完全消化了。', false],
    ['植物能利用阳光制造养料。', true],
    ['所有的岩石都很坚硬。', false],
    ['电路接通后，电流可以从电池流到灯泡。', true]
  ],
  5: [
    ['光遇到镜面会发生反射。', true],
    ['太阳本身会发光，是光源。', true],
    ['地球绕着太阳转。', true],
    ['摩擦力总是有害的。', false],
    ['影子是光被不透明物体挡住形成的。', true],
    ['物体一般受热会膨胀、遇冷会收缩。', true]
  ],
  6: [
    ['能量可以从一种形式转化成另一种形式。', true],
    ['使用杠杆一定可以省力。', false],
    ['地球自转一周大约是一天。', true],
    ['所有物质的变化都是可逆的。', false],
    ['食物链通常从绿色植物开始。', true],
    ['电磁铁断电后仍然有磁性。', false]
  ]
};

const MORALITY = {
  1: [
    ['上学要按时到校，不迟到。', true],
    ['上课时可以随便说话、下座位。', false],
    ['见到老师要主动问好。', true],
    ['过马路要看红绿灯，走人行横道。', true],
    ['作业可以想做就做，不想做就不做。', false],
    ['同学摔倒了，应该主动扶他起来。', true]
  ],
  2: [
    ['要爱护公共财物，不随意损坏。', true],
    ['垃圾可以随手丢在地上。', false],
    ['借了别人的东西要按时归还。', true],
    ['陌生人给的食物可以随便吃。', false],
    ['要节约用水，随手关紧水龙头。', true],
    ['红灯亮时也可以过马路。', false]
  ],
  3: [
    ['要遵守交通规则，不在马路上追逐打闹。', true],
    ['在学校要尊敬老师，和同学友好相处。', true],
    ['损坏了别人的东西不需要赔偿。', false],
    ['说谎话没有关系，反正别人不知道。', false],
    ['要爱护花草树木，不随意采摘。', true],
    ['父母说的任何话都完全不需要听从。', false]
  ],
  4: [
    ['网络上的信息都是真实可靠的。', false],
    ['要合理安排作息时间，保证充足睡眠。', true],
    ['发现火灾要马上拨打 119。', true],
    ['可以随意把自己的家庭住址告诉网友。', false],
    ['要节约粮食，不浪费饭菜。', true],
    ['参加集体活动要遵守规则、听从安排。', true]
  ],
  5: [
    ['台湾是中国领土不可分割的一部分。', true],
    ['我国的首都是北京。', true],
    ['宪法是国家的根本法。', true],
    ['未成年人可以吸烟喝酒。', false],
    ['遇到校园欺凌要及时告诉老师和家长。', true],
    ['每个适龄儿童都有接受义务教育的权利。', true]
  ],
  6: [
    ['人民代表大会制度是我国的根本政治制度。', true],
    ['我国的国家宪法日是 12 月 4 日。', true],
    ['公民可以随意泄露国家秘密。', false],
    ['发现违法行为应当向有关部门举报。', true],
    ['要尊重不同民族的风俗习惯。', true],
    ['小学生不需要学习法律知识。', false]
  ]
};

function buildStatic(table, g, subject) {
  const list = table[g] || [];
  return list.map(([text, isTrue]) => ({
    g,
    subject,
    ...judge(text, isTrue, null)
  }));
}

function buildGrade(g) {
  const rng = makeRng(778800 + g * 131);
  return [
    ...buildMathJudge(rng, g).map((x) => ({ ...x, subject: '数学' })),
    ...buildEnJudge(rng, g).map((x) => ({ ...x, subject: '英语' })),
    ...buildCnJudge(rng, g).map((x) => ({ ...x, subject: '语文' })),
    ...buildStatic(SCIENCE, g, '科学'),
    ...buildStatic(MORALITY, g, '道法')
  ];
}

module.exports = { buildGrade };
