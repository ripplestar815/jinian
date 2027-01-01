// 恢复阶段验收：背景图配额失败回滚、小猫偏好与当前本机偏好合并（纯逻辑 + localStorage 桩）
import { readBackground, restoreBackground } from '../src/lib/background.ts';
import { restoreBackupState } from '../src/lib/backup-state.ts';
import { readCatCompanion } from '../src/lib/cat-companion.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${JSON.stringify(expected)}\n   实际 ${JSON.stringify(actual)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

const store = new Map<string, string>();
let failKey: string | null = null;
const storageStub = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (failKey && key === failKey) throw new Error('quota exceeded');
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

const OLD_TALL = 'data:image/png;base64,TALLOLD';
const OLD_WIDE = 'data:image/png;base64,WIDEOLD';
const NEW_TALL = 'data:image/png;base64,TALLNEW';
const NEW_WIDE = 'data:image/png;base64,WIDENEW';

// ---- 背景图恢复：横屏图写入失败时回滚已写入的竖屏图 ----
store.clear();
store.set('quick-do-bg-image', OLD_TALL);
store.set('quick-do-bg-wide', OLD_WIDE);
store.set('quick-do-bg-settings', JSON.stringify({ blur: 5, veil: 40 }));
check('恢复前读取原有背景', readBackground(), { image: OLD_TALL, wide: OLD_WIDE, blur: 5, veil: 40 });
failKey = 'quick-do-bg-wide';
let threw = false;
try {
  restoreBackground({ image: NEW_TALL, wide: NEW_WIDE, blur: 10, veil: 30 });
} catch {
  threw = true;
}
check('横屏图写入失败会抛错', threw, true);
check('失败后回滚保留原有背景（含虚化/遮罩）', readBackground(), {
  image: OLD_TALL,
  wide: OLD_WIDE,
  blur: 5,
  veil: 40,
});
failKey = null;
restoreBackground({ image: NEW_TALL, wide: NEW_WIDE, blur: 10, veil: 30 });
check('配额恢复后正常写入新背景', readBackground(), {
  image: NEW_TALL,
  wide: NEW_WIDE,
  blur: 10,
  veil: 30,
});

// ---- 从备份恢复小猫偏好：备份没带的子字段保持本机现状（安卓独有 lastFocusAt 不被清零） ----
store.clear();
store.set(
  'quick-do-cat-companion',
  JSON.stringify({
    enabled: true,
    edge: 'right',
    yRatio: 1,
    xRatio: 0.5,
    catSoundEnabled: true,
    focusCount: 2,
    lastFocusAt: 1764508800000,
    unlockedAccessories: [],
  }),
);
restoreBackupState(undefined, {
  catCompanion: {
    enabled: true,
    edge: 'left',
    yRatio: 0.3,
    xRatio: 0.5,
    catSoundEnabled: true,
    focusCount: 12,
    unlockedAccessories: ['party'],
  } as never,
});
const restoredCat = readCatCompanion();
check(
  '备份字段按备份更新、缺失的 lastFocusAt 保持本机值',
  [
    restoredCat.edge,
    restoredCat.yRatio,
    restoredCat.focusCount,
    restoredCat.unlockedAccessories,
    restoredCat.lastFocusAt,
  ],
  ['left', 0.3, 12, ['party'], 1764508800000],
);

// 备份明确不带 catCompanion 时不动本机小猫偏好
restoreBackupState(undefined, { notifyEnabled: false });
check('备份没带小猫字段时本机偏好保持', readCatCompanion().focusCount, 12);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) process.exit(1);
