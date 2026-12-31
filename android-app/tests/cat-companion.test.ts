// 小猫专注陪伴挂件：状态机、三边吸附几何、本地持久化、专注计数、18 个新形态与本地 WAV 音效
import { existsSync, readFileSync } from 'node:fs';
import {
  CAT_BOTTOM_SNAP_PX,
  CAT_BOTTOM_SNAP_RATIO,
  CAT_FOCUS_FORMS,
  CAT_FORMS,
  CAT_GREETING_MS,
  CAT_IDLE_BOX_MS,
  CAT_IDLE_DAYDREAM_MS,
  CAT_NEW_FORMS,
  CAT_PARTY_MILESTONE,
  CAT_PET_STREAK_MS,
  CAT_POUT_AFTER_MS,
  CAT_TIMER_IDLE_MS,
  CAT_REST_FORMS,
  CAT_STATES,
  accessoriesForFocusCount,
  catArmTimer,
  catAsk,
  catBox,
  catCheerEnd,
  catCheerStart,
  catCloseQuestion,
  catCompanionSnapshot,
  catDaydream,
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
  catScheduleCheerEnd,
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
  focusFormForElapsed,
  isCatCelebrating,
  isCatPartyMilestone,
  isNightHour,
  nextCatState,
  normalizeCatCompanion,
  parseCatCompanion,
  readCatCompanion,
  recordCatFocusComplete,
  restFormForElapsed,
  setCatDock,
  setCatEdge,
  setCatEnabled,
  setCatSoundEnabled,
  setCatXRatio,
  setCatYRatio,
  shouldShowPout,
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
import { restoreCatCompanion } from '../src/lib/cat-companion.ts';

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
    catSoundEnabled: true,
    focusCount: 0,
    lastFocusAt: 0,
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
check('摇旗时暂停也切计时牌', nextCatState('flag', 'focus-pause'), 'timer');
check('非专注态暂停不变', nextCatState('peek-side', 'focus-pause'), 'peek-side');
check('专注完成切 cheer', nextCatState('focus', 'focus-complete'), 'cheer');
check('开始休息保持 cheer', nextCatState('cheer', 'rest-start'), 'cheer');
check('休息结束回落停靠待机', nextCatState('cheer', 'rest-end'), 'peek-side');
check('里程碑到点切 party', nextCatState('cheer', 'party-start'), 'party');
check('派对结束回落停靠待机', nextCatState('party', 'party-end'), 'peek-side');
check('停靠闲置超时打盹', nextCatState('peek-side', 'idle-timeout'), 'sleep');
check('idle 闲置也能打盹', nextCatState('idle', 'idle-timeout'), 'sleep');
check('打盹时不会被闲置事件重置', nextCatState('sleep', 'idle-timeout'), 'sleep');
check('专注中不因闲置打盹', nextCatState('focus', 'idle-timeout'), 'focus');
check('叫醒回到停靠待机', nextCatState('sleep', 'wake'), 'peek-side');
check('打盹时轻点直接摸头', nextCatState('sleep', 'tap'), 'pet');

check(
  '专注中 focus / flag 按 15s+5s 轮换',
  [
    focusCompanionState(0),
    focusCompanionState(14999),
    focusCompanionState(15000),
    focusCompanionState(19999),
    focusCompanionState(20000),
    focusCompanionState(35000),
    focusCompanionState(-100),
    focusCompanionState(Number.NaN),
  ],
  ['focus', 'focus', 'flag', 'flag', 'focus', 'flag', 'focus', 'focus'],
);

// ---- 18 个新形态注册与贴图资源 ----
check('18 个新形态名称与两批 3×3 贴纸顺序一致', CAT_NEW_FORMS, [
  'stretch',
  'tea',
  'music',
  'daydream',
  'read',
  'shy',
  'pout',
  'flower',
  'blanket',
  'game',
  'victory',
  'typing',
  'eat',
  'garden',
  'panic',
  'hero',
  'workout',
  'box',
]);
check('全部 29 张形态清单无重复且包含基础表情与 drag / peek-side', CAT_FORMS, [
  'peek-side',
  'idle',
  'sleep',
  'pet',
  'timer',
  'focus',
  'question',
  'cheer',
  'flag',
  'party',
  'drag',
  'game',
  'victory',
  'stretch',
  'tea',
  'music',
  'daydream',
  'read',
  'shy',
  'pout',
  'flower',
  'blanket',
  'typing',
  'eat',
  'garden',
  'panic',
  'hero',
  'workout',
  'box',
]);
check(
  '基础状态列表保留原有 11 个表情并新增 game / victory',
  CAT_STATES,
  [
    'peek-side',
    'idle',
    'sleep',
    'pet',
    'timer',
    'focus',
    'question',
    'cheer',
    'flag',
    'party',
    'drag',
    'game',
    'victory',
  ],
);
const spriteFileChecks = CAT_FORMS.map((form) => {
  const url = new URL(`../public/cat/${form}.png`, import.meta.url);
  if (!existsSync(url)) return { form, exists: false, width: 0, height: 0, colorType: 0, bytes: 0 };
  const buffer = readFileSync(url);
  return {
    form,
    exists: true,
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    colorType: buffer[25],
    bytes: buffer.length,
  };
});
check(
  '29 张形态 PNG 全部存在且为 368 高 RGBA（peek-side 宽 230）',
  spriteFileChecks.every(
    (item) =>
      item.exists &&
      item.height === 368 &&
      item.colorType === 6 &&
      (item.form === 'peek-side' ? item.width === 230 : item.width === 368),
  ),
  true,
);
check(
  '18 张新形态 PNG 体积正常（透明底贴纸，>50KB）',
  spriteFileChecks
    .filter((item) => CAT_NEW_FORMS.includes(item.form as (typeof CAT_NEW_FORMS)[number]))
    .every((item) => item.bytes > 50000),
  true,
);

// ---- 新形态轮换与时段 / 问候规则（纯函数） ----
check(
  '夜间时段判定（22:00–06:00）',
  [isNightHour(22), isNightHour(23), isNightHour(0), isNightHour(5), isNightHour(6), isNightHour(21), isNightHour(Number.NaN)],
  [true, true, true, true, false, false, false],
);
check('专注形态轮换顺序（20s 循环，前 15s 形态 / 后 5s flag）', CAT_FOCUS_FORMS, [
  'focus',
  'music',
  'read',
  'typing',
  'garden',
  'hero',
  'workout',
  'panic',
]);
check(
  '专注各时间点形态映射',
  [
    focusFormForElapsed(0),
    focusFormForElapsed(14999),
    focusFormForElapsed(15000),
    focusFormForElapsed(19999),
    focusFormForElapsed(20000),
    focusFormForElapsed(39999),
    focusFormForElapsed(40000),
    focusFormForElapsed(60000),
    focusFormForElapsed(80000),
    focusFormForElapsed(100000),
    focusFormForElapsed(120000),
    focusFormForElapsed(140000),
    focusFormForElapsed(160000),
    focusFormForElapsed(180000),
    focusFormForElapsed(-10),
    focusFormForElapsed(Number.NaN),
  ],
  [
    'focus',
    'focus',
    'flag',
    'flag',
    'music',
    'flag',
    'read',
    'typing',
    'garden',
    'hero',
    'workout',
    'panic',
    'focus',
    'music',
    'focus',
    'focus',
  ],
);
check('休息形态轮换（tea / eat）', CAT_REST_FORMS, ['tea', 'eat']);
check(
  '休息各时间点形态映射',
  [
    restFormForElapsed(0),
    restFormForElapsed(19999),
    restFormForElapsed(20000),
    restFormForElapsed(39999),
    restFormForElapsed(40000),
    restFormForElapsed(-1),
    restFormForElapsed(Number.NaN),
  ],
  ['tea', 'tea', 'eat', 'eat', 'tea', 'tea', 'tea'],
);
check(
  '久未专注 pout 判定',
  [
    shouldShowPout({ focusCount: 0, lastFocusAt: 0 }, 1000),
    shouldShowPout({ focusCount: 1, lastFocusAt: 0 }, 1000),
    shouldShowPout({ focusCount: 1, lastFocusAt: 1000 }, 1000 + CAT_POUT_AFTER_MS - 1),
    shouldShowPout({ focusCount: 1, lastFocusAt: 1000 }, 1000 + CAT_POUT_AFTER_MS),
    shouldShowPout({ focusCount: 1, lastFocusAt: 1000 }, 999),
  ],
  [true, false, false, true, false],
);
check(
  '问候 / 闲置过渡 / 连续摸头 / 夜间时长常量保持合理区间',
  [
    CAT_GREETING_MS > 0 && CAT_GREETING_MS <= 4000,
    CAT_IDLE_BOX_MS > 0 && CAT_IDLE_BOX_MS < CAT_IDLE_DAYDREAM_MS,
    CAT_IDLE_DAYDREAM_MS < 60000,
    CAT_PET_STREAK_MS > 350,
  ],
  [true, true, true, true],
);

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

catTap();
check('轻点进入摸头', catCompanionSnapshot().state, 'pet');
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

catFocusStart();
check('专注开始切 focus', catCompanionSnapshot().state, 'focus');
catFocusProgress(16000);
check('专注 16 秒后切 flag 加油', catCompanionSnapshot().state, 'flag');
catFocusProgress(20001);
check('进入下一个循环回 focus', catCompanionSnapshot().state, 'focus');
catTap();
check('专注中也可摸头', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('摸头结束回到专注表情', catCompanionSnapshot().state, 'focus');
catFocusProgress(36000);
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
catFocusStart(16000);
check('按已用时长恢复时直接显示 flag', catCompanionSnapshot().state, 'flag');
catFocusStop();
check('停止专注回停靠待机', catCompanionSnapshot().state, 'peek-side');

catRestStart();
check('开始休息切 cheer', catCompanionSnapshot().state, 'cheer');
catDragStart();
check('休息中也能拎起拖动', catCompanionSnapshot().state, 'drag');
catDrop('bottom', 0.4);
check('休息中松手到底边回到 cheer 底层表情', [
  catCompanionSnapshot().state,
  readCatCompanion().edge,
  readCatCompanion().xRatio,
], ['cheer', 'bottom', 0.4]);
catPartyStart();
check('里程碑切 party', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('派对结束休息中回到 cheer', catCompanionSnapshot().state, 'cheer');
catRestPause();
check('暂停休息回落停靠待机', catCompanionSnapshot().state, 'peek-side');
catRestStart();
check('继续休息重新切 cheer', catCompanionSnapshot().state, 'cheer');
catRestEnd();
check('休息结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catCheerEnd();
check('非 cheer 状态不会被回落覆盖', catCompanionSnapshot().state, 'peek-side');
catPartyStart();
catPartyEnd();
check('非休息中的派对结束直接回停靠待机', catCompanionSnapshot().state, 'peek-side');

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

// 休息计时中双击 / 菜单开始专注不能把 cheer 覆盖成计时牌
catRestStart();
catTap();
catArmTimer();
check('休息中连点不会覆盖 cheer（仍保持摸头）', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('休息中摸头结束回到 cheer', catCompanionSnapshot().state, 'cheer');
catAsk();
catCloseQuestion();
catArmTimer();
check('休息中从菜单点开始专注保持 cheer', catCompanionSnapshot().state, 'cheer');
catRestEnd();

// 离开专注页：收起计时相关表情，但不打断完成后的 cheer 庆祝
catFocusStart();
catFocusProgress(16000);
catFocusLeave();
check('离开专注页收起进行中的专注表情', catCompanionSnapshot().state, 'peek-side');
catFocusStart();
catFocusProgress(16000);
check('进入 flag 加油段', catCompanionSnapshot().state, 'flag');
catFocusLeave();
check('离开专注页收起 flag 表情', catCompanionSnapshot().state, 'peek-side');
recordCatFocusComplete();
catFocusLeave();
check('离开页面不打断 cheer 庆祝', [
  catCompanionSnapshot().state,
  isCatCelebrating(),
], ['cheer', true]);
catCheerEnd();
check('庆祝计时结束回停靠待机', catCompanionSnapshot().state, 'peek-side');

// 设置页重复点「显示」不应重置当前表情
catFocusStop();
recordCatFocusComplete();
check('重复显示测试前处于 cheer', catCompanionSnapshot().state, 'cheer');
setCatEnabled(true);
check('已显示时重复 setCatEnabled(true) 不打断 cheer', catCompanionSnapshot().state, 'cheer');
catCheerEnd();

// 拖动覆盖层：专注/休息/庆祝变化只更新底层标志，不打断被拎起的 drag 表情
catFocusStop();
catFocusStart();
catDragStart();
catFocusProgress(16000);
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
catFocusStart(16000);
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
check('拖动中开始休息松手后回 cheer', catCompanionSnapshot().state, 'cheer');
catRestEnd();

catDragStart();
catPartyStart();
check('拖动中 party 到点仍保持 drag', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动后按底层回停靠待机', catCompanionSnapshot().state, 'peek-side');

// 保留庆祝的停止：reset / skipRest 不应掐断 cheer / party 倒计时
recordCatFocusComplete();
catFocusStop(true);
check('保留庆祝的停止不掐断 cheer', catCompanionSnapshot().state, 'cheer');
catCheerEnd();
check('保留的 cheer 到时自然回落', catCompanionSnapshot().state, 'peek-side');
recordCatFocusComplete();
catPartyStart();
catFocusStop(true);
check('保留庆祝的停止不掐断 party', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('保留的 party 到时自然回落', catCompanionSnapshot().state, 'peek-side');

// ---- 新形态接入：问候 / 闲置过渡 / 连续摸头 / 夜间 / 专注与休息轮换 / 打地鼠 ----
store.clear();
catFocusStop();
check('基础停靠态 form 为 peek-side', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'peek-side']);

catGreeting(1000);
check('从未专注过时开场问候用 pout 轻提示', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'pout']);
catGreetingEnd();
check('问候结束收回 peek-side', catCompanionSnapshot().form, 'peek-side');

catBox();
check('闲置过渡 20s 藏进纸箱（box）', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'box']);
catDaydream();
check('继续无操作过渡到托腮发呆（daydream）', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'daydream']);
catSleep(14);
check('白天打盹用普通 sleep 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['sleep', 'sleep']);
catWake();
check('叫醒后回到 peek-side', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'peek-side']);
catSleep(23);
check('夜间时段打盹盖小被子（blanket）', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['sleep', 'blanket']);
catWake();
catSleep(14, true);
check('深色主题下白天打盹也盖小被子（blanket）', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['sleep', 'blanket']);
catWake();

catShy();
check('连续轻点彩蛋切到害羞捂脸（shy），沿用 pet 回落', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['pet', 'shy']);
catPetEnd();
check('害羞形态结束回落停靠待机', catCompanionSnapshot().form, 'peek-side');

const seqBeforeFocus = catCompanionSnapshot().sequence;
catFocusStart(0);
check('专注开始显示基础 focus 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['focus', 'focus']);
catFocusProgress(20000);
check('专注 20s 后轮换到 music 形态且触发重绘', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
  catCompanionSnapshot().sequence > seqBeforeFocus,
], ['focus', 'music', true]);
catFocusProgress(40000);
check('专注 40s 轮换到 read 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['focus', 'read']);
catFocusProgress(55000);
check('专注最后 5 秒仍切 flag 摇旗形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['flag', 'flag']);
catFocusPause();
check('专注暂停显示 timer 计时牌形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['timer', 'timer']);
catFocusStop();

catRestStart(0);
check('休息开始显示 tea 热茶形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['cheer', 'tea']);
catRestProgress(20000);
check('休息 20s 后轮换到 eat 吃番茄补给', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['cheer', 'eat']);
catRestProgress(40000);
check('休息 40s 回到 tea 形态', catCompanionSnapshot().form, 'tea');
catRestEnd();
check('休息结束切回专注时伸懒腰（stretch）', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'stretch']);
catGreetingEnd();
check('伸懒腰结束收回 peek-side', catCompanionSnapshot().form, 'peek-side');

recordCatFocusComplete();
check('完成专注庆祝显示 flower 送花形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['cheer', 'flower']);
catCheerEnd();
catGreeting(1000);
check('完成过专注后开场问候用 stretch 伸懒腰', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'stretch']);
catGreetingEnd();

catWhackStart();
check('打番茄小游戏进行中切 game 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['game', 'game']);
catTap();
check('游戏中也允许摸头', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['pet', 'pet']);
catPetEnd();
check('游戏中摸头结束回到 game 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['game', 'game']);
catDragStart();
catDrop('right', 0.5);
check('游戏中拖动松手回到 game 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['game', 'game']);
catWhackResult(true);
check('小游戏结算有得分 / 新纪录切 victory 欢呼', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['victory', 'victory']);
catTap();
catPetEnd();
check('胜利结算后摸头结束仍回 victory', catCompanionSnapshot().form, 'victory');
catWhackResult(false);
check('小游戏零分结算保持 game 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['game', 'game']);
catWhackEnd();
check('退出小游戏回停靠待机', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['peek-side', 'peek-side']);
catWhackStart();
catFocusLeave();
check('离开专注页会收起游戏形态并清掉游戏底层状态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
  (catWhackEnd(), catCompanionSnapshot().state),
], ['peek-side', 'peek-side', 'peek-side']);

catFocusStart();
catGreeting(1000);
catBox();
catDaydream();
catSleep(23);
check('专注中问候 / 闲置过渡 / 打盹不会打断当前形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['focus', 'focus']);
catWhackStart();
catSleep(23);
check('游戏中打盹事件不会覆盖 game 形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['game', 'game']);
catWhackEnd();
check('游戏结束回到仍在下层的专注形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['focus', 'focus']);
catFocusStop();
check('清理后回停靠待机', catCompanionSnapshot().form, 'peek-side');

// ---- 专注完成：本地次数 +1，第 5 次解锁 party ----
store.clear();
catFocusStop();
const realNowBeforeFocusTests = Date.now;
const fixedFocusNow = 1790000000000;
Date.now = () => fixedFocusNow;
const first = completeFocusSession('2026-12-26', 25);
check('完成一轮写入今日统计', first.stats, { date: '2026-12-26', sessions: 1, minutes: 25 });
check('完成一轮小猫切 cheer 并显示 flower 送花形态', [
  catCompanionSnapshot().state,
  catCompanionSnapshot().form,
], ['cheer', 'flower']);
check('完成一轮累计专注 +1 并记录完成时间', [
  first.cat.data.focusCount,
  first.cat.data.lastFocusAt,
], [1, fixedFocusNow]);
check('未到阈值不解锁且不庆祝', [first.cat.unlockedParty, first.cat.milestone], [false, false]);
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
], [5, ['party'], true, true, 'cheer']);
check('里程碑解锁写入本地存储', JSON.parse(store.get('quick-do-cat-companion') ?? '{}'), {
  enabled: true,
  edge: 'right',
  yRatio: 1,
  xRatio: 0.5,
  catSoundEnabled: true,
  focusCount: 5,
  lastFocusAt: fixedFocusNow,
  unlockedAccessories: ['party'],
});
const sixth = completeFocusSession('2026-12-27', 45);
Date.now = realNowBeforeFocusTests;
check('第 6 次不再重复解锁也不再庆祝', [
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

// ---- 鸿蒙同步：演奏乐谱陪伴（melody 逻辑态 + music 形态） ----
store.clear();
catMelodyEnd();
catWhackEnd();
catFocusStop();
check('初始不是演奏态', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['peek-side', 'peek-side']);
catMelodyStart();
check('演奏乐谱切 melody 逻辑态并显示 music 形态', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
const melodySeq = catCompanionSnapshot().sequence;
catMelodyStart();
check('重复开始演奏不重复触发', catCompanionSnapshot().sequence, melodySeq);
catTap();
check('演奏中摸头临时切 pet', catCompanionSnapshot().state, 'pet');
catPetEnd();
check('摸头结束回到演奏陪伴', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catArmTimer();
catBox();
catDaydream();
catGreeting();
catSleep(23, false);
check('演奏中双击 / 纸箱 / 发呆 / 问候 / 打盹都不打断', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catDragStart();
check('演奏中也能拎起拖动', catCompanionSnapshot().state, 'drag');
catDragEnd();
check('取消拖动回到演奏陪伴', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catMelodyEnd();
check('演奏结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catMelodyEnd();
check('重复结束无副作用', catCompanionSnapshot().state, 'peek-side');
// 与后台专注计时叠加：用户在概览演奏时优先显示听歌陪伴
catFocusStart();
catMelodyStart();
check('专注计时中演奏优先显示听歌陪伴', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catFocusPause();
check('演奏中暂停专注不打断演奏', catCompanionSnapshot().state, 'melody');
catMelodyEnd();
// 与鸿蒙一致：暂停后的计时牌不是底层活动，演奏结束回停靠待机（计时牌本身 10 秒也会自动收回）
check('演奏结束回停靠待机', catCompanionSnapshot().state, 'peek-side');
catFocusStart();
catMelodyStart();
catMelodyEnd();
check('演奏结束回到专注表情', catCompanionSnapshot().state, 'focus');
catFocusStop();
// 拖动中开始演奏：只更新标志，松手再回到演奏陪伴
catDragStart();
catMelodyStart();
check('拖动中开始演奏不切换被拎起的表情', catCompanionSnapshot().state, 'drag');
catDrop('right', 1);
check('松手回到演奏陪伴', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catMelodyEnd();
check('收尾回停靠待机', catCompanionSnapshot().state, 'peek-side');

// ---- 鸿蒙同步：完成日程 / 打卡后的短暂欢呼 ----
check('完成日程开始欢呼成功', catCheerStart(), true);
check('完成日程切 cheer 欢呼', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'cheer']);
check('欢呼期间算庆祝中', isCatCelebrating(), true);
const cheerSeq = catCompanionSnapshot().sequence;
check('已在欢呼中不重复触发', catCheerStart(), false);
check('已在欢呼中序列号不变', catCompanionSnapshot().sequence, cheerSeq);
catCheerEnd();
check('欢呼到时回落停靠待机', catCompanionSnapshot().state, 'peek-side');
catCheerEnd();
check('不在欢呼时结束无副作用', catCompanionSnapshot().state, 'peek-side');
catFocusStart();
check('专注中拒绝插播欢呼', catCheerStart(), false);
check('专注中不插播欢呼', catCompanionSnapshot().state, 'focus');
catFocusStop();
catRestStart();
check('休息中拒绝插播欢呼', catCheerStart(), false);
check('休息中不插播欢呼', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestPause();
catMelodyStart();
check('演奏中拒绝插播欢呼', catCheerStart(), false);
check('演奏中不插播欢呼', catCompanionSnapshot().state, 'melody');
catMelodyEnd();
catCheerStart();
catCheerEnd();
catDragStart();
check('拖动中拒绝插播欢呼', catCheerStart(), false);
check('拖动中不插播欢呼', catCompanionSnapshot().state, 'drag');
catDragEnd();
// 日程欢呼时切到休息：换成热茶，欢呼定时器到点不会打断休息
catCheerStart();
catRestStart();
check('欢呼中开始休息切到热茶', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catCheerEnd();
check('欢呼定时器到点不打断休息', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestEnd();
check('休息结束收起', catCompanionSnapshot().state, 'peek-side');

// 休息形态（同为 cheer 态）不算庆祝：暂停 / 保留庆祝的停止都按普通休息回落
catRestStart(0);
check('休息热茶形态不算庆祝中', isCatCelebrating(), false);
catFocusStop(true);
check('休息中保留庆祝的停止仍收起休息形态', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['peek-side', 'peek-side']);
catRestStart(0);
catRestProgress(20000);
check('休息吃番茄形态不算庆祝中', isCatCelebrating(), false);
catRestEnd();

// ---- 鸿蒙同步：计时牌 10 秒无人开始自动收回（常量供组件定时） ----
check('计时牌自动收回时长为 10 秒', CAT_TIMER_IDLE_MS, 10000);

// ---- 开始休息不被刚完成的送花 / 派对庆祝打断，庆祝播完再回落到热茶 ----
store.clear();
catFocusStop();
recordCatFocusComplete();
check('完成专注先送花', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'flower']);
catRestStart(0);
check('送花在路上时开始休息先保持送花', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'flower']);
catRestProgress(5000);
check('送花期间休息轮换不切热茶', catCompanionSnapshot().form, 'flower');
catCheerEnd();
check('非里程碑庆祝到点回落到休息热茶', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestProgress(20000);
check('随后按 20 秒轮换到吃番茄', catCompanionSnapshot().form, 'eat');
catRestPause();
check('暂停休息回停靠待机', catCompanionSnapshot().state, 'peek-side');
recordCatFocusComplete();
catPartyStart();
catRestStart();
check('派对在路上时开始休息保持派对', catCompanionSnapshot().state, 'party');
catPartyEnd();
check('派对结束回落到休息热茶', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestEnd();
// 非休息场景保持原有语义：送花到点直接回停靠待机
recordCatFocusComplete();
catCheerEnd();
check('没开始休息时送花到点回停靠待机', catCompanionSnapshot().state, 'peek-side');
// 跳过休息（keepCelebration）：庆祝播完后回停靠待机而不是继续休息形态
recordCatFocusComplete();
catRestStart();
catFocusStop(true);
check('跳过休息时保留在途送花', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'flower']);
catCheerEnd();
check('庆祝播完回停靠待机', catCompanionSnapshot().state, 'peek-side');

// ---- 复核修正：休息暂停保留送花、日程欢呼收尾不误伤专注庆祝、演奏/游戏/拖动中开始休息 ----
store.clear();
catFocusStop();
recordCatFocusComplete();
catRestStart();
catRestPause();
check('送花期间开始休息再暂停不提前收掉送花', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'flower']);
catCheerEnd();
check('随后庆祝到点回停靠待机', catCompanionSnapshot().state, 'peek-side');

recordCatFocusComplete();
catScheduleCheerEnd();
check('日程欢呼收尾不会掐断送花庆祝', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'flower']);
catCheerEnd();
check('送花到点回停靠待机', catCompanionSnapshot().state, 'peek-side');

catCheerStart();
catScheduleCheerEnd();
check('日程欢呼收尾结束普通 cheer', catCompanionSnapshot().state, 'peek-side');

catMelodyStart();
catRestStart(0);
check('演奏中开始休息先保持演奏陪伴', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['melody', 'music']);
catMelodyEnd();
check('演奏结束回落到休息热茶', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestEnd();

catWhackStart();
catRestStart();
check('打地鼠中开始休息先保持游戏陪伴', catCompanionSnapshot().state, 'game');
catWhackEnd();
check('打地鼠结束回落到休息热茶', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['cheer', 'tea']);
catRestEnd();

// ---- 鸿蒙同步：从备份恢复小猫偏好 ----
store.clear();
catFocusStop();
catDragStart();
restoreCatCompanion({ enabled: false, edge: 'bottom', xRatio: 0.2, catSoundEnabled: false, focusCount: 9, unlockedAccessories: ['party'] });
check('从备份恢复偏好与累计专注次数', readCatCompanion(), {
  ...defaultData(),
  enabled: false,
  edge: 'bottom',
  xRatio: 0.2,
  catSoundEnabled: false,
  focusCount: 9,
  unlockedAccessories: ['party'],
});
catDragEnd();
restoreCatCompanion({ enabled: true, edge: 'left', yRatio: 0.3, focusCount: 12, lastFocusAt: 1764508800000 });
check('恢复时补齐缺失字段并保留安卓的 lastFocusAt', readCatCompanion(), {
  ...defaultData(),
  edge: 'left',
  yRatio: 0.3,
  focusCount: 12,
  lastFocusAt: 1764508800000,
  unlockedAccessories: ['party'],
});
restoreCatCompanion('not-an-object');
check('恢复非法输入回默认', readCatCompanion(), defaultData());
check('收尾为停靠待机', catCompanionSnapshot().state, 'peek-side');
setCatEnabled(false);
check('隐藏后运行时状态为 idle', catCompanionSnapshot().state, 'idle');
restoreCatCompanion({ enabled: true, focusCount: 3 });
check('从备份恢复显示时回到停靠待机而非 idle 形态', [catCompanionSnapshot().state, catCompanionSnapshot().form], ['peek-side', 'peek-side']);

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
check('默认音量处于柔和克制区间', CAT_SOUND_VOLUME >= 0.4 && CAT_SOUND_VOLUME <= 0.6, true);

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
check('测试收尾恢复默认音效开关', readCatCompanion().catSoundEnabled, true);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
