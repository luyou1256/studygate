'use strict';

// 语法「公式」题：每题都带一句口诀，做题时显示在旁边
// 口诀参考小学阶段通行的语法速记说法

const GRAMMAR = [
  // ---- do / play / go ----
  { g: 4, t: 'A', hint: '球类、棋类、游戏 → play；日常活动、功课、家务 → do；动词 ing（游泳、购物、钓鱼）→ go',
    q: 'I often ___ basketball after school.',
    opts: ['play', 'do', 'go', 'make'], a: 0 },
  { g: 4, t: 'A', hint: '球类、棋类、游戏 → play；日常活动、功课、家务 → do；动词 ing（游泳、购物、钓鱼）→ go',
    q: 'She ___ her homework every evening.',
    opts: ['plays', 'does', 'goes', 'makes'], a: 1 },
  { g: 5, t: 'A', hint: 'go + 动词 ing：go swimming / go shopping / go fishing',
    q: 'Let\'s go ___ this afternoon.',
    opts: ['swim', 'swimming', 'to swim', 'swims'], a: 1 },
  { g: 5, t: 'A', hint: '球类、棋类、游戏 → play；日常活动、功课、家务 → do；动词 ing → go',
    q: 'They ___ kung fu on Sundays.',
    opts: ['play', 'do', 'go', 'does'], a: 1 },
  { g: 5, t: 'B', hint: 'go + 动词 ing：go shopping（去购物）',
    q: 'My mother and I go ___ on Saturday.',
    opts: ['shop', 'shopping', 'to shop', 'shops'], a: 1 },

  // ---- 第三人称单数 ----
  { g: 5, t: 'A', hint: 'he / she / it 后面动词要加 s（以 o、s、x、ch、sh 结尾加 es）',
    q: 'He ___ to school by bus every day.',
    opts: ['go', 'goes', 'going', 'went'], a: 1 },
  { g: 5, t: 'A', hint: 'he / she / it 后面动词要加 s',
    q: 'My sister ___ apples very much.',
    opts: ['like', 'likes', 'liking', 'to like'], a: 1 },
  { g: 5, t: 'A', hint: '第三人称单数提问用 Does，后面动词回原形',
    q: '___ she like music?',
    opts: ['Do', 'Does', 'Is', 'Are'], a: 1 },
  { g: 6, t: 'A', hint: '第三人称单数否定用 doesn\'t + 动词原形',
    q: 'Tom ___ like carrots.',
    opts: ['don\'t', 'doesn\'t', 'isn\'t', 'aren\'t'], a: 1 },

  // ---- be 动词 ----
  { g: 3, t: 'A', hint: 'I 用 am，you / we / they 用 are，he / she / it 用 is',
    q: 'I ___ a student.',
    opts: ['am', 'is', 'are', 'be'], a: 0 },
  { g: 3, t: 'B', hint: 'I 用 am，you / we / they 用 are，he / she / it 用 is',
    q: 'They ___ my friends.',
    opts: ['am', 'is', 'are', 'be'], a: 2 },
  { g: 4, t: 'A', hint: '单数用 is，复数用 are；不可数名词用 is',
    q: 'There ___ two books on the desk.',
    opts: ['is', 'are', 'am', 'be'], a: 1 },
  { g: 4, t: 'B', hint: '不可数名词（milk、water、bread）用 is',
    q: 'There ___ some milk in the glass.',
    opts: ['is', 'are', 'am', 'be'], a: 0 },

  // ---- 现在进行时 ----
  { g: 4, t: 'B', hint: '现在进行时 = be + 动词 ing，常和 Look! / Listen! / now 连用',
    q: 'Look! The boys ___ football.',
    opts: ['play', 'plays', 'are playing', 'played'], a: 2 },
  { g: 5, t: 'A', hint: '现在进行时 = be + 动词 ing',
    q: 'Listen! Someone ___ in the next room.',
    opts: ['sing', 'sings', 'is singing', 'sang'], a: 2 },

  // ---- 将来时 ----
  { g: 5, t: 'A', hint: '一般将来时：will + 动词原形，或 be going to + 动词原形',
    q: 'I ___ my grandma tomorrow.',
    opts: ['visit', 'visited', 'will visit', 'visiting'], a: 2 },
  { g: 6, t: 'A', hint: 'be going to + 动词原形，表示计划好的事',
    q: 'We ___ have a picnic this weekend.',
    opts: ['are going to', 'is going to', 'go to', 'went to'], a: 0 },

  // ---- 情态动词 ----
  { g: 4, t: 'A', hint: 'can / must / should 后面一律跟动词原形',
    q: 'He can ___ very well.',
    opts: ['swims', 'swimming', 'swim', 'swam'], a: 2 },
  { g: 5, t: 'B', hint: 'want to + 动词原形',
    q: 'I want ___ home now.',
    opts: ['go', 'to go', 'going', 'went'], a: 1 },

  // ---- 名词复数 ----
  { g: 3, t: 'B', hint: '一般加 s；以 s、x、ch、sh 结尾加 es',
    q: 'There are three ___ in the box.',
    opts: ['box', 'boxs', 'boxes', 'boxies'], a: 2 },
  { g: 4, t: 'A', hint: '辅音字母 + y 结尾，变 y 为 i 再加 es',
    q: 'Two ___ are playing in the room.',
    opts: ['babys', 'babies', 'baby', 'babyes'], a: 1 },
  { g: 4, t: 'B', hint: 'sheep 的复数和单数同形',
    q: 'I can see five ___ on the hill.',
    opts: ['sheeps', 'sheep', 'sheepes', 'a sheep'], a: 1 },

  // ---- 比较级 ----
  { g: 6, t: 'B', hint: '短单词比较级加 er；辅音 + y 结尾变 y 为 i 再加 er',
    q: 'This box is ___ than that one.',
    opts: ['heavy', 'heavier', 'more heavy', 'heaviest'], a: 1 },
  { g: 6, t: 'B', hint: '比较级 + than：A is taller than B',
    q: 'My ruler is ___ than yours.',
    opts: ['long', 'longer', 'longest', 'more long'], a: 1 },
  { g: 6, t: 'B', hint: '多音节词比较级用 more + 原级',
    opts: ['beautiful', 'more beautiful', 'beautifuler', 'most beautiful'],
    q: 'This picture is ___ than that one.', a: 1 },

  // ---- 冠词 ----
  { g: 4, t: 'A', hint: '元音音素开头用 an（an apple, an hour）；辅音开头用 a',
    q: '___ apple a day keeps the doctor away.',
    opts: ['A', 'An', 'The', '/'], a: 1 },
  { g: 4, t: 'B', hint: '元音音素开头用 an',
    q: 'I have ___ orange.',
    opts: ['a', 'an', 'the', '/'], a: 1 },

  // ---- 介词 ----
  { g: 5, t: 'B', hint: 'in + 年/月/季节；on + 具体某天；at + 时刻',
    q: 'My birthday is ___ May.',
    opts: ['in', 'on', 'at', 'for'], a: 0 },
  { g: 5, t: 'B', hint: 'in + 年/月/季节；on + 具体某天；at + 时刻',
    q: 'We have PE ___ Monday.',
    opts: ['in', 'on', 'at', 'for'], a: 1 },
  { g: 4, t: 'A', hint: 'in + 年/月/季节；on + 具体某天；at + 时刻',
    q: 'School starts ___ eight o\'clock.',
    opts: ['in', 'on', 'at', 'for'], a: 2 },

  // ---- 物主代词 ----
  { g: 5, t: 'A', hint: '形容词性物主代词（my/your/his/her）后面必须跟名词',
    q: 'This is ___ book. Her name is on it.',
    opts: ['she', 'her', 'hers', 'she\'s'], a: 1 },

  // ---- 固定搭配 ----
  { g: 6, t: 'A', hint: 'be good at + 名词/动词 ing（擅长）',
    q: 'She is good ___ English.',
    opts: ['in', 'at', 'on', 'for'], a: 1 },
  { g: 6, t: 'B', hint: 'like doing / like to do 都可以，但 like 后面不能直接跟动词原形',
    q: 'I like ___ books before bed.',
    opts: ['read', 'reading', 'reads', 'to reading'], a: 1 }
];

module.exports = { GRAMMAR };
