import assert from 'node:assert/strict';
import {
  SWIPE_ACTION_WIDTH,
  clampSwipeOffset,
  decideSwipeLock,
  resolveSwipeRelease,
} from '../src/lib/swipe-row.ts';

// 方向锁：横向明显占优才锁横向，纵向先动交给滚动
assert.equal(decideSwipeLock(12, 3), 'horizontal');
assert.equal(decideSwipeLock(3, 14), 'vertical');
assert.equal(decideSwipeLock(6, 4), 'none');
assert.equal(decideSwipeLock(12, 11), 'none');

// 边界阻尼
assert.equal(clampSwipeOffset(30), 30);
assert.ok(clampSwipeOffset(400) < 400 && clampSwipeOffset(400) > 120);
assert.ok(clampSwipeOffset(-400) >= -SWIPE_ACTION_WIDTH - 80);

// 松手吸附：右滑过阈值触发完成并归位；左滑过半吸附展开；否则收起
const right = resolveSwipeRelease(95, 0);
assert.equal(right.triggerToggle, true);
assert.equal(right.targetOffset, 0);

const flickRight = resolveSwipeRelease(40, 0.8);
assert.equal(flickRight.triggerToggle, true);

const left = resolveSwipeRelease(-90, 0);
assert.equal(left.keepOpen, true);
assert.equal(left.targetOffset, -SWIPE_ACTION_WIDTH);
assert.equal(left.triggerToggle, false);

const snapBack = resolveSwipeRelease(-30, 0);
assert.equal(snapBack.keepOpen, false);
assert.equal(snapBack.targetOffset, 0);
assert.equal(snapBack.triggerToggle, false);

console.log('swipe-row.test.ts: OK');
