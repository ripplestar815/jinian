import assert from 'node:assert/strict';
import {
  PHOTO_VIEWER_DOUBLE_TAP_SCALE,
  clampPan,
  clampScale,
  doubleTapTransform,
  pinchScale,
  shouldSwipePhoto,
  stepPhotoIndex,
  zoomTowardPoint,
} from '../src/lib/photo-viewer-math.ts';

const size = { width: 400, height: 800 };

assert.equal(clampScale(0.5), 1);
assert.equal(clampScale(8), 4);
assert.equal(clampScale(Number.NaN), 1);

// 未放大时平移恒为 0，放大后平移限制在可显示范围内
assert.deepEqual(clampPan({ x: 120, y: -300 }, size, 1), { x: 0, y: 0 });
assert.deepEqual(clampPan({ x: 500, y: -900 }, size, 2), { x: 200, y: -400 });

// 捏合比例
assert.equal(pinchScale(1, 100, 200), 2);
assert.equal(pinchScale(3, 100, 300), 4);

// 向焦点缩放与双击切换
const t1 = zoomTowardPoint({ scale: 1, offset: { x: 0, y: 0 } }, 2, { x: 50, y: 0 }, size);
assert.equal(t1.scale, 2);
const dt1 = doubleTapTransform({ scale: 1, offset: { x: 0, y: 0 } }, { x: 0, y: 0 }, size);
assert.equal(dt1.scale, PHOTO_VIEWER_DOUBLE_TAP_SCALE);
const dt2 = doubleTapTransform(dt1, { x: 10, y: 10 }, size);
assert.deepEqual(dt2, { scale: 1, offset: { x: 0, y: 0 } });

// 翻页到头不循环，滑动方向与阈值
assert.equal(stepPhotoIndex(0, -1, 3), 0);
assert.equal(stepPhotoIndex(2, 1, 3), 2);
assert.equal(stepPhotoIndex(1, 1, 3), 2);
assert.equal(stepPhotoIndex(0, 1, 0), 0);
assert.equal(shouldSwipePhoto(-80, 12), 1);
assert.equal(shouldSwipePhoto(90, 20), -1);
assert.equal(shouldSwipePhoto(40, 2), 0);
assert.equal(shouldSwipePhoto(80, 120), 0);

console.log('photo-viewer-math.test.ts: OK');
