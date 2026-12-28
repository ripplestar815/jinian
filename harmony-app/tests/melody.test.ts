// 五周方格小乐谱：多行曲目、概率出现、简谱提示与错音回退匹配
import { heatmapNoteDegree } from '../src/lib/instrument.ts';
import {
  MELODY_GAP_MS,
  MELODY_HINT_CHANCE,
  MELODY_SONGS,
  addUnlockedMelody,
  createCustomMelodyId,
  degreeLabel,
  lineFrequencies,
  lineHint,
  linePitchClasses,
  lockedMelodies,
  melodyById,
  melodyDigit,
  melodyFrequencies,
  melodyHint,
  melodyIndexForDate,
  melodyNoteCount,
  melodyPitchClasses,
  parseCustomMelodies,
  parseUnlockedMelodies,
  pickLockedMelody,
  pushMelodyNote,
  shouldShowMelodyHint,
} from '../src/lib/melody.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

const byId = new Map(MELODY_SONGS.map((song) => [song.id, song]));
check('曲目 id 不重复', byId.size, MELODY_SONGS.length);
check('曲目数量为 13', MELODY_SONGS.length, 13);
check(
  '每首都有多行乐谱',
  MELODY_SONGS.every((song) => song.lines.length >= 2 && song.lines.every((line) => line.length > 0)),
  true,
);
check(
  '所有音都在方格音域 C4–F5 内',
  MELODY_SONGS.every((song) => song.lines.every((line) => line.every((d) => d >= 0 && d <= 10))),
  true,
);
check(
  '音级换成简谱 1–7',
  MELODY_SONGS.every((song) => song.lines.every((line) => line.every((d) => melodyDigit(d) >= 1 && melodyDigit(d) <= 7))),
  true,
);
check('高八度 C5 仍是数字 1', melodyDigit(7), 1);
check('右下角 F5 是数字 4', melodyDigit(10), 4);
check('音级标签带八度', [degreeLabel(0), degreeLabel(6), degreeLabel(7), degreeLabel(10)], [
  '1',
  '7',
  '1′',
  '4′',
]);
check('高八度提示带撇号', lineHint([4, 7, 8, 9]), '5 1′ 2′ 3′');
check('按 id 取曲目', melodyById('twinkle')?.title, '小星星');
check('未知 id 返回 null', melodyById('nope'), null);

check('两只老虎暗号', melodyHint(byId.get('two-tigers')!), '1 2 3 1');
check('小星星暗号', melodyHint(byId.get('twinkle')!), '1 1 5 5 6 6 5');
check('欢乐颂暗号', melodyHint(byId.get('ode-to-joy')!), '3 3 4 5 5 4 3 2');
check('伦敦桥暗号', melodyHint(byId.get('london-bridge')!), '5 6 5 4 3 4 5');
check('送别暗号', melodyHint(byId.get('farewell')!), '5 3 5 1′ 6 1′ 5');
check('卡农暗号', melodyHint(byId.get('canon')!), '3′ 2′ 1′ 7 6 5 6 7');
check('肖邦夜曲暗号', melodyHint(byId.get('nocturne')!), '5 3 3 5 4 3 2 1');
check('平安夜暗号', melodyHint(byId.get('silent-night')!), '5 6 5 3 5 6 5 3');
check('茉莉花暗号', melodyHint(byId.get('jasmine')!), '3 2 3 5 6 5 1′ 6');
check('友谊地久天长暗号', melodyHint(byId.get('auld-lang-syne')!), '1 4 4 4 6 5 4 5 6');
check('铃儿响叮当暗号', melodyHint(byId.get('jingle-bells')!), '3 3 3 3 3 3');
check('摇篮曲暗号', melodyHint(byId.get('brahms-lullaby')!), '3 5 5 3 3 5 3 5');
check('后续行提示独立', lineHint(byId.get('two-tigers')!.lines[2]), '3 4 5 3 4 5');

check('两只老虎第一行音名', melodyPitchClasses(byId.get('two-tigers')!), [0, 1, 2, 0]);
check('任意一行音名', linePitchClasses([7, 8, 9, 7]), [0, 1, 2, 0]);
check('同一音不同八度归到同一音名', [0, 7, 14].map((d) => d % 7), [0, 0, 0]);
check('格子斜线同音：C5 等同 C4', heatmapNoteDegree(1, 6) % 7, 0);
check('格子右下角音名 F', heatmapNoteDegree(4, 6) % 7, 3);

const twoTigers = [0, 1, 2, 0];
let buffer: number[] = [];
let matched = false;
for (const note of [0, 1, 2, 0]) {
  const result = pushMelodyNote(buffer, note, twoTigers);
  buffer = result.buffer;
  matched = result.matched;
}
check('按顺序敲对命中', matched, true);
check('命中后清空缓冲', buffer, []);

buffer = [];
const mixedOctaves = [7, 8, 9, 7].map((degree) => degree % 7);
for (const note of mixedOctaves) {
  const result = pushMelodyNote(buffer, note, twoTigers);
  buffer = result.buffer;
  matched = result.matched;
}
check('跨八度敲同一旋律也命中', matched, true);

buffer = [];
let afterWrong = pushMelodyNote(buffer, 0, twoTigers);
check('第一个音进入缓冲', afterWrong.buffer, [0]);
afterWrong = pushMelodyNote(afterWrong.buffer, 1, twoTigers);
check('前两个音保留', afterWrong.buffer, [0, 1]);
afterWrong = pushMelodyNote(afterWrong.buffer, 0, twoTigers);
check('第三个音敲错只保留可重启的后缀', afterWrong.buffer, [0]);
check('敲错不命中', afterWrong.matched, false);
afterWrong = pushMelodyNote(afterWrong.buffer, 1, twoTigers);
afterWrong = pushMelodyNote(afterWrong.buffer, 2, twoTigers);
afterWrong = pushMelodyNote(afterWrong.buffer, 0, twoTigers);
check('错音后重新敲完仍可命中', afterWrong.matched, true);

let stray = pushMelodyNote([], 5, twoTigers);
check('完全不相关的音直接清空', stray.buffer, []);
check('高音目标不把中音当命中', pushMelodyNote([], 0, [7, 8]).matched, false);
check('空目标不命中', pushMelodyNote([0], 0, []).matched, false);
check('超时阈值是正数', MELODY_GAP_MS > 0, true);

const twinkle = melodyPitchClasses(byId.get('twinkle')!);
let twinkleBuffer: number[] = [];
let twinkleMatched = false;
for (const note of [...twinkle, ...twinkle]) {
  const result = pushMelodyNote(twinkleBuffer, note, twinkle);
  twinkleBuffer = result.buffer;
  twinkleMatched = twinkleMatched || result.matched;
}
check('重复开头的旋律可连续命中', twinkleMatched, true);

check('小乐谱出现概率为 10%', MELODY_HINT_CHANCE, 0.1);
check('概率下界命中', shouldShowMelodyHint(0), true);
check('概率内命中', shouldShowMelodyHint(0.09), true);
check('概率边界不命中', shouldShowMelodyHint(0.1), false);
check('高随机值不命中', shouldShowMelodyHint(0.99), false);
check('非法随机值不命中', shouldShowMelodyHint(Number.NaN), false);
check('可自定义概率', [shouldShowMelodyHint(0.1, 0.2), shouldShowMelodyHint(0.2, 0.2)], [true, false]);
check('非法概率回落默认', [shouldShowMelodyHint(0.05, Number.NaN), shouldShowMelodyHint(0.2, Number.NaN)], [
  true,
  false,
]);

check(
  '未解锁曲目过滤已解锁',
  lockedMelodies(['two-tigers', 'twinkle']).map((song) => song.id),
  [
    'ode-to-joy',
    'london-bridge',
    'mary-lamb',
    'farewell',
    'canon',
    'nocturne',
    'silent-night',
    'jasmine',
    'auld-lang-syne',
    'jingle-bells',
    'brahms-lullaby',
  ],
);
check('全部解锁后没有可随机曲目', lockedMelodies(MELODY_SONGS.map((song) => song.id)), []);

check('两只老虎多行音符总数', melodyNoteCount(byId.get('two-tigers')!), 23);
check('首次解锁回放比暗号更长', melodyFrequencies(byId.get('two-tigers')!).length > 4, true);
check('首次解锁回放包含整首所有行', melodyFrequencies(byId.get('two-tigers')!).length, 23);
check('单行音高数量正确', lineFrequencies([0, 1, 2, 0]).length, 4);
check('回放从 C4 开始', Number(melodyFrequencies(byId.get('two-tigers')!)[0].toFixed(2)), 261.63);
check('送别的高音 1 是 C5', Number(melodyFrequencies(byId.get('farewell')!)[3].toFixed(2)), 523.25);

check('曲目日期索引稳定', melodyIndexForDate('2026-12-26'), melodyIndexForDate('2026-12-26'));
check('曲目日期索引在范围内', melodyIndexForDate('2026-12-26') < MELODY_SONGS.length, true);
check('曲目日期索引不越界', melodyIndexForDate('2026-12-26', 1), 0);
check('曲目数为 0 时回落 0', melodyIndexForDate('2026-12-26', 0), 0);

check('未解锁记录为空', parseUnlockedMelodies(null), []);
check('损坏的解锁记录忽略', parseUnlockedMelodies('{oops'), []);
check('非数组解锁记录忽略', parseUnlockedMelodies('{"id":"twinkle"}'), []);
check('过滤未知曲目并去重', parseUnlockedMelodies('["two-tigers","nope","two-tigers","twinkle"]'), [
  'two-tigers',
  'twinkle',
]);
check('解锁新曲目', addUnlockedMelody(['two-tigers'], 'twinkle'), ['two-tigers', 'twinkle']);
check('重复解锁不重复追加', addUnlockedMelody(['two-tigers'], 'two-tigers'), ['two-tigers']);
check('未知曲目不解锁', addUnlockedMelody(['two-tigers'], 'nope'), ['two-tigers']);
check(
  '全部解锁后没有可随机解锁曲目',
  pickLockedMelody(MELODY_SONGS.map((song) => song.id), 0.3),
  null,
);
check(
  '从尚未解锁曲目里随机挑一首',
  [
    pickLockedMelody([], 0)?.id,
    pickLockedMelody([], 1)?.id,
    pickLockedMelody(
      MELODY_SONGS.filter((song) => song.id !== 'twinkle').map((song) => song.id),
      0.9,
    )?.id,
    pickLockedMelody([], Number.NaN)?.id,
  ],
  ['two-tigers', 'brahms-lullaby', 'twinkle', 'two-tigers'],
);
check('已解锁曲目不会被挑中', pickLockedMelody(['two-tigers'], 0)?.id, 'twinkle');

const customId = createCustomMelodyId();
check('自建乐谱 id 带 custom 前缀', customId.startsWith('custom-'), true);
check('自建乐谱空数据为空', parseCustomMelodies(null), []);
check('自建乐谱坏 JSON 忽略', parseCustomMelodies('{oops'), []);
check('自建乐谱非数组忽略', parseCustomMelodies('{"id":"custom-1"}'), []);
check(
  '解析自建多行乐谱并清洗',
  parseCustomMelodies(
    JSON.stringify([
      { id: 'custom-1', title: '  我的小调  ', lines: [[0, 2, 4], [7, 9]] },
      { id: 'preset-lookalike', title: '不能用', lines: [[0]] },
      { id: 'custom-2', title: '   ', lines: [[0]] },
      { id: 'custom-3', title: '空行', lines: [[], [0, 99, 1.5, 3]] },
      { id: 'custom-1', title: '重复 id', lines: [[0]] },
      { id: 'custom-4', title: '坏行也被忽略', lines: 'nope' },
    ]),
  ),
  [
    { id: 'custom-1', title: '我的小调', lines: [[0, 2, 4], [7, 9]] },
    { id: 'custom-3', title: '空行', lines: [[0, 3]] },
  ],
);
const customSongs = [
  { id: 'custom-1', title: '我的小调', lines: [[0, 2, 4], [7, 9]] },
];
check('按 id 找自建乐谱', melodyById('custom-1', customSongs)?.title, '我的小调');
check('自建乐谱提示取第一行', melodyHint(customSongs[0]), '1 3 5');
check('未知 id 在自建列表里也返回 null', melodyById('custom-x', customSongs), null);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
