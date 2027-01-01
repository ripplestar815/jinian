import assert from 'node:assert/strict';
import {
  mapMomentPhotoIndices,
  momentPhotosChanged,
  remapPhotoLayoutEntries,
  remapPlacedStickerAnchors,
} from '../src/lib/moment-photo-remap.ts';

// 1. 保留/删除下标映射：删中间 p1 → p2 变 p1
const remap = mapMomentPhotoIndices(['a', 'b', 'c'], ['a', 'c']);
assert.equal(remap.kept.get(0), 0);
assert.equal(remap.kept.get(2), 1);
assert.equal(remap.removed.has(1), true);
// 2. 新增 / 重排
const remap2 = mapMomentPhotoIndices(['a', 'b'], ['b', 'a', 'c']);
assert.equal(remap2.kept.get(0), 1);
assert.equal(remap2.kept.get(1), 0);
assert.equal(remap2.removed.size, 0);

// 3. 摆位：保留照片改下标、被删照片移除、其它随感与文字瓦片不变
const layout = [
  { id: 'm1#p2', x: 1, y: 2, order: 1 },
  { id: 'm1#p0', x: 3, y: 4, order: 2 },
  { id: 'm1#p1', x: 5, y: 6, order: 3 },
  { id: 'm1#text', x: 7, y: 8, order: 4 },
  { id: 'm2#p1', x: 9, y: 10, order: 5 },
];
const r1 = remapPhotoLayoutEntries(layout, 'm1', remap);
assert.equal(r1.changed, true);
assert.deepEqual(r1.entries.map((e) => e.id), ['m1#p1', 'm1#p0', 'm1#text', 'm2#p1']);
assert.equal(r1.entries[0].x, 1);

// 4. 贴纸：保留照片改下标；被删照片置 removed 占位（渲染按同随感剩余瓦片回退），不误贴到别的照片
const stickers = [
  { id: 's1', stickerId: 'k', anchor: 'tile:m1#p2', rx: 0, ry: 0, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 1 },
  { id: 's2', stickerId: 'k', anchor: 'tile:m1#p1', rx: 0, ry: 0, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 2 },
  { id: 's3', stickerId: 'k', anchor: 'tile:m1#p0', rx: 0, ry: 0, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 3 },
  { id: 's4', stickerId: 'k', anchor: 'block:row:m1:2', rx: 0, ry: 0, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 4 },
  { id: 's5', stickerId: 'k', anchor: 'tile:m2#p1', rx: 0, ry: 0, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 5 },
];
const r2 = remapPlacedStickerAnchors(stickers, 'm1', remap);
assert.equal(r2.changed, true);
assert.deepEqual(
  r2.stickers.map((s) => s.anchor),
  ['tile:m1#p1', 'tile:m1#removed', 'tile:m1#p0', 'block:row:m1:2', 'tile:m2#p1'],
);

// 5. 照片未变不标记 changed
assert.equal(momentPhotosChanged(['a', 'b'], ['a', 'b']), false);
assert.equal(momentPhotosChanged(['a', 'b'], ['a', 'c']), true);
const r3 = remapPhotoLayoutEntries(
  [{ id: 'm1#p0', x: 0, y: 0, order: 1 }],
  'm1',
  mapMomentPhotoIndices(['a'], ['a']),
);
assert.equal(r3.changed, false);
const r4 = remapPlacedStickerAnchors([stickers[2]], 'm1', mapMomentPhotoIndices(['a'], ['a']));
assert.equal(r4.changed, false);

console.log('moment-photo-remap.test.ts: OK');
