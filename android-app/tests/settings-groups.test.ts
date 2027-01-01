import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS_TAB,
  SETTINGS_GROUP_KEYS,
  SETTINGS_TABS,
  isSettingsGroupKey,
  nextSettingsTabKey,
  parseSettingsTabJump,
  resolveInitialSettingsTab,
  sanitizeSettingsTab,
} from '../src/lib/settings-groups.ts';

let count = 0;
function check(name: string, fn: () => void) {
  fn();
  count += 1;
  console.log(`✓ ${name}`);
}

check('四个标签顺序与名称固定，默认标签是提醒与备份', () => {
  assert.deepEqual(
    SETTINGS_TABS.map((t) => t.label),
    ['提醒与备份', '个性化与背景', '贴纸工坊', '休闲小彩蛋'],
  );
  assert.deepEqual(SETTINGS_GROUP_KEYS, ['remind', 'personal', 'stickers', 'fun']);
  assert.equal(DEFAULT_SETTINGS_TAB, 'remind');
});

check('分组 key 校验', () => {
  assert.equal(isSettingsGroupKey('remind'), true);
  assert.equal(isSettingsGroupKey('stickers'), true);
  assert.equal(isSettingsGroupKey('appearance'), false);
  assert.equal(isSettingsGroupKey(''), false);
  assert.equal(isSettingsGroupKey(null), false);
  assert.equal(isSettingsGroupKey(1), false);
});

check('sanitizeSettingsTab 非法值回落默认或指定回退项', () => {
  assert.equal(sanitizeSettingsTab('fun'), 'fun');
  assert.equal(sanitizeSettingsTab('bad'), 'remind');
  assert.equal(sanitizeSettingsTab(undefined, 'personal'), 'personal');
  assert.equal(sanitizeSettingsTab(null), 'remind');
});

check('resolveInitialSettingsTab 无保存记录时用默认标签', () => {
  assert.equal(resolveInitialSettingsTab(null, null), 'remind');
  assert.equal(resolveInitialSettingsTab(undefined), 'remind');
});

check('resolveInitialSettingsTab 尊重上次选中的标签', () => {
  assert.equal(resolveInitialSettingsTab('stickers', null), 'stickers');
  assert.equal(resolveInitialSettingsTab('fun'), 'fun');
});

check('resolveInitialSettingsTab 深链跳转优先于记忆值，非法跳转忽略', () => {
  assert.equal(resolveInitialSettingsTab('fun', 'stickers'), 'stickers');
  assert.equal(resolveInitialSettingsTab('personal', 'remind'), 'remind');
  assert.equal(resolveInitialSettingsTab('personal', 'invalid'), 'personal');
});

check('nextSettingsTabKey 左右循环切换不越界', () => {
  assert.equal(nextSettingsTabKey('remind', 1), 'personal');
  assert.equal(nextSettingsTabKey('personal', 1), 'stickers');
  assert.equal(nextSettingsTabKey('stickers', 1), 'fun');
  assert.equal(nextSettingsTabKey('fun', 1), 'remind');
  assert.equal(nextSettingsTabKey('remind', -1), 'fun');
  assert.equal(nextSettingsTabKey('fun', -1), 'stickers');
});

check('parseSettingsTabJump 支持对象与 JSON 字符串，默认参数补齐', () => {
  assert.deepEqual(
    parseSettingsTabJump({ group: 'stickers', targetId: ' settings-stickers ' }),
    { group: 'stickers', targetId: 'settings-stickers', delayMs: 160 },
  );
  assert.deepEqual(
    parseSettingsTabJump('{"group":"remind","targetId":"settings-backup","delayMs":200}'),
    { group: 'remind', targetId: 'settings-backup', delayMs: 200 },
  );
});

check('parseSettingsTabJump 允许只切标签不传 targetId', () => {
  assert.deepEqual(parseSettingsTabJump({ group: 'fun' }), {
    group: 'fun',
    targetId: '',
    delayMs: 160,
  });
});

check('parseSettingsTabJump 非法分组或损坏 JSON 返回 null', () => {
  assert.equal(parseSettingsTabJump(null), null);
  assert.equal(parseSettingsTabJump(123), null);
  assert.equal(parseSettingsTabJump(['remind']), null);
  assert.equal(parseSettingsTabJump('{bad json'), null);
  assert.equal(parseSettingsTabJump({ group: 'nope', targetId: 'x' }), null);
});

check('parseSettingsTabJump 对 delayMs 做非负与上限保护', () => {
  assert.equal(parseSettingsTabJump({ group: 'fun', delayMs: -50 })?.delayMs, 160);
  assert.equal(parseSettingsTabJump({ group: 'fun', delayMs: NaN })?.delayMs, 160);
  assert.equal(parseSettingsTabJump({ group: 'fun', delayMs: 99999 })?.delayMs, 2000);
  assert.equal(parseSettingsTabJump({ group: 'fun', delayMs: 0 })?.delayMs, 0);
});

console.log(`settings-groups 全部通过（${count} 项）`);