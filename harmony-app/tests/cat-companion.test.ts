// 小猫专注陪伴挂件：状态机、三边吸附几何、本地持久化、专注计数与本地 WAV 音效
import {
  CAT_BORED_AFTER_MS,
  CAT_BOTTOM_SNAP_PX,
  CAT_BOTTOM_SNAP_RATIO,
  CAT_DAZE_AFTER_MS,
  CAT_GREETING_MS,
  CAT_PARTY_MILESTONE,
  CAT_PET_STREAK_MS,
  CAT_REST_CYCLE_MS,
  CAT_SLEEP_AFTER_MS,
  CAT_TIMER_IDLE_MS,
  accessoriesForFocusCount,
  catArmTimer,
  catAsk,
  catBored,
  catCheerEnd,
  catCheerStart,
  catCloseQuestion,
  catCompanionSnapshot,
  catDaze,
  catDragEnd,
  catDragStart,
  catDrop,
  catFocusLeave,
  catFocusPause,
  catFocusProgress,
  catFocusStart,
  catFocusStop,
  catGreeting,
  catGreetingEnd,
  catLeftForXRatio,
  catMelodyEnd,
  catMelodyStart,
  catPartyEnd,
  catPartyStart,
  catPetEnd,
  catRestEnd,
  catRestPause,
  catRestProgress,
  catRestStart,
  catShy,
  catSleep,
  catTap,
  catTimerAbandon,
  catTopForYRatio,
  catWake,
  catWhackEnd,
  catWhackResult,
  catWhackStart,
  catXRatioForLeft,
  catYRatioForTop,
  clampCatLeft,
  clampCatTop,
  clampCatXRatio,
  clampCatYRatio,
  focusCompanionState,
  isCatCelebrating,
  isCatPartyMilestone,
  isNightHour,
  nextCatState,
  normalizeCatCompanion,
  parseCatCompanion,
  readCatCompanion,
  recordCatFocusComplete,
  restCompanionState,
  setCatDock,
  setCatEdge,
  setCatEnabled,
  setCatSoundEnabled,
  setCatXRatio,
  setCatYRatio,
  snapCatEdge,
  snapCatSide,
  toggleCatSound,
} from '../src/lib/cat-companion.ts';
import {
  CAT_SOUND_COOLDOWN_MS,
  CAT_SOUND_FILES,
  CAT_SOUND_URLS,
  CAT_SOUND_VOLUME,
  playCatChirp,
  playCatMeow,
  playCatPickup,
  resetCatSoundState,
  unlockCatAudio,
} from '../src/lib/cat-sound.ts';
import {
  completeFocusSession,
  readFocusHistory,
  recordFocusSession,
} from '../src/lib/focus.ts';

let failed = 0;

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key) =>
          Object.prototype.hasOwnProperty.call(right, key) && deepEqual(left[key], right[key]),
      )
    );
  }
  return false;
}

function check(name: string, actual: unknown, expected: unknown) {
  const ok = deepEqual(actual, expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

function defaultData() {
  return {
    enabled: true,
    edge: 'right',
    yRatio: 1,
    xRatio: 0.5,
    catSoundEnabled: false,
    focusCount: 0,
    unlockedAccessories: [],
  };
}

const store = new Map<string, string>();
const storageStub = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => {
    store.clear();
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: storageStub,
});

// ---- 纯状态机 ----
check('轻点切到摸头', nextCatState('peek-side', 'tap'), 'pet');
check('连点第二下切计时牌', nextCatState('pet', 'double-tap'), 'timer');
check('连续单点切害羞', nextCatState('pet', 'pet-streak'), 'shy');
check('害羞结束回落停靠待机', nextCatState('shy', 'pet-end'), 'peek-side');
check('长按切问号', nextCatState('peek-side', 'long-press'), 'question');
check('摸头结束回落停靠待机', nextCatState('pet', 'pet-end'), 'peek-side');
check('摸头结束不误伤其他表情', nextCatState('focus', 'pet-end'), 'focus');
check('放弃计时回到停靠待机', nextCatState('timer', 'timer-abandon'), 'peek-side');
check('关菜单离开问号', nextCatState('question', 'menu-close'), 'peek-side');
check('开始拖动切 drag', nextCatState('peek-side', 'drag-start'), 'drag');
check('松手离开 drag 回停靠待机', nextCatState('drag', 'drag-end'), 'peek-side');
check('非拖动状态忽略 drag-end', nextCatState('focus', 'drag-end'), 'focus');
check('专注开始切 focus', nextCatState('peek-side', 'focus-start'), 'focus');
check('专注中暂停切计时牌', nextCatState('focus', 'focus-pause'), 'timer');
check('专注轮换形态暂停也切计时牌', nextCatState('read', 'focus-pause'), 'timer');
check('摇旗时暂停也切计时牌', nextCatState('flag', 'focus-pause'), 'timer');
check('非专注态暂停不变', nextCatState('peek-side', 'focus-pause'), 'peek-side');
check('专注完成先送花', nextCatState('focus', 'focus-complete'), 'flower');
check('开始休息切热茶', nextCatState('focus', 'rest-start'), 'tea');
check('休息中已有 cheer 不被打断', nextCatState('cheer', 'rest-start'), 'cheer');
check('休息结束收起计时牌 / 茶 / 番茄，保留 cheer', [
  nextCatState('timer', 'rest-end'),
  nextCatState('tea', 'rest-end'),
  nextCatState('eat', 'rest-end'),
  nextCatState('cheer', 'rest-end'),
], ['peek-side', 'peek-side', 'peek-side', 'cheer']);
check('开始休息保留正在播放的派对', nextCatState('party', 'rest-start'), 'party');
check('里程碑到点切 party', nextCatState('cheer', 'party-start'), 'party');
check('派对结束回落停靠待机', nextCatState('party', 'party-end'), 'peek-side');
check('停靠闲置先进入无聊', nextCatState('peek-side', 'bored'), 'bored');
check('idle 闲置也先进入无聊', nextCatState('idle', 'bored'), 'bored');
check('专注中不会被闲置切到无聊', nextCatState('focus', 'bored'), 'focus');
check('无聊之后仰躺放空', nextCatState('bored', 'daze'), 'daze');
check('停靠闲置超时打盹', nextCatState('peek-side', 'idle-timeout'), 'sleep');
check('idle 闲置也能打盹', nextCatState('idle', 'idle-timeout'), 'sleep');
check('无聊 / 放空也能到点打盹', [
  nextCatState('bored', 'idle-timeout'),
  nextCatState('daze', 'idle-timeout'),
], ['sleep', 'sleep']);
check('打盹时不会被闲置事件重置', nextCatState('sleep', 'idle-timeout'), 'sleep');
check('专注中不因闲置打盹', nextCatState('focus', 'idle-timeout'), 'focus');
check('叫醒回到停靠待机', nextCatState('sleep', 'wake'), 'peek-side');
check('小被子打盹也能叫醒', nextCatState('blanket', 'wake'), 'peek-side');
check('打盹时轻点直接摸头', nextCatState('sleep', 'tap'), 'pet');
check('打地鼠 / 演奏进入对应表情', [
  nextCatState('peek-side', 'whack-start'),
  nextCatState('peek-side', 'melody-start'),
], ['whack', 'melody']);
check('结束打地鼠 / 演奏回落停靠', [
  nextCatState('whack', 'whack-end'),
  nextCatState('victory', 'whack-end'),
  nextCatState('melody', 'melody-end'),
], ['peek-side', 'peek-side', 'peek-side']);

check(
  '专注中每 60 秒轮换 focus/read/typing/garden/hero 并按 55s+5s 摇旗',
  [
    focusCompanionState(0),
    focusCompanionState(54999),
    focusCompanionState(55000),
    focusCompanionState(59999),
    focusCompanionState(60000),
    focusCompanionState(115000),
    focusCompanionState(120000),
    focusCompanionState(180000),
    focusCompanionState(240000),
    focusCompanionState(300000),
    focusCompanionState(-100),
    focusCompanionState(Number.NaN),
  ],
  ['focus', 'focus', 'flag', 'flag', 'read', 'flag', 'typing', 'garden', 'hero', 'focus', 'focus', 'focus'],
);
check(
  '休息每 20 秒在热茶 / 吃番茄间轮换',
  [
    restCompanionState(0),
    restCompanionState(19999),
    restCompanionState(20000),
    restCompanionState(39999),
    restCompanionState(40000),
  ],
  ['tea', 'tea', 'eat', 'eat', 'tea'],
);
check('夜间时段 22:00–06:00 判定', [
  isNightHour(21),
  isNightHour(22),
  isNightHour(0),
  isNightHour(5),
  isNightHour(6),
  isNightHour(Number.NaN),
], [false, true, true, true, false, false]);
check('问候 / 连点 / 休息轮换时长', [
  CAT_GREETING_MS,
  CAT_PET_STREAK_MS,
  CAT_REST_CYCLE_MS,
], [2200, 2500, 20000]);
check('闲置阶段与计时牌回落时长', [
  CAT_BORED_AFTER_MS,
  CAT_DAZE_AFTER_MS,
  CAT_SLEEP_AFTER_MS,
  CAT_TIMER_IDLE_MS,
], [18000, 38000, 60000, 10000]);

// ---- 拖动吸附几何（纯函数）：左 / 右 / 底三边 ----
check(
  'yRatio 边界钳制与非法值回退',
  [
    clampCatYRatio(-1),
    clampCatYRatio(0),
    clampCatYRatio(0.35),
    clampCatYRatio(1),
    clampCatYRatio(2),
    clampCatYRatio(Number.NaN),
    clampCatYRatio('0.5'),
    clampCatYRatio(undefined),
  ],
  [0, 0, 0.35, 1, 1, 1, 1, 1],
);
check(
  'xRatio 边界钳制与非法值回退（默认居中 0.5）',
  [
    clampCatXRatio(-1),
    clampCatXRatio(0),
    clampCatXRatio(0.35),
    clampCatXRatio(1),
    clampCatXRatio(2),
    clampCatXRatio(Number.NaN),
    clampCatXRatio('0.5'),
    clampCatXRatio(undefined),
  ],
  [0, 0, 0.35, 1, 1, 0.5, 0.5, 0.5],
);
check(
  '左右半边吸附判定（中线归右）',
  [
    snapCatSide(100, 390),
    snapCatSide(194.9, 390),
    snapCatSide(195, 390),
    snapCatSide(300, 390),
    snapCatSide(10, 0),
  ],
  ['left', 'left', 'right', 'right', 'right'],
);
check(
  '底部吸附距离阈值与底部 20% 区域',
  [
    CAT_BOTTOM_SNAP_PX,
    CAT_BOTTOM_SNAP_RATIO,
    snapCatEdge({ centerX: 100, centerY: 500, appWidth: 400, appHeight: 1000, bottomLimit: 589 }),
    snapCatEdge({ centerX: 100, centerY: 499, appWidth: 400, appHeight: 1000, bottomLimit: 589 }),
    snapCatEdge({ centerX: 100, centerY: 500, appWidth: 400, appHeight: 1000, bottomLimit: 590 }),
    snapCatEdge({ centerX: 300, centerY: 498, appWidth: 400, appHeight: 1000, bottomLimit: 589 }),
    snapCatEdge({ centerX: 300, centerY: 801, appWidth: 400, appHeight: 1000, bottomLimit: 1000 }),
    snapCatEdge({ centerX: 100, centerY: 800, appWidth: 400, appHeight: 1000, bottomLimit: 1000 }),
    snapCatEdge({ centerX: 100, centerY: 400, appWidth: 400, appHeight: 1000, bottomLimit: 1000 }),
    snapCatEdge({ centerX: 100, centerY: 500, appWidth: 0, appHeight: 1000, bottomLimit: 589 }),
  ],
  [90, 0.2, 'bottom', 'bottom', 'bottom', 'right', 'bottom', 'bottom', 'left', 'right'],
);
check(
  '纵向位置钳制在安全区轨道内',
  [
    clampCatTop(-50, 20, 300),
    clampCatTop(20, 20, 300),
    clampCatTop(160, 20, 300),
    clampCatTop(300, 20, 300),
    clampCatTop(999, 20, 300),
    clampCatTop(50, 300, 20),
  ],
  [20, 20, 160, 300, 300, 50],
);
check(
  'yRatio 与像素轨道互相换算',
  [
    catTopForYRatio(0, 20, 300),
    catTopForYRatio(0.5, 20, 300),
    catTopForYRatio(1, 20, 300),
    catTopForYRatio(2, 20, 300),
    catYRatioForTop(20, 20, 300),
    catYRatioForTop(160, 20, 300),
    catYRatioForTop(300, 20, 300),
    catYRatioForTop(-100, 20, 300),
    catYRatioForTop(999, 20, 300),
    catYRatioForTop(120, 120, 120),
  ],
  [20, 160, 300, 300, 0, 0.5, 1, 0, 1, 0],
);
check(
  '底部横向位置钳制与 xRatio 换算',
  [
    clampCatLeft(-50, 100, 900),
    clampCatLeft(100, 100, 900),
    clampCatLeft(500, 100, 900),
    clampCatLeft(900, 100, 900),
    clampCatLeft(1200, 100, 900),
    clampCatLeft(500, 900, 100),
    catLeftForXRatio(0, 100, 900),
    catLeftForXRatio(0.5, 100, 900),
    catLeftForXRatio(1, 100, 900),
    catLeftForXRatio(2, 100, 900),
    catXRatioForLeft(100, 100, 900),
    catXRatioForLeft(500, 100, 900),
    catXRatioForLeft(900, 100, 900),
    catXRatioForLeft(-100, 100, 900),
    catXRatioForLeft(1200, 100, 900),
    catXRatioForLeft(120, 120, 120),
  ],
  [100, 100, 500, 900, 900, 500, 100, 500, 900, 900, 0, 0.5, 1, 0, 1, 0],
);

// ---- 解析与持久化 ----
check('无存档时的默认值', parseCatCompanion(null), defaultData());
check('坏 JSON 回退默认值', parseCatCompanion('not json'), defaultData());
check(
  '旧版 side 存档迁移到 edge 并补齐 xRatio / 音效默认值',
  parseCatCompanion(
    JSON.stringify({ enabled: false, side: 'left', focusCount: 2, unlockedAccessories: [] }),
  ),
  {
    ...defaultData(),
    enabled: false,
    edge: 'left',
    focusCount: 2,
  },
);
check(
  '旧版 side=right 迁移为 edge=right',
  parseCatCompanion(JSON.stringify({ side: 'right' })).edge,
  'right',
);
check(
  '新 edge 非法时回退到旧 side 而不直接丢停靠边',
  parseCatCompanion(JSON.stringify({ edge: 'top', side: 'left' })).edge,
  'left',
);
check(
  '坏字段归一化并过滤无效配饰',
  parseCatCompanion(
    JSON.stringify({
      enabled: 'yes',
      edge: 'top',
      yRatio: '0.5',
      xRatio: '0.5',
      catSoundEnabled: 'yes',
      focusCount: -3.8,
      unlockedAccessories: ['hat', 'party', 7],
    }),
  ),
  { ...defaultData(), unlockedAccessories: ['party'] },
);
check(
  'bottom 停靠的 xRatio 超界钳制并保留其他字段',
  parseCatCompanion(
    JSON.stringify({
      yRatio: 0.4,
      xRatio: 3.2,
      catSoundEnabled: false,
      edge: 'bottom',
      side: 'left',
    }),
  ),
  { ...defaultData(), edge: 'bottom', yRatio: 0.4, xRatio: 1, catSoundEnabled: false },
);
check(
  '负数 xRatio 钳制到 0',
  normalizeCatCompanion({ edge: 'bottom', xRatio: -0.4 }).xRatio,
  0,
);
check(
  '达到阈值时即使存档缺配饰也会补解锁',
  parseCatCompanion(JSON.stringify({ enabled: false, side: 'left', focusCount: 5.9 })),
  {
    ...defaultData(),
    enabled: false,
    edge: 'left',
    focusCount: 5,
    unlockedAccessories: ['party'],
  },
);
check('非法入参归一化为默认', normalizeCatCompanion(null), defaultData());
check(
  '里程碑阈值与解锁函数',
  [
    accessoriesForFocusCount(0),
    accessoriesForFocusCount(CAT_PARTY_MILESTONE - 1),
    accessoriesForFocusCount(CAT_PARTY_MILESTONE),
    isCatPartyMilestone(0),
    isCatPartyMilestone(CAT_PARTY_MILESTONE),
    isCatPartyMilestone(CAT_PARTY_MILESTONE + 1),
  ],
  [[], [], ['party'], false, true, false],
);

store.clear();
check('初始读取默认数据', readCatCompanion(), defaultData());
check('新装默认关闭小猫音效', readCatCompanion().catSoundEnabled, false);
setCatEdge('left');
check('停靠边持久化到 left', [readCatCompanion().edge, store.has('quick-do-cat-companion')], [
  'left',
  true,
]);
setCatEdge('bottom');
check('停靠边可持久化到 bottom', JSON.parse(store.get('quick-do-cat-companion') ?? '{}').edge, 'bottom');
setCatYRatio(0.35);
check('yRatio 持久化', JSON.parse(store.get('quick-do-cat-companion') ?? '{}').yRatio, 0.35);
setCatYRatio(-2);
check('yRatio 写入前钳制下界', readCatCompanion().yRatio, 0);
setCatYRatio(9);
check('yRatio 写入前钳制上界', readCatCompanion().yRatio, 1);
setCatYRatio(0.35);
setCatXRatio(0.7);
check('xRatio 持久化', JSON.parse(store.get('quick-do-cat-companion') ?? '{}').xRatio, 0.7);
setCatXRatio(-2);
check('xRatio 写入前钳制下界', readCatCompanion().xRatio, 0);
setCatXRatio(9);
check('xRatio 写入前钳制上界', readCatCompanion().xRatio, 1);
setCatDock('bottom', 0.62);
check('bottom 停靠保存 edge + xRatio 且不覆盖 yRatio', [
  readCatCompanion().edge,
  readCatCompanion().xRatio,
  readCatCompanion().yRatio,
], ['bottom', 0.62, 0.35]);
setCatDock('left', 0.25);
check('回左右停靠保存 edge + yRatio 且保留 xRatio', [
  readCatCompanion().edge,
  readCatCompanion().yRatio,
  readCatCompanion().xRatio,
], ['left', 0.25, 0.62]);
setCatSoundEnabled(false);
check('互动音效关闭持久化', [
  readCatCompanion().catSoundEnabled,
  JSON.parse(store.get('quick-do-cat-companion') ?? '{}').catSoundEnabled,
], [false, false]);
check('音效开关切换返回新状态', toggleCatSound(), true);
check('音效开启刷新落盘', readCatCompanion().catSoundEnabled, true);
setCatEnabled(false);
check('隐藏开关落盘', readCatCompanion().enabled, false);
setCatEnabled(true);
check('重新显示后落盘', readCatCompanion().enabled, true);

// ---- 运行时状态与专注联动 ----
store.clear();
catFocusStop();
check('初始运行时状态为停靠探头', catCompanionSnapshot().state, 'peek-side');
catDragStart();
check('开始拖动进入 drag 状态', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动回到停靠待机且不写位置', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().yRatio,
  readCatCompanion().xRatio,
], ['peek-side', 'right', 1, 0.5]);
catDragStart();
catDrop('left', 0.48);
check('松手到左边保存 edge + yRatio 并回到停靠待机', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().yRatio,
  readCatCompanion().xRatio,
], ['peek-side', 'left', 0.48, 0.5]);
catDragStart();
catDrop('bottom', 0.73);
check('松手到底边保存 edge + xRatio 并保留 yRatio', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().xRatio,
  readCatCompanion().yRatio,
], ['peek-side', 'bottom', 0.73, 0.48]);
catDragStart();
catDrop('bottom', 2);
check('底边松手 xRatio 越界被钳制', [
  readCatCompanion().edge,
  readCatCompanion().xRatio,
], ['bottom', 1]);
catDragStart();
catDrop('right', 2);
check('左右松手 yRatio 越界被钳制且 edge 切回 right', [
  readCatCompanion().edge,
  readCatCompanion().yRatio,
  readCatCompanion().xRatio,
], ['right', 1, 1]);

catGreeting();
check('打开问候先伸懒腰', catCompanionSnapshot().state, 'stretch');
catGreetingEnd();
check('问候结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catTap();
check('轻点进入摸头', catCompanionSnapshot().state, 'pet');
catShy();
check('连续单点进入害羞捂脸', catCompanionSnapshot().state, 'shy');
catPetEnd();
check('害羞结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catTap();
check('再次轻点仍先摸头', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('摸头结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catArmTimer();
check('双击进入计时牌', catCompanionSnapshot().state, 'timer');
catTimerAbandon();
check('放弃计时回停靠待机', catCompanionSnapshot().state, 'peek-side');
catAsk();
check('长按进入问号', catCompanionSnapshot().state, 'question');
catCloseQuestion();
check('关闭菜单回停靠待机', catCompanionSnapshot().state, 'peek-side');
catSleep();
check('停靠闲置打盹', catCompanionSnapshot().state, 'sleep');
catWake();
check('叫醒回停靠待机', catCompanionSnapshot().state, 'peek-side');
catSleep(true);
check('夜间或深色主题打盹盖小被子', catCompanionSnapshot().state, 'blanket');
catWake();
check('被子打盹叫醒回停靠待机', catCompanionSnapshot().state, 'peek-side');
catGreeting();
catFocusStart();
check('专注进行中不被问候覆盖', catCompanionSnapshot().state, 'focus');
catFocusStop();
check('停止专注后回停靠待机', catCompanionSnapshot().state, 'peek-side');
catBored();
check('闲置先进入无聊状态', catCompanionSnapshot().state, 'bored');
catDaze();
check('继续闲置仰躺放空', catCompanionSnapshot().state, 'daze');
catSleep();
check('闲置到点打盹', catCompanionSnapshot().state, 'sleep');
catWake();
check('打地鼠期间可摸头并回到掌机表情', [
  (catWhackStart(), catCompanionSnapshot().state),
  (catTap(), catCompanionSnapshot().state),
  (catPetEnd(), catCompanionSnapshot().state),
], ['whack', 'pet', 'whack']);
catSleep();
check('打地鼠进行中不打盹', catCompanionSnapshot().state, 'whack');
catWhackResult(true);
check('打地鼠结算得分举旗欢呼', catCompanionSnapshot().state, 'victory');
catWhackStart();
check('重新开局从胜利回到陪玩', catCompanionSnapshot().state, 'whack');
catWhackResult(false);
check('结算没得分保持陪玩形态', catCompanionSnapshot().state, 'whack');
catWhackResult(true);
catDragStart();
catDrop('right', 0.5);
check('打地鼠中拖动松手回到当前游戏形态', catCompanionSnapshot().state, 'victory');
catWhackEnd();
check('打地鼠结束从胜利回停靠待机', catCompanionSnapshot().state, 'peek-side');
catMelodyStart();
check('演奏时切到拿话筒', catCompanionSnapshot().state, 'melody');
catFocusStart();
catFocusProgress(56000);
check('演奏中专注进度不覆盖话筒表情', catCompanionSnapshot().state, 'melody');
catMelodyEnd();
check('演奏结束回到专注底层表情', catCompanionSnapshot().state, 'flag');
catFocusStop();
check('打地鼠 / 演奏结束后清理恢复停靠待机', catCompanionSnapshot().state, 'peek-side');

catFocusStart();
check('专注开始切 focus', catCompanionSnapshot().state, 'focus');
catFocusProgress(56000);
check('专注 56 秒后切 flag 加油', catCompanionSnapshot().state, 'flag');
catFocusProgress(61000);
check('进入下一个循环轮换到 read', catCompanionSnapshot().state, 'read');
catTap();
check('专注中也可摸头', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('摸头结束回到当前专注轮换形态', catCompanionSnapshot().state, 'read');
catFocusProgress(116000);
check('专注进度仍可切 flag', catCompanionSnapshot().state, 'flag');
catDragStart();
check('专注进行中也能拎起拖动', catCompanionSnapshot().state, 'drag');
catDrop('left', 0.3);
check('专注中松手回到专注底层表情', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().yRatio,
], ['flag', 'left', 0.3]);
catFocusPause();
check('暂停切计时牌', catCompanionSnapshot().state, 'timer');
catFocusStart(56000);
check('按已用时长恢复时直接显示 flag', catCompanionSnapshot().state, 'flag');
catFocusProgress(120000);
check('继续计时轮换到 typing', catCompanionSnapshot().state, 'typing');
catFocusProgress(180000);
check('继续计时轮换到 garden', catCompanionSnapshot().state, 'garden');
catFocusProgress(240000);
check('继续计时轮换到 hero', catCompanionSnapshot().state, 'hero');
catFocusProgress(295000);
check('hero 最后 5 秒切 flag 加油', catCompanionSnapshot().state, 'flag');
catFocusProgress(300000);
check('下一轮从 focus 重新开始', catCompanionSnapshot().state, 'focus');
catFocusStop();
check('停止专注回停靠待机', catCompanionSnapshot().state, 'peek-side');

catRestStart();
check('开始休息切热茶 tea', catCompanionSnapshot().state, 'tea');
catRestProgress(20000);
check('休息 20 秒切吃番茄 eat', catCompanionSnapshot().state, 'eat');
catRestProgress(40000);
check('休息 40 秒轮换回热茶', catCompanionSnapshot().state, 'tea');
catDragStart();
check('休息中也能拎起拖动', catCompanionSnapshot().state, 'drag');
catDrop('bottom', 0.4);
check('休息中松手到底边回到当前休息形态', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().xRatio,
], ['tea', 'bottom', 0.4]);
catRestProgress(60000);
check('松手后继续按已过时长轮换到 eat', catCompanionSnapshot().state, 'eat');
catPartyStart();
check('完成专注切 party', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('派对结束回落当前休息形态', catCompanionSnapshot().state, 'eat');
catRestPause();
check('暂停休息回到停靠待机', catCompanionSnapshot().state, 'peek-side');
catRestStart(20000);
check('继续休息按已过时长显示 eat', catCompanionSnapshot().state, 'eat');
catRestEnd();
check('休息结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catCheerEnd();
check('非 cheer 状态不会被回落覆盖', catCompanionSnapshot().state, 'peek-side');
catCheerStart();
check('完成日程切 cheer', catCompanionSnapshot().state, 'cheer');
catCheerEnd();
check('日程 cheer 结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catPartyStart();
catPartyEnd();
check('派对结束直接回停靠待机', catCompanionSnapshot().state, 'peek-side');

// 专注中双击只进专注页，不把正在计时的表情覆盖成计时牌
catFocusStart();
catArmTimer();
check('专注中进入计时牌动作不覆盖 focus', catCompanionSnapshot().state, 'focus');
// 专注运行中长按菜单点「开始专注」：不能从问号回落卡死
catAsk();
catCloseQuestion();
catArmTimer();
check('专注运行中从菜单开始专注回到 focus', catCompanionSnapshot().state, 'focus');
catFocusStop();
check('停止专注会收起问号等临时表情', catCompanionSnapshot().state, 'peek-side');
catAsk();
catFocusStop();
check('停止专注收起问号菜单状态', catCompanionSnapshot().state, 'peek-side');
catTap();
catFocusStop();
check('停止专注收起摸头状态', catCompanionSnapshot().state, 'peek-side');

// 休息计时中双击 / 菜单开始专注不切计时牌
catRestStart();
check('休息开始处于热茶形态', catCompanionSnapshot().state, 'tea');
catTap();
catArmTimer();
check('休息中连点保持摸头且不切计时牌', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('休息中摸头结束回到当前休息形态', catCompanionSnapshot().state, 'tea');
catAsk();
catCloseQuestion();
catArmTimer();
check('休息中从菜单点开始专注回到当前休息形态', catCompanionSnapshot().state, 'tea');
catRestEnd();

// 离开专注页：收起计时相关表情，但不打断完成后的送花 / 派对庆祝
catFocusStart();
catFocusProgress(16000);
catFocusLeave();
check('离开专注页收起进行中的专注表情', catCompanionSnapshot().state, 'peek-side');
catFocusStart();
catFocusProgress(56000);
check('进入 flag 加油段', catCompanionSnapshot().state, 'flag');
catFocusLeave();
check('离开专注页收起 flag 表情', catCompanionSnapshot().state, 'peek-side');
recordCatFocusComplete();
check('专注完成先送花', catCompanionSnapshot().state, 'flower');
catFocusLeave();
check('离开页面不打断送花庆祝', [
  catCompanionSnapshot().state,
  isCatCelebrating(),
], ['flower', true]);
catPartyStart();
check('送花之后进入 party', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('庆祝计时结束回停靠待机', catCompanionSnapshot().state, 'peek-side');

// 设置页重复点「显示」不应重置当前表情
catFocusStop();
recordCatFocusComplete();
check('重复显示测试前处于送花庆祝', catCompanionSnapshot().state, 'flower');
setCatEnabled(true);
check('已显示时重复 setCatEnabled(true) 不打断庆祝', catCompanionSnapshot().state, 'flower');
catPartyStart();
catPartyEnd();

// 拖动覆盖层：专注/休息/庆祝变化只更新底层标志，不打断被拎起的 drag 表情
catFocusStop();
catFocusStart();
catDragStart();
catFocusProgress(56000);
check('拖动中专注进度切段仍保持 drag', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动后按底层进度显示 flag', catCompanionSnapshot().state, 'flag');

catFocusStop();
catFocusStart();
catDragStart();
recordCatFocusComplete();
check('拖动中专注完成不打断 drag', catCompanionSnapshot().state, 'drag');
catDrop('right', 0.4);
check('拖动中专注完成松手后回停靠待机', catCompanionSnapshot().state, 'peek-side');

catDragStart();
catFocusStart(56000);
check('拖动中开始专注仍保持 drag', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动后按底层专注显示 flag', catCompanionSnapshot().state, 'flag');

catDragStart();
catFocusPause();
check('拖动中暂停专注仍保持 drag', catCompanionSnapshot().state, 'drag');
catDrop('left', 0.4);
check('拖动中暂停专注松手后回停靠待机', catCompanionSnapshot().state, 'peek-side');

catDragStart();
catRestStart();
check('拖动中开始休息仍保持 drag', catCompanionSnapshot().state, 'drag');
catDrop('bottom', 0.6);
check('拖动中开始休息松手后回到热茶形态', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().xRatio,
], ['tea', 'bottom', 0.6]);
catRestEnd();
check('休息结束后回停靠待机', catCompanionSnapshot().state, 'peek-side');

catDragStart();
catPartyStart();
check('拖动中 party 到点仍保持 drag', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动后按底层回停靠待机', catCompanionSnapshot().state, 'peek-side');

// 保留庆祝的停止：reset / skipRest 不应掐断 cheer / flower / party 倒计时
catCheerStart();
catFocusStop(true);
check('保留庆祝的停止不掐断 cheer', catCompanionSnapshot().state, 'cheer');
catCheerEnd();
check('保留的 cheer 到时自然回落', catCompanionSnapshot().state, 'peek-side');
recordCatFocusComplete();
catFocusStop(true);
check('保留庆祝的停止不掐断送花', catCompanionSnapshot().state, 'flower');
catPartyStart();
check('送花之后切到 party', catCompanionSnapshot().state, 'party');
catFocusStop(true);
check('保留庆祝的停止不掐断 party', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('保留的 party 到时自然回落', catCompanionSnapshot().state, 'peek-side');

// ---- 专注完成：本地次数 +1，第 5 次解锁 party ----
store.clear();
catFocusStop();
const first = completeFocusSession('2026-12-26', 25);
check('完成一轮写入今日统计', first.stats, { date: '2026-12-26', sessions: 1, minutes: 25 });
check('完成一轮小猫先送花', catCompanionSnapshot().state, 'flower');
check('完成一轮累计专注 +1', first.cat.data.focusCount, 1);
check('未到阈值时仍给 party 反馈且不记里程碑', [first.cat.unlockedParty, first.cat.milestone], [false, false]);
check('累计次数同步落盘', readCatCompanion().focusCount, 1);
check('专注历史仍然照常写入', readFocusHistory()['2026-12-26'], { sessions: 1, minutes: 25 });

let last = first;
for (let i = 2; i <= CAT_PARTY_MILESTONE; i += 1) {
  last = completeFocusSession('2026-12-26', 25);
}
check('第 5 次达到里程碑并首次解锁 party', [
  last.cat.data.focusCount,
  last.cat.data.unlockedAccessories,
  last.cat.unlockedParty,
  last.cat.milestone,
  catCompanionSnapshot().state,
], [5, ['party'], true, true, 'flower']);
check('里程碑解锁写入本地存储', JSON.parse(store.get('quick-do-cat-companion') ?? '{}'), {
  enabled: true,
  edge: 'right',
  yRatio: 1,
  xRatio: 0.5,
  catSoundEnabled: false,
  focusCount: 5,
  unlockedAccessories: ['party'],
});
const sixth = completeFocusSession('2026-12-27', 45);
check('第 6 次不再重复记里程碑标记', [
  sixth.cat.data.focusCount,
  sixth.cat.data.unlockedAccessories,
  sixth.cat.unlockedParty,
  sixth.cat.milestone,
], [6, ['party'], false, false]);

// 单独调用 recordFocusSession 不重复触发小猫计数（联动集中在 completeFocusSession）
recordFocusSession('2026-12-27', 45);
check('普通写历史不重复加小猫次数', readCatCompanion().focusCount, 6);

setCatEnabled(false);
const hidden = completeFocusSession('2026-12-27', 45);
check('隐藏挂件时专注仍累计次数与解锁状态', [
  hidden.cat.data.focusCount,
  hidden.cat.data.unlockedAccessories,
  catCompanionSnapshot().enabled,
], [7, ['party'], false]);
setCatEnabled(true);
check('重新显示后回停靠待机', catCompanionSnapshot().state, 'peek-side');

// localStorage 写失败（隐私模式 / 配额满）时退回会话内后备，计数与开关不会每次归零
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota exceeded');
    },
  },
});
const fallback1 = recordCatFocusComplete();
const fallback2 = recordCatFocusComplete();
check('存储写失败时专注计数仍在本次会话累加', [
  fallback1.data.focusCount,
  fallback2.data.focusCount,
  readCatCompanion().focusCount,
], [1, 2, 2]);
setCatEnabled(false);
check('存储写失败时隐藏开关也不会回到默认', [
  readCatCompanion().enabled,
  catCompanionSnapshot().enabled,
], [false, false]);
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: storageStub,
});
setCatEnabled(true);
check('存储恢复后重新显示并退出内存后备', readCatCompanion().enabled, true);

// 已有旧存档但 setItem 失败：必须优先会话内后备，不能读回旧值盖住本次更新
store.clear();
store.set(
  'quick-do-cat-companion',
  JSON.stringify({
    enabled: true,
    edge: 'left',
    yRatio: 0.4,
    xRatio: 0.6,
    catSoundEnabled: true,
    focusCount: 3,
    unlockedAccessories: [],
  }),
);
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: () => {
      throw new Error('quota exceeded');
    },
  },
});
const staleWrite = recordCatFocusComplete();
check('旧存档 + 写失败时本次计数不丢', [
  staleWrite.data.focusCount,
  readCatCompanion().focusCount,
  JSON.parse(store.get('quick-do-cat-companion') ?? '{}').focusCount,
], [4, 4, 3]);
setCatEnabled(false);
check('旧存档 + 写失败时开关更新也不被旧值盖住', [
  readCatCompanion().enabled,
  catCompanionSnapshot().focusCount,
], [false, 4]);
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: storageStub,
});
setCatEnabled(true);
check('恢复存储后写回后备状态', [
  readCatCompanion().enabled,
  readCatCompanion().focusCount,
], [true, 4]);

// ---- 本地 WAV 音效：动作绑定 / 预加载 / 节流 / 静音 / 静默降级 ----
const audioDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
function installAudio(value: unknown) {
  Object.defineProperty(globalThis, 'Audio', {
    configurable: true,
    writable: true,
    value,
  });
}
function restoreAudioGlobal() {
  if (audioDescriptor) Object.defineProperty(globalThis, 'Audio', audioDescriptor);
  else delete (globalThis as unknown as { Audio?: unknown }).Audio;
}

class FakeAudio {
  static instances: FakeAudio[] = [];
  static playImpl: (() => Promise<void> | void) | null = null;
  src = '';
  preload = '';
  volume = 1;
  currentTime = 7;
  paused = true;
  loadCalls = 0;
  pauseCalls = 0;
  playCalls = 0;
  lastPlayAtTime = Number.NaN;
  constructor() {
    FakeAudio.instances.push(this);
  }
  load() {
    this.loadCalls += 1;
  }
  pause() {
    this.pauseCalls += 1;
  }
  play() {
    this.playCalls += 1;
    this.lastPlayAtTime = this.currentTime;
    if (FakeAudio.playImpl) return FakeAudio.playImpl();
    this.paused = false;
    return Promise.resolve();
  }
}

store.clear();
setCatSoundEnabled(true);
resetCatSoundState();
check('音效路径映射：摸头 pet.wav / 进专注 focus.wav / 拖动 pickup.wav', CAT_SOUND_FILES, {
  chirp: 'cat/sounds/pet.wav',
  meow: 'cat/sounds/focus.wav',
  pickup: 'cat/sounds/pickup.wav',
});
check('音效 URL 映射与根路径前缀（pet / focus / pickup）', CAT_SOUND_URLS, {
  chirp: '/cat/sounds/pet.wav',
  meow: '/cat/sounds/focus.wav',
  pickup: '/cat/sounds/pickup.wav',
});
check('默认音量已调低但仍保留可闻度', CAT_SOUND_VOLUME >= 0.2 && CAT_SOUND_VOLUME <= 0.35, true);

installAudio(undefined);
resetCatSoundState();
check('没有 Audio 构造器时安全降级且不抛错', [
  playCatChirp(),
  playCatMeow(),
  playCatPickup(),
  unlockCatAudio(),
], ['unavailable', 'unavailable', 'unavailable', undefined]);

const realDateNow = Date.now;
let fakeNow = 2000;
Date.now = () => fakeNow;
installAudio(FakeAudio);
resetCatSoundState();
FakeAudio.instances.length = 0;
FakeAudio.playImpl = null;
unlockCatAudio();
check('首次手势预加载 3 个音频实例', FakeAudio.instances.length, 3);
check('预加载按 kind 绑定正确 WAV 路径（chirp→pet / meow→focus / pickup→pickup）', FakeAudio.instances.map((a) => a.src), [
  '/cat/sounds/pet.wav',
  '/cat/sounds/focus.wav',
  '/cat/sounds/pickup.wav',
]);
check('预加载设置 preload=auto / 音量并调用 load', FakeAudio.instances.map((a) => ({
  preload: a.preload,
  volume: a.volume,
  loaded: a.loadCalls > 0,
})), [
  { preload: 'auto', volume: CAT_SOUND_VOLUME, loaded: true },
  { preload: 'auto', volume: CAT_SOUND_VOLUME, loaded: true },
  { preload: 'auto', volume: CAT_SOUND_VOLUME, loaded: true },
]);
const [petAudio, focusAudio, pickupAudio] = FakeAudio.instances as [
  FakeAudio,
  FakeAudio,
  FakeAudio,
];

check('轻点第 1 下摸头播放 pet.wav，播放前 currentTime 归零', [
  playCatChirp(),
  petAudio.playCalls,
  petAudio.lastPlayAtTime,
  FakeAudio.instances.length,
], ['played', 1, 0, 3]);
check('交互音效绑定：摸头→pet.wav / 进专注→focus.wav / 拖动→pickup.wav', {
  摸头: petAudio.src,
  进入专注: focusAudio.src,
  拖动: pickupAudio.src,
}, {
  摸头: '/cat/sounds/pet.wav',
  进入专注: '/cat/sounds/focus.wav',
  拖动: '/cat/sounds/pickup.wav',
});
check('120ms 内同类音效被节流', [
  playCatChirp(),
  petAudio.playCalls,
  petAudio.lastPlayAtTime,
], ['throttled', 1, 0]);

focusAudio.currentTime = 5;
pickupAudio.currentTime = 6;
check('双击进专注 focus.wav / 拖动 pickup.wav 互不阻塞并各自重置进度', [
  playCatMeow(),
  playCatPickup(),
  focusAudio.playCalls,
  focusAudio.lastPlayAtTime,
  pickupAudio.playCalls,
  pickupAudio.lastPlayAtTime,
], ['played', 'played', 1, 0, 1, 0]);

fakeNow = 2000 + CAT_SOUND_COOLDOWN_MS - 1;
check('冷却差 1ms 仍节流', playCatChirp(), 'throttled');
fakeNow = 2000 + CAT_SOUND_COOLDOWN_MS;
petAudio.currentTime = 9;
check('满 120ms 后可重播并再次归零', [
  playCatChirp(),
  petAudio.playCalls,
  petAudio.lastPlayAtTime,
], ['played', 2, 0]);

// 没有提前 unlock 时，首次播放按需懒创建单个实例
resetCatSoundState();
FakeAudio.instances.length = 0;
fakeNow += 1000;
check('未预加载时按需创建音频实例（双击进专注 → focus.wav）', [
  playCatMeow(),
  FakeAudio.instances.length,
  FakeAudio.instances[0]?.src,
], ['played', 1, '/cat/sounds/focus.wav']);

// 静音开关：不播放也不预加载
setCatSoundEnabled(false);
resetCatSoundState();
FakeAudio.instances.length = 0;
check('关闭音效后不播放也不预加载', [
  playCatChirp(),
  playCatMeow(),
  playCatPickup(),
  unlockCatAudio(),
  FakeAudio.instances.length,
], ['disabled', 'disabled', 'disabled', undefined, 0]);
setCatSoundEnabled(true);

// play() 返回 rejected Promise（WebView 自动播放限制 / 无音频设备）时静默吞掉
resetCatSoundState();
FakeAudio.instances.length = 0;
fakeNow += 1000;
let rejectPlay: (error: Error) => void = () => {};
const rejectedPlay = new Promise<void>((_, reject) => {
  rejectPlay = reject;
});
FakeAudio.playImpl = () => rejectedPlay;
check('play() 返回 rejected Promise 时不影响调用方', [
  playCatPickup(),
  FakeAudio.instances.length,
], ['played', 1]);
rejectPlay(new Error('NotAllowedError: autoplay blocked'));

// play() 同步抛错 / 返回 undefined 的旧 WebView
resetCatSoundState();
FakeAudio.instances.length = 0;
fakeNow += 1000;
FakeAudio.playImpl = () => {
  throw new Error('play failed');
};
check('play() 同步抛错时静默降级', playCatChirp(), 'unavailable');
resetCatSoundState();
FakeAudio.instances.length = 0;
fakeNow += 1000;
FakeAudio.playImpl = () => undefined;
check('play() 返回 undefined 时仍按已播放处理', playCatMeow(), 'played');

// Audio 构造抛错的安全降级
class ThrowingAudio {
  constructor() {
    throw new Error('no audio output');
  }
}
resetCatSoundState();
installAudio(ThrowingAudio);
fakeNow += 1000;
check('Audio 构造抛错时安全降级', [playCatPickup(), unlockCatAudio()], ['unavailable', undefined]);

Date.now = realDateNow;
restoreAudioGlobal();
resetCatSoundState();
FakeAudio.playImpl = null;
check('测试收尾保持音效开关开启', readCatCompanion().catSoundEnabled, true);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
