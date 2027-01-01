'use strict';

/**
 * 数学补充题库：公式 + 单位换算（程序生成，答案由程序计算，不会错）
 * 全部为「通用」，不标上下册
 */

// 固定种子的伪随机，保证每次构建生成的题一样
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const rint = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
const fmt = (n) => {
  const r = Math.round(n * 100) / 100;
  return String(r);
};

// ---------------------------------------------------------------- 公式识别
const FORMULA_BANK = [
  { g: 3, name: '长方形的面积', right: '长 × 宽', wrong: ['(长 + 宽) × 2', '长 + 宽', '长 × 宽 ÷ 2'], hint: '长方形面积 = 长 × 宽' },
  { g: 3, name: '正方形的面积', right: '边长 × 边长', wrong: ['边长 × 4', '边长 + 边长', '边长 × 2'], hint: '正方形面积 = 边长 × 边长' },
  { g: 3, name: '长方形的周长', right: '(长 + 宽) × 2', wrong: ['长 × 宽', '长 + 宽', '长 × 2 + 宽'], hint: '长方形周长 = (长 + 宽) × 2' },
  { g: 3, name: '正方形的周长', right: '边长 × 4', wrong: ['边长 × 边长', '边长 × 2', '边长 + 4'], hint: '正方形周长 = 边长 × 4' },
  { g: 4, name: '三角形的面积', right: '底 × 高 ÷ 2', wrong: ['底 × 高', '底 + 高', '(底 + 高) × 2'], hint: '三角形面积 = 底 × 高 ÷ 2' },
  { g: 4, name: '平行四边形的面积', right: '底 × 高', wrong: ['底 × 高 ÷ 2', '(底 + 高) × 2', '底 + 高'], hint: '平行四边形面积 = 底 × 高' },
  { g: 5, name: '梯形的面积', right: '(上底 + 下底) × 高 ÷ 2', wrong: ['(上底 + 下底) × 高', '上底 × 下底 ÷ 2', '上底 + 下底 + 高'], hint: '梯形面积 = (上底 + 下底) × 高 ÷ 2' },
  { g: 5, name: '长方体的体积', right: '长 × 宽 × 高', wrong: ['长 × 宽', '(长 + 宽 + 高) × 2', '长 + 宽 + 高'], hint: '长方体体积 = 长 × 宽 × 高' },
  { g: 5, name: '正方体的体积', right: '棱长 × 棱长 × 棱长', wrong: ['棱长 × 6', '棱长 × 棱长', '棱长 × 12'], hint: '正方体体积 = 棱长³' },
  { g: 5, name: '正方体的表面积', right: '棱长 × 棱长 × 6', wrong: ['棱长 × 棱长', '棱长 × 6', '棱长 × 12'], hint: '正方体有 6 个面，每个面都是正方形' },
  { g: 6, name: '圆的面积', right: '圆周率 × 半径 × 半径', wrong: ['圆周率 × 半径', '圆周率 × 直径', '半径 × 半径'], hint: '圆面积 = πr²' },
  { g: 6, name: '圆的周长', right: '圆周率 × 直径', wrong: ['圆周率 × 半径', '直径 × 直径', '半径 × 2'], hint: '圆周长 = πd = 2πr' },
  { g: 6, name: '总价与单价的关系', right: '总价 = 单价 × 数量', wrong: ['总价 = 单价 ÷ 数量', '总价 = 数量 ÷ 单价', '总价 = 单价 + 数量'], hint: '总价 = 单价 × 数量' },
  { g: 6, name: '路程与速度的关系', right: '路程 = 速度 × 时间', wrong: ['路程 = 速度 ÷ 时间', '路程 = 时间 ÷ 速度', '路程 = 速度 + 时间'], hint: '路程 = 速度 × 时间' }
];

// ---------------------------------------------------------------- 公式应用
function buildApply(rng, g) {
  const out = [];
  const push = (prompt, answer, hint) =>
    out.push({ g, prompt, answer: fmt(answer), hint, type: 'text' });

  if (g === 3 || g === 4) {
    for (let i = 0; i < 14; i++) {
      const a = rint(rng, 3, 12);
      const b = rint(rng, 2, 9);
      push(`长方形长 ${a} 厘米、宽 ${b} 厘米，面积是多少平方厘米？`, a * b, '长方形面积 = 长 × 宽');
      push(`长方形长 ${a} 厘米、宽 ${b} 厘米，周长是多少厘米？`, 2 * (a + b), '长方形周长 = (长 + 宽) × 2');
      const s = rint(rng, 2, 12);
      push(`正方形边长 ${s} 厘米，面积是多少平方厘米？`, s * s, '正方形面积 = 边长 × 边长');
    }
  }

  if (g === 4 || g === 5) {
    for (let i = 0; i < 12; i++) {
      const b = rint(rng, 2, 12);
      const h = rint(rng, 2, 10);
      push(`三角形底 ${b} 厘米、高 ${h} 厘米，面积是多少平方厘米？`, (b * h) / 2, '三角形面积 = 底 × 高 ÷ 2');
      push(`平行四边形底 ${b} 厘米、高 ${h} 厘米，面积是多少平方厘米？`, b * h, '平行四边形面积 = 底 × 高');
    }
  }

  if (g === 5 || g === 6) {
    for (let i = 0; i < 10; i++) {
      const up = rint(rng, 2, 6);
      const down = up + rint(rng, 1, 6);
      const h = rint(rng, 2, 8) * 2;
      push(
        `梯形上底 ${up} 厘米、下底 ${down} 厘米、高 ${h} 厘米，面积是多少平方厘米？`,
        ((up + down) * h) / 2,
        '梯形面积 = (上底 + 下底) × 高 ÷ 2'
      );
    }
    for (let i = 0; i < 12; i++) {
      const a = rint(rng, 2, 9);
      const b = rint(rng, 2, 8);
      const c = rint(rng, 2, 6);
      push(`长方体长 ${a} 厘米、宽 ${b} 厘米、高 ${c} 厘米，体积是多少立方厘米？`, a * b * c, '长方体体积 = 长 × 宽 × 高');
    }
    for (let i = 0; i < 8; i++) {
      const s = rint(rng, 2, 8);
      push(`正方体棱长 ${s} 厘米，体积是多少立方厘米？`, s ** 3, '正方体体积 = 棱长 × 棱长 × 棱长');
    }
  }

  if (g === 6) {
    for (let i = 0; i < 10; i++) {
      const r = rint(rng, 2, 10);
      push(`圆的半径 ${r} 厘米，面积是多少平方厘米？（圆周率取 3.14）`, 3.14 * r * r, '圆面积 = 3.14 × 半径 × 半径');
      push(`圆的直径 ${r * 2} 厘米，周长是多少厘米？（圆周率取 3.14）`, 3.14 * r * 2, '圆周长 = 3.14 × 直径');
    }
  }

  return out;
}

// ---------------------------------------------------------------- 单位换算
const UNITS = {
  长度: {
    3: [
      ['米', '厘米', 100],
      ['厘米', '毫米', 10],
      ['米', '分米', 10],
      ['分米', '厘米', 10]
    ],
    4: [
      ['千米', '米', 1000],
      ['米', '厘米', 100],
      ['厘米', '毫米', 10],
      ['分米', '毫米', 100]
    ],
    5: [
      ['千米', '米', 1000],
      ['米', '分米', 10],
      ['平方米', '平方分米', 100],
      ['平方分米', '平方厘米', 100]
    ],
    6: [
      ['公顷', '平方米', 10000],
      ['平方米', '平方厘米', 10000],
      ['千米', '厘米', 100000],
      ['立方米', '立方分米', 1000]
    ]
  },
  质量: {
    3: [['千克', '克', 1000]],
    4: [
      ['千克', '克', 1000],
      ['吨', '千克', 1000]
    ],
    5: [
      ['吨', '千克', 1000],
      ['千克', '克', 1000]
    ],
    6: [
      ['吨', '克', 1000000],
      ['吨', '千克', 1000]
    ]
  },
  时间: {
    3: [
      ['时', '分', 60],
      ['分', '秒', 60]
    ],
    4: [
      ['时', '分', 60],
      ['分', '秒', 60],
      ['天', '时', 24]
    ],
    5: [
      ['时', '分', 60],
      ['分', '秒', 60],
      ['天', '时', 24]
    ],
    6: [
      ['时', '秒', 3600],
      ['天', '分', 1440],
      ['周', '天', 7]
    ]
  },
  货币: {
    3: [
      ['元', '角', 10],
      ['角', '分', 10]
    ],
    4: [
      ['元', '角', 10],
      ['元', '分', 100]
    ],
    5: [['元', '分', 100]],
    6: [['元', '分', 100]]
  },
  容积: {
    3: [['升', '毫升', 1000]],
    4: [['升', '毫升', 1000]],
    5: [
      ['升', '毫升', 1000],
      ['立方分米', '升', 1]
    ],
    6: [
      ['升', '毫升', 1000],
      ['立方米', '升', 1000]
    ]
  }
};

function buildUnits(rng, g) {
  const out = [];
  for (const [kind, table] of Object.entries(UNITS)) {
    const pairs = table[g] || [];
    for (const [from, to, rate] of pairs) {
      for (let i = 0; i < 2; i++) {
        // 简单档：整数倍
        const n = rint(rng, 1, 9);
        out.push({
          g,
          type: 'text',
          prompt: `${n} ${from} = （ ）${to}`,
          answer: fmt(n * rate),
          hint: `1 ${from} = ${rate} ${to}`
        });
        // 稍难档：小数（3 年级不做小数）
        if (g >= 4 && rng() > 0.35) {
          const d = pick(rng, [0.5, 1.5, 2.5, 0.2, 0.25, 3.5]);
          out.push({
            g,
            type: 'text',
            prompt: `${fmt(d)} ${from} = （ ）${to}`,
            answer: fmt(d * rate),
            hint: `1 ${from} = ${rate} ${to}，用 ${fmt(d)} × ${rate}`
          });
        }
      }
    }
  }
  return out;
}

/** 生成某个年级的全部补充题 */
function buildGrade(g) {
  const rng = makeRng(20261000 + g * 977);
  const rows = [];

  // 公式识别（选择）
  const formulas = FORMULA_BANK.filter((f) => f.g === g);
  formulas.forEach((f, idx) => {
    const opts = [f.right, ...f.wrong];
    // 简单洗牌
    const order = [0, 1, 2, 3].sort(() => rng() - 0.5);
    const shuffled = order.map((i) => opts[i]);
    rows.push({
      g,
      type: 'choice',
      prompt: `${f.name}的计算公式是：`,
      options: shuffled,
      answer: String(shuffled.indexOf(f.right)),
      hint: f.hint
    });
  });

  buildApply(rng, g).forEach((r) => rows.push(r));
  buildUnits(rng, g).forEach((r) => rows.push(r));
  return rows;
}

module.exports = { buildGrade, FORMULA_BANK };
