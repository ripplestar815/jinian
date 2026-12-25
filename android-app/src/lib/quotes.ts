export interface Quote {
  text: string;
  /** 出处：书名 / 作者 */
  source: string;
  /** 英文语料按英文原文展示 */
  lang?: 'zh' | 'en';
}

/**
 * 沉浸专注引语的本地语料，全部离线。
 * 现代作品只取一两句短引用并标出处；若审核对版权有异议，替换本文件即可。
 */
export const QUOTES: Quote[] = [
  // 中国古典：向上、笃行、开阔
  { text: '长风破浪会有时，直挂云帆济沧海。', source: '李白《行路难》' },
  { text: '山重水复疑无路，柳暗花明又一村。', source: '陆游《游山西村》' },
  { text: '莫听穿林打叶声，何妨吟啸且徐行。', source: '苏轼《定风波》' },
  { text: '竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。', source: '苏轼《定风波》' },
  { text: '会当凌绝顶，一览众山小。', source: '杜甫《望岳》' },
  { text: '千磨万击还坚劲，任尔东西南北风。', source: '郑燮《竹石》' },
  { text: '沉舟侧畔千帆过，病树前头万木春。', source: '刘禹锡《酬乐天扬州初逢席上见赠》' },
  { text: '天生我材必有用，千金散尽还复来。', source: '李白《将进酒》' },
  { text: '欲穷千里目，更上一层楼。', source: '王之涣《登鹳雀楼》' },
  { text: '路漫漫其修远兮，吾将上下而求索。', source: '屈原《离骚》' },
  { text: '天行健，君子以自强不息。', source: '《周易》' },
  { text: '不积跬步，无以至千里。', source: '荀子《劝学》' },
  { text: '锲而不舍，金石可镂。', source: '荀子《劝学》' },
  { text: '博观而约取，厚积而薄发。', source: '苏轼《稼说送张琥》' },
  { text: '纸上得来终觉浅，绝知此事要躬行。', source: '陆游《冬夜读书示子聿》' },
  { text: '苔花如米小，也学牡丹开。', source: '袁枚《苔》' },
  { text: '谁道人生无再少？门前流水尚能西！', source: '苏轼《浣溪沙》' },
  { text: '一点浩然气，千里快哉风。', source: '苏轼《水调歌头》' },
  { text: '此心安处是吾乡。', source: '苏轼《定风波》' },
  { text: '行到水穷处，坐看云起时。', source: '王维《终南别业》' },
  { text: '采菊东篱下，悠然见南山。', source: '陶渊明《饮酒》' },
  { text: '人间有味是清欢。', source: '苏轼《浣溪沙》' },
  { text: '莫愁前路无知己，天下谁人不识君。', source: '高适《别董大》' },
  { text: '海内存知己，天涯若比邻。', source: '王勃《送杜少府之任蜀州》' },

  // 英文名著：保持英文原文
  { text: 'The best way out is always through.', source: 'Robert Frost', lang: 'en' },
  { text: 'To strive, to seek, to find, and not to yield.', source: 'Alfred, Lord Tennyson', lang: 'en' },
  { text: 'Hope is the thing with feathers that perches in the soul.', source: 'Emily Dickinson', lang: 'en' },
  {
    text: 'Keep your face always toward the sunshine—and shadows will fall behind you.',
    source: 'Walt Whitman',
    lang: 'en',
  },
  {
    text: 'We are all in the gutter, but some of us are looking at the stars.',
    source: 'Oscar Wilde',
    lang: 'en',
  },
  {
    text: 'It is never too late to be what you might have been.',
    source: 'George Eliot',
    lang: 'en',
  },
  {
    text: 'Nothing great was ever achieved without enthusiasm.',
    source: 'Ralph Waldo Emerson',
    lang: 'en',
  },
  {
    text: 'Write it on your heart that every day is the best day in the year.',
    source: 'Ralph Waldo Emerson',
    lang: 'en',
  },
  {
    text: 'Do what you can, with what you have, where you are.',
    source: 'Theodore Roosevelt',
    lang: 'en',
  },
  {
    text: 'The future belongs to those who believe in the beauty of their dreams.',
    source: 'Eleanor Roosevelt',
    lang: 'en',
  },
  { text: 'After all, tomorrow is another day.', source: 'Margaret Mitchell', lang: 'en' },
  { text: 'A man can be destroyed but not defeated.', source: 'Ernest Hemingway', lang: 'en' },
  {
    text: 'The world breaks everyone, and afterward, many are strong at the broken places.',
    source: 'Ernest Hemingway',
    lang: 'en',
  },
  {
    text: 'I went to the woods because I wished to live deliberately.',
    source: 'Henry David Thoreau',
    lang: 'en',
  },
  {
    text: 'If a man does not keep pace with his companions, perhaps it is because he hears a different drummer.',
    source: 'Henry David Thoreau',
    lang: 'en',
  },
  { text: 'No man is an island, entire of itself.', source: 'John Donne', lang: 'en' },
  { text: "What's past is prologue.", source: 'William Shakespeare', lang: 'en' },
  { text: 'Love all, trust a few, do wrong to none.', source: 'William Shakespeare', lang: 'en' },
  { text: 'If Winter comes, can Spring be far behind?', source: 'Percy Bysshe Shelley', lang: 'en' },
  {
    text: 'If you shed tears when you miss the sun, you also miss the stars.',
    source: 'Rabindranath Tagore',
    lang: 'en',
  },
  {
    text: 'Let life be beautiful like summer flowers and death like autumn leaves.',
    source: 'Rabindranath Tagore',
    lang: 'en',
  },
  {
    text: 'I leave no trace of wings in the air, but I am glad I have had my flight.',
    source: 'Rabindranath Tagore',
    lang: 'en',
  },
  { text: 'This too shall pass.', source: 'Persian proverb', lang: 'en' },
  { text: 'The darkest hour is just before the dawn.', source: 'English proverb', lang: 'en' },
  { text: 'Keep calm and carry on.', source: 'British wartime poster', lang: 'en' },

  // 中文现代：温和、坚定
  { text: '生活不能等待别人来安排，要自己去争取和奋斗。', source: '路遥《平凡的世界》' },
  { text: '即使没有月亮，心中也是一片皎洁。', source: '路遥《平凡的世界》' },
  { text: '其实地上本没有路，走的人多了，也便成了路。', source: '鲁迅《故乡》' },
  { text: '无穷的远方，无数的人们，都和我有关。', source: '鲁迅《这也是生活》' },
  { text: '愿中国青年都摆脱冷气，只是向上走。', source: '鲁迅《热风》' },
  { text: '人最宝贵的是生命，生命对人来说只有一次。', source: '奥斯特洛夫斯基《钢铁是怎样炼成的》' },
  {
    text: '所有的大人都曾经是小孩，虽然，只有少数的人记得。',
    source: '圣埃克苏佩里《小王子》',
  },
  { text: '真正重要的东西，用眼睛是看不见的。', source: '圣埃克苏佩里《小王子》' },
  { text: '心之所向，素履以往；生如逆旅，一苇以航。', source: '七堇年《尘曲》' },
  {
    text: '世界上只有一种真正的英雄主义，那就是在认清生活的真相后依然热爱生活。',
    source: '罗曼·罗兰《米开朗基罗传》',
  },
  { text: '黑夜给了我黑色的眼睛，我却用它寻找光明。', source: '顾城《一代人》' },
  { text: '面朝大海，春暖花开。', source: '海子《面朝大海，春暖花开》' },
  { text: '朋友，坚定地相信未来吧。', source: '食指《相信未来》' },
];

/** 随机取下一句，避免和当前这句重复 */
export function pickQuoteIndex(current: number, random: () => number = Math.random): number {
  if (QUOTES.length <= 1) return 0;
  const next = Math.floor(random() * (QUOTES.length - 1));
  return next >= current ? next + 1 : next;
}
