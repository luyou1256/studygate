'use strict';

// PEP 英语词汇与对话，按年级 + 上下册（A=上册，B=下册）标注
// 词汇为小学阶段常见 PEP 词，仅用于家庭自用

const WORDS = [
  // ===== 三年级上册 =====
  [3, 'A', 'pen', '钢笔'], [3, 'A', 'pencil', '铅笔'], [3, 'A', 'ruler', '尺子'],
  [3, 'A', 'eraser', '橡皮'], [3, 'A', 'crayon', '蜡笔'], [3, 'A', 'book', '书'],
  [3, 'A', 'bag', '书包'], [3, 'A', 'school', '学校'], [3, 'A', 'teacher', '老师'],
  [3, 'A', 'student', '学生'], [3, 'A', 'boy', '男孩'], [3, 'A', 'girl', '女孩'],
  [3, 'A', 'red', '红色'], [3, 'A', 'green', '绿色'], [3, 'A', 'yellow', '黄色'],
  [3, 'A', 'blue', '蓝色'], [3, 'A', 'black', '黑色'], [3, 'A', 'white', '白色'],

  // ===== 三年级下册 =====
  [3, 'B', 'father', '爸爸'], [3, 'B', 'mother', '妈妈'], [3, 'B', 'brother', '哥哥/弟弟'],
  [3, 'B', 'sister', '姐姐/妹妹'], [3, 'B', 'grandmother', '奶奶/外婆'], [3, 'B', 'grandfather', '爷爷/外公'],
  [3, 'B', 'family', '家庭'], [3, 'B', 'man', '男人'], [3, 'B', 'woman', '女人'],
  [3, 'B', 'tall', '高的'], [3, 'B', 'short', '矮的/短的'], [3, 'B', 'fat', '胖的'],
  [3, 'B', 'thin', '瘦的'], [3, 'B', 'big', '大的'], [3, 'B', 'small', '小的'],
  [3, 'B', 'long', '长的'], [3, 'B', 'eye', '眼睛'], [3, 'B', 'ear', '耳朵'],
  [3, 'B', 'nose', '鼻子'], [3, 'B', 'mouth', '嘴'], [3, 'B', 'face', '脸'],

  // ===== 四年级上册 =====
  [4, 'A', 'classroom', '教室'], [4, 'A', 'window', '窗户'], [4, 'A', 'blackboard', '黑板'],
  [4, 'A', 'light', '灯'], [4, 'A', 'picture', '图画'], [4, 'A', 'door', '门'],
  [4, 'A', 'floor', '地板'], [4, 'A', 'computer', '电脑'], [4, 'A', 'wall', '墙'],
  [4, 'A', 'friendly', '友好的'], [4, 'A', 'quiet', '安静的'], [4, 'A', 'hair', '头发'],
  [4, 'A', 'glasses', '眼镜'], [4, 'A', 'shoe', '鞋'], [4, 'A', 'hat', '帽子'],
  [4, 'A', 'Chinese', '语文/中文'], [4, 'A', 'English', '英语'], [4, 'A', 'maths', '数学'],
  [4, 'A', 'music', '音乐'], [4, 'A', 'art', '美术'], [4, 'A', 'PE', '体育'],

  // ===== 四年级下册 =====
  [4, 'B', 'playground', '操场'], [4, 'B', 'garden', '花园'], [4, 'B', 'library', '图书馆'],
  [4, 'B', 'art room', '美术教室'], [4, 'B', 'music room', '音乐教室'], [4, 'B', 'computer room', '计算机房'],
  [4, 'B', 'first floor', '一楼'], [4, 'B', 'second floor', '二楼'], [4, 'B', 'next to', '在……旁边'],
  [4, 'B', 'weather', '天气'], [4, 'B', 'sunny', '晴朗的'], [4, 'B', 'rainy', '下雨的'],
  [4, 'B', 'windy', '有风的'], [4, 'B', 'cloudy', '多云的'], [4, 'B', 'snowy', '下雪的'],
  [4, 'B', 'cold', '冷的'], [4, 'B', 'cool', '凉爽的'], [4, 'B', 'warm', '温暖的'],
  [4, 'B', 'hot', '热的'], [4, 'B', 'tomato', '西红柿'], [4, 'B', 'potato', '土豆'],
  [4, 'B', 'carrot', '胡萝卜'], [4, 'B', 'horse', '马'], [4, 'B', 'cow', '奶牛'],
  [4, 'B', 'sheep', '绵羊'], [4, 'B', 'hen', '母鸡'],

  // ===== 五年级上册 =====
  [5, 'A', 'old', '年老的'], [5, 'A', 'young', '年轻的'], [5, 'A', 'funny', '滑稽的'],
  [5, 'A', 'kind', '和善的'], [5, 'A', 'strict', '严格的'], [5, 'A', 'polite', '有礼貌的'],
  [5, 'A', 'hard-working', '勤奋的'], [5, 'A', 'helpful', '乐于助人的'], [5, 'A', 'clever', '聪明的'],
  [5, 'A', 'shy', '害羞的'], [5, 'A', 'speak', '说'], [5, 'A', 'swim', '游泳'],
  [5, 'A', 'cook', '做饭'], [5, 'A', 'dance', '跳舞'], [5, 'A', 'sing', '唱歌'],
  [5, 'A', 'Monday', '星期一'], [5, 'A', 'Tuesday', '星期二'], [5, 'A', 'Wednesday', '星期三'],
  [5, 'A', 'Thursday', '星期四'], [5, 'A', 'Friday', '星期五'], [5, 'A', 'Saturday', '星期六'],
  [5, 'A', 'Sunday', '星期日'], [5, 'A', 'weekend', '周末'], [5, 'A', 'often', '经常'],

  // ===== 五年级下册 =====
  [5, 'B', 'spring', '春天'], [5, 'B', 'summer', '夏天'], [5, 'B', 'autumn', '秋天'],
  [5, 'B', 'winter', '冬天'], [5, 'B', 'season', '季节'], [5, 'B', 'picnic', '野餐'],
  [5, 'B', 'pick apples', '摘苹果'], [5, 'B', 'make a snowman', '堆雪人'], [5, 'B', 'go swimming', '去游泳'],
  [5, 'B', 'January', '一月'], [5, 'B', 'February', '二月'], [5, 'B', 'March', '三月'],
  [5, 'B', 'April', '四月'], [5, 'B', 'May', '五月'], [5, 'B', 'June', '六月'],
  [5, 'B', 'July', '七月'], [5, 'B', 'August', '八月'], [5, 'B', 'September', '九月'],
  [5, 'B', 'October', '十月'], [5, 'B', 'November', '十一月'], [5, 'B', 'December', '十二月'],
  [5, 'B', 'birthday', '生日'], [5, 'B', 'party', '聚会'], [5, 'B', 'present', '礼物'],

  // ===== 六年级上册 =====
  [6, 'A', 'science', '科学'], [6, 'A', 'museum', '博物馆'], [6, 'A', 'post office', '邮局'],
  [6, 'A', 'bookstore', '书店'], [6, 'A', 'cinema', '电影院'], [6, 'A', 'hospital', '医院'],
  [6, 'A', 'crossing', '十字路口'], [6, 'A', 'turn left', '向左转'], [6, 'A', 'turn right', '向右转'],
  [6, 'A', 'straight', '直的'], [6, 'A', 'restaurant', '餐馆'], [6, 'A', 'street', '街道'],
  [6, 'A', 'follow', '跟随'], [6, 'A', 'between', '在……之间'], [6, 'A', 'dinosaur', '恐龙'],
  [6, 'A', 'metre', '米'], [6, 'A', 'than', '比'], [6, 'A', 'both', '两者都'],
  [6, 'A', 'ago', '以前'], [6, 'A', 'cycling', '骑自行车'], [6, 'A', 'badminton', '羽毛球'],
  [6, 'A', 'gym', '体育馆'], [6, 'A', 'dining hall', '餐厅'], [6, 'A', 'grass', '草'],

  // ===== 六年级下册 =====
  [6, 'B', 'taller', '更高的'], [6, 'B', 'shorter', '更矮的'], [6, 'B', 'stronger', '更强壮的'],
  [6, 'B', 'older', '年龄更大的'], [6, 'B', 'younger', '更年轻的'], [6, 'B', 'bigger', '更大的'],
  [6, 'B', 'heavier', '更重的'], [6, 'B', 'longer', '更长的'], [6, 'B', 'thinner', '更瘦的'],
  [6, 'B', 'smaller', '更小的'], [6, 'B', 'holiday', '假日'], [6, 'B', 'dictionary', '词典'],
  [6, 'B', 'magazine', '杂志'], [6, 'B', 'newspaper', '报纸'], [6, 'B', 'tomorrow', '明天'],
  [6, 'B', 'tonight', '今晚'], [6, 'B', 'went', '去（过去式）'], [6, 'B', 'camp', '营地'],
  [6, 'B', 'hurt', '受伤'], [6, 'B', 'ate', '吃（过去式）'], [6, 'B', 'bought', '买（过去式）']
];

// 对话：选择题；5、6 年级部分做成自由回答（答案是多个可接受写法，用 | 分隔）
const DIALOGUES = [
  { g: 3, t: 'A', q: '— Hello! What\'s your name?\n— ______', opts: ['My name is Amy.', 'I\'m fine.', 'It\'s a pen.', 'Thank you.'], a: 0 },
  { g: 3, t: 'A', q: '— How are you?\n— ______', opts: ['I\'m fine, thank you.', 'My name is Sam.', 'It\'s red.', 'Goodbye.'], a: 0 },
  { g: 3, t: 'A', q: '— What colour is it?\n— ______', opts: ['It\'s blue.', 'It\'s a bag.', 'I\'m nine.', 'Yes, it is.'], a: 0 },

  { g: 3, t: 'B', q: '— Who\'s that woman?\n— ______', opts: ['She\'s my mother.', 'He\'s my father.', 'It\'s a cat.', 'I\'m a girl.'], a: 0 },
  { g: 3, t: 'B', q: '— How many pencils?\n— ______', opts: ['Ten.', 'I\'m ten.', 'They are red.', 'Yes, please.'], a: 0 },
  { g: 3, t: 'B', q: '— Is she your sister?\n— ______', opts: ['Yes, she is.', 'Yes, he is.', 'No, it isn\'t.', 'She is fine.'], a: 0 },

  { g: 4, t: 'A', q: '— What\'s in the classroom?\n— ______', opts: ['Many desks and chairs.', 'It\'s near the door.', 'I like music.', 'Yes, it is.'], a: 0 },
  { g: 4, t: 'A', q: '— Where is my book?\n— ______', opts: ['It\'s on the desk.', 'It\'s a book.', 'I have three.', 'They are blue.'], a: 0 },
  { g: 4, t: 'A', q: '— What\'s your favourite subject?\n— ______', opts: ['English.', 'It\'s Monday.', 'I\'m fine.', 'Yes, I do.'], a: 0 },

  { g: 4, t: 'B', q: '— What\'s the weather like today?\n— ______', opts: ['It\'s sunny.', 'It\'s Monday.', 'It\'s a book.', 'I\'m ten.'], a: 0 },
  { g: 4, t: 'B', q: '— How much is it?\n— ______', opts: ['It\'s ten yuan.', 'It\'s ten years.', 'There are ten.', 'I\'m ten.'], a: 0 },
  { g: 4, t: 'B', q: '— Are these carrots?\n— ______', opts: ['Yes, they are.', 'Yes, it is.', 'No, I don\'t.', 'They are red.'], a: 0 },

  { g: 5, t: 'A', q: '— What\'s he like?\n— ______', opts: ['He is kind and helpful.', 'He likes apples.', 'He is ten.', 'It\'s a boy.'], a: 0 },
  { g: 5, t: 'A', q: '— What do you often do on the weekend?\n— ______', opts: ['I often read books.', 'It\'s Saturday.', 'I\'m fine.', 'Yes, I am.'], a: 0 },
  { g: 5, t: 'A', q: '— What would you like to eat?\n— ______', opts: ['A sandwich, please.', 'It\'s Monday.', 'I\'m hungry.', 'Yes, I do.'], a: 0 },

  { g: 5, t: 'B', q: '— Which season do you like best?\n— ______', opts: ['Autumn.', 'It\'s cold.', 'On Monday.', 'Yes, I do.'], a: 0 },
  { g: 5, t: 'B', q: '— Why do you like summer?\n— ______', opts: ['Because I can swim.', 'It\'s a season.', 'Yes, I like it.', 'In July.'], a: 0 },
  { g: 5, t: 'B', q: '— When is your birthday?\n— ______', opts: ['It\'s in May.', 'It\'s on Monday.', 'I\'m ten.', 'It\'s sunny.'], a: 0 },

  { g: 6, t: 'A', q: '— How can I get to the museum?\n— ______', opts: ['Turn left at the crossing.', 'It\'s a museum.', 'I like it.', 'Yes, please.'], a: 0 },
  { g: 6, t: 'A', q: '— Where is the post office?\n— ______', opts: ['It\'s next to the cinema.', 'It\'s Monday.', 'It\'s ten yuan.', 'I\'m fine.'], a: 0 },

  { g: 6, t: 'B', q: '— How tall are you?\n— ______', opts: ['I\'m 1.5 metres.', 'I\'m ten years old.', 'I\'m fine.', 'It\'s long.'], a: 0 },
  { g: 6, t: 'B', q: '— What did you do last weekend?\n— ______', opts: ['I went camping.', 'I go camping.', 'I will camp.', 'I like camping.'], a: 0 }
];

// 5、6 年级的自由回答题（自己输入）
const DIALOGUE_INPUT = [
  {
    g: 5, t: 'A',
    q: '— What\'s your name?',
    answers: ['my name is|i am|i\'m'],
    hint: '用 My name is ... 或 I\'m ... 回答'
  },
  {
    g: 5, t: 'A',
    q: '— What do you often do on Sundays?',
    answers: ['i often read books|i often play football|i often watch tv|i read books|i play football|i watch tv'],
    hint: 'I often + 动词短语'
  },
  {
    g: 5, t: 'B',
    q: '— Which season do you like best?',
    answers: ['spring|summer|autumn|winter|i like spring|i like summer|i like autumn|i like winter'],
    hint: '直接说季节，或 I like ...'
  },
  {
    g: 6, t: 'A',
    q: '— How do you go to school?',
    answers: ['by bus|by bike|by car|on foot|i go to school by bus|i go to school by bike|i walk to school'],
    hint: 'by bus / by bike / on foot'
  },
  {
    g: 6, t: 'B',
    q: '— How tall are you?',
    answers: ['i am 1.5 metres|i\'m 1.5 metres|1.5 metres'],
    hint: 'I\'m ... metres.'
  }
];

module.exports = { WORDS, DIALOGUES, DIALOGUE_INPUT };
