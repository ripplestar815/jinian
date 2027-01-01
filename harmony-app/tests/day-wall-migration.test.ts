import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectDayViewerPhotos, dayDividerLabel, groupMomentsByDay, localDayKey, planDayWalls } from '../src/lib/day-wall.ts';
import { planMomentWall } from '../src/lib/moment-wall.ts';
import {
  assignDayDraftCreatedAt,
  buildDayEditRows,
  createDayDraftRow,
  dayDraftHasChanges,
  dayDraftRowCreatedAt,
  isDayDraftRowDirty,
  planDayEditCommit,
  reconcileDraftRowsAfterPartialSave,
} from '../src/lib/day-edit.ts';
import { sortMoments } from '../src/lib/sort.ts';
import { migrateLegacyBoardOffsets, shouldMigrateBoardOffsets } from '../src/lib/photo-layout.ts';
import {
  estimateLegacyPageHeight,
  findMomentFallbackAnchor,
  innerBoardClampBox,
  migratePageAnchoredStickers,
  placementFromStickerCenter,
  previewFromDrag,
  resolveBoardBoxForPoint,
  stickerAnchorMomentId,
  stickerBoardInnerClampBox,
  stickerCenterFromPlacement,
  unionRects,
} from '../src/lib/wall-gesture.ts';
import type { PlacedSticker } from '../src/lib/stickers.ts';
import type { RectBox } from '../src/lib/wall-gesture.ts';
import type { Moment } from '../src/types.ts';

function moment(id: string, isoDate: string, hour = 12, photos = 1): Moment {
  const [y, m, d] = isoDate.split('-').map(Number);
  return {
    id,
    createdAt: new Date(y, m - 1, d, hour, 0, 0).getTime(),
    updatedAt: new Date(y, m - 1, d, hour, 0, 0).getTime(),
    photo: photos > 0 ? 'data:image/jpeg;base64,AAAA' : '',
    photos: Array.from({ length: photos }, (_, i) => `data:image/jpeg;base64,${id}${i}`),
    note: '',
  } as Moment;
}

// 1. 按本地自然日分组，保持传入顺序与组内顺序
const list = [
  moment('m1', '2026-12-27', 19),
  moment('m2', '2026-12-27', 9),
  moment('m3', '2026-12-26', 22),
  moment('m4', '2026-12-25', 8),
];
const groups = groupMomentsByDay(list);
assert.deepEqual(groups.map((g) => g.day), ['2026-12-27', '2026-12-26', '2026-12-25']);
assert.deepEqual(groups[0].moments.map((m) => m.id), ['m1', 'm2']);

// 2. 每天独立 planMomentWall：在另一天加照片不会改变这一天的 blocks / block.id（块锚点更稳）
const before = planDayWalls(list, { wide: false });
const changedList = [...list, moment('m-extra', '2026-12-26', 23, 2)];
const after = planDayWalls(changedList, { wide: false });
const day27Before = before.find((d) => d.day === '2026-12-27')!;
const day27After = after.find((d) => d.day === '2026-12-27')!;
assert.deepEqual(day27After.blocks.map((b) => b.id), day27Before.blocks.map((b) => b.id));
assert.deepEqual(day27After.blocks.map((b) => b.kind), day27Before.blocks.map((b) => b.kind));

// 3. 日期分隔条文案：只保留固定 10 字符短日期「YYYY.MM.DD」，不带星期与「今天 / 昨天 / 明天」，永不省略
const label = dayDividerLabel('2026-12-27');
assert.equal(label.dateText, '2026.12.27');
assert.equal(label.fullText, '2026.12.27');
assert.ok(!('relativeText' in label), 'DayDividerLabel 不含 relativeText 字段');
assert.ok(!('weekText' in label), 'DayDividerLabel 不含 weekText 字段');
assert.equal(dayDividerLabel('2025-01-05').dateText, '2025.01.05');
assert.equal(dayDividerLabel('2026-01-05').dateText.length, 10, '月日补零后恒为 10 个字符');
for (const d of ['2026-12-27', '2026-12-28', '2026-12-29']) {
  const l = dayDividerLabel(d);
  assert.ok(!l.fullText.includes('昨天') && !l.fullText.includes('今天') && !l.fullText.includes('明天'), '不拼相对词条');
  assert.ok(!l.fullText.includes('周'), '不拼星期词条');
}

// 4. 旧整墙手动摆位一次性迁移：只清零 x/y、保留遮挡顺序 order，且迁移函数可重复判断
const legacy = [
  { id: 'm1#p0', x: 0.12, y: -0.3, order: 3 },
  { id: 'm2#p0', x: -0.05, y: 0.4, order: 1 },
];
const migrated = migrateLegacyBoardOffsets(legacy);
assert.deepEqual(migrated.map((e) => [e.x, e.y]), [[0, 0], [0, 0]]);
assert.deepEqual(migrated.map((e) => e.order), [3, 1]);
assert.equal(shouldMigrateBoardOffsets(undefined), true);
assert.equal(shouldMigrateBoardOffsets(null), true);
assert.equal(shouldMigrateBoardOffsets(0), true);
assert.equal(shouldMigrateBoardOffsets(1), false);

// 5. unionRects 与 board 锚点优先级/随感归属
assert.deepEqual(
  unionRects([
    { left: 10, top: 100, width: 300, height: 400 },
    { left: 10, top: 560, width: 300, height: 600 },
  ]),
  { left: 10, top: 100, width: 300, height: 1060 },
);
assert.equal(unionRects([]), null);
assert.equal(stickerAnchorMomentId('board:2026-12-27'), null);
assert.equal(stickerAnchorMomentId('tile:m1#p0'), 'm1');

// 6. block 锚点失锚时回退到同一随感的 tile 锚点，而不是掉到页面比例坐标
const anchors = new Map<string, RectBox>([
  ['tile:m1#p0', { left: 30, top: 200, width: 140, height: 170 }],
  ['tile:m2#p0', { left: 200, top: 640, width: 130, height: 160 }],
  ['board:2026-12-27', { left: 10, top: 180, width: 340, height: 300 }],
  ['header', { left: 0, top: 0, width: 360, height: 90 }],
]);
const fallbackAnchor = findMomentFallbackAnchor(anchors, 'm1');
assert.equal(fallbackAnchor, 'tile:m1#p0');
const orphanBlockItem: PlacedSticker = {
  id: 's-orphan',
  stickerId: 'custom1',
  anchor: 'block:row:m1:3',
  rx: 0.5,
  ry: 0.5,
  fx: 0.5,
  fy: 0.05,
  scale: 1,
  rotation: 0,
  z: 1,
};
const pageBox: RectBox = { left: 0, top: 0, width: 360, height: 2000 };
const centerWithFallback = stickerCenterFromPlacement(
  orphanBlockItem,
  anchors,
  pageBox,
  40,
  40,
  true,
  { left: 10, top: 180, width: 340, height: 900 },
  fallbackAnchor,
)!;
assert.ok(Math.abs(centerWithFallback.y - 285) < 1, `block 失锚应落在随感首张照片附近而非 fy 页面比例处，实得 y=${centerWithFallback.y}`);
// 不传 fallback 时保持旧行为不变（兼容现有单测与调用方）
const centerLegacy = stickerCenterFromPlacement(
  orphanBlockItem,
  anchors,
  pageBox,
  40,
  40,
  true,
)!;
assert.ok(Math.abs(centerLegacy.y - 100) < 1);

// 7. page 锚点贴纸一次性迁移到最近内容锚点：之后无论页面高度怎么加高都不再漂移
const pageItems: PlacedSticker[] = [
  { id: 'sp', stickerId: 'custom1', anchor: 'page', rx: 110 / 360, ry: 250 / 1200, fx: 110 / 360, fy: 250 / 1200, scale: 1, rotation: 5, z: 2 },
  { id: 'stile', stickerId: 'custom1', anchor: 'tile:m2#p0', rx: 0.2, ry: 0.3, fx: 0.5, fy: 0.5, scale: 1, rotation: 0, z: 3 },
];
const mig1 = migratePageAnchoredStickers(pageItems, anchors, { left: 0, top: 0, width: 360, height: 1200 });
assert.equal(mig1.changed, true);
const migratedPageItem = mig1.next.find((i) => i.id === 'sp')!;
assert.notEqual(migratedPageItem.anchor, 'page');
assert.equal(mig1.next.find((i) => i.id === 'stile')!.anchor, 'tile:m2#p0');
// 模拟加入更多日期木板后页面总高从 1200 涨到 3600，pageBox 变了但贴纸中心不动
const beforeTaller = stickerCenterFromPlacement(migratedPageItem, anchors, { left: 0, top: 0, width: 360, height: 1200 }, 40, 40, false, { left: 0, top: 0, width: 360, height: 4000 })!;
const afterTaller = stickerCenterFromPlacement(migratedPageItem, anchors, { left: 0, top: 0, width: 360, height: 3600 }, 40, 40, false, { left: 0, top: 0, width: 360, height: 4000 })!;
assert.ok(Math.hypot(beforeTaller.x - afterTaller.x, beforeTaller.y - afterTaller.y) < 1e-9, '迁移后的贴纸不再随页面总高漂移');

// 8. 贴纸限制在单块木板内框：无论拖到哪、legacy 落点在日期分隔缝、松手反推，都不进日期之间
const boardA: RectBox = { left: 14, top: 120, width: 332, height: 280 }; // 底边 400
const boardB: RectBox = { left: 14, top: 476, width: 332, height: 280 }; // 顶边 476（中间 400..476 是日期分隔区）
const twoBoards: RectBox[] = [boardA, boardB];
const fullWallUnion: RectBox = { left: 14, top: 120, width: 332, height: 636 };

assert.equal(resolveBoardBoxForPoint(twoBoards, 100, 200), boardA, '点在板 A 内归板 A');
assert.equal(resolveBoardBoxForPoint(twoBoards, 100, 600), boardB, '点在板 B 内归板 B');
assert.equal(resolveBoardBoxForPoint(twoBoards, 100, 418), boardA, '分隔区偏上归板 A');
assert.equal(resolveBoardBoxForPoint(twoBoards, 100, 464), boardB, '分隔区偏下归板 B');
assert.equal(
  resolveBoardBoxForPoint(twoBoards, 100, 438, boardB),
  boardB,
  '分隔区正中与两板等距时归 preferred，不横跳',
);

const innerA = innerBoardClampBox(boardA, 10);
assert.deepEqual(innerA, { left: 24, top: 130, width: 312, height: 260 });
assert.ok(innerA.top + innerA.height < 400, '内框底边严格高于日期分隔区顶边');

// 8a. 手指一路拖到下一天（指针到 y=640），贴纸中心与整张贴纸仍被钳在板 A 内框里
const draggedPose = previewFromDrag(
  { pointer: { x: 180, y: 250 }, center: { x: 180, y: 260 }, scale: 1, rotation: 0 },
  { x: 180, y: 640 },
  80,
  80,
  pageBox,
  innerA,
);
assert.ok(draggedPose.top <= innerA.top + innerA.height - 40, '拖动到底贴纸底边也不越过板 A 内框');
assert.ok(draggedPose.top >= innerA.top + 40, '贴纸顶边也在板 A 内框里');

// 8b. legacy 已存在的「卡在日期缝里」的贴纸，渲染时自动收进最近的木板（这里归偏上的板 A）
const gapItem: PlacedSticker = {
  id: 's-gap',
  stickerId: 'custom1',
  anchor: 'board:2026-12-27',
  rx: 0.5,
  ry: 1.12, // 120 + 1.12*280 = 433.6 → 正好落在日期分隔区里
  fx: 0.5,
  fy: 0.2,
  scale: 1,
  rotation: 0,
  z: 1,
};
const boardAnchorsMap = new Map<string, RectBox>([
  ['board:2026-12-27', boardA],
  ['board:2026-12-26', boardB],
]);
const gapFixed = stickerCenterFromPlacement(
  gapItem,
  boardAnchorsMap,
  pageBox,
  80,
  80,
  true,
  fullWallUnion,
  undefined,
  twoBoards,
)!;
assert.ok(gapFixed.y <= innerA.top + innerA.height - 40, `卡在缝里的旧贴纸应收进板 A，实得 y=${gapFixed.y}`);
assert.ok(gapFixed.y + 40 < 400, '贴纸下边缘绝不压到日期分隔区');

// 8c. 松手持久化 → 反推位置与拖动位置一致（同一内框钳制，零跳变/不抖动）
const targetCx = 180;
const targetCy = innerA.top + innerA.height - 60; // 板 A 底部偏下合法位置
const savedFromDrop = placementFromStickerCenter(
  gapItem,
  targetCx,
  targetCy,
  1,
  0,
  boardAnchorsMap,
  pageBox,
);
const restoredAfterDrop = stickerCenterFromPlacement(
  savedFromDrop,
  boardAnchorsMap,
  pageBox,
  80,
  80,
  true,
  fullWallUnion,
  undefined,
  twoBoards,
)!;
assert.ok(Math.hypot(restoredAfterDrop.x - targetCx, restoredAfterDrop.y - targetCy) < 0.5, '松手保存后位置不跳变');

// 8d. 新贴纸落点若在日期分隔正中，也只会落进其中一块板的内框，不落在缝上
const midBox = stickerBoardInnerClampBox(twoBoards, 180, 438, fullWallUnion);
assert.ok(midBox.height === innerA.height);
assert.ok(midBox.top + midBox.height <= 400 || midBox.top >= 476, '内框整体属于某一块木板，不跨日期缝');

// 9. 大图预览合并当天所有批次的照片（跨批次连看、跳过纯文字、点哪张定位哪张、不串其它天）
{
  const b1 = moment('batch1', '2026-12-29', 8, 3);
  const b2 = moment('batch2', '2026-12-29', 13, 5);
  const noteOnly = moment('note-only', '2026-12-29', 15, 0);
  const b3 = moment('batch3', '2026-12-29', 21, 2);
  const otherDay = moment('other-day', '2026-12-28', 10, 4);
  const walls = planDayWalls([b1, b2, noteOnly, b3, otherDay], { wide: false });
  const d29 = walls.find((w) => w.day === '2026-12-29')!;
  const d28 = walls.find((w) => w.day === '2026-12-28')!;
  assert.equal(localDayKey(b2.createdAt), '2026-12-29');

  const d29PhotoTiles = d29.blocks.flatMap((b) => b.tiles).filter((t) => t.kind === 'photo' && t.photo);
  assert.equal(d29PhotoTiles.length, 10, '当天 3+5+2=10 张照片都在木板里');
  const tappedTile = d29PhotoTiles.find((t) => t.momentId === b3.id)!;
  const { photos, index } = collectDayViewerPhotos(d29.blocks, tappedTile.id);
  assert.equal(photos.length, 10, '大图列表包含同一天全部批次的 10 张照片，不再只看当前随感一批');
  assert.ok(photos.every((p) => localDayKey(p.createdAt) === '2026-12-29'), '不混入其它天的照片');
  assert.deepEqual(photos.map((p) => p.src), d29PhotoTiles.map((t) => t.photo!), '大图顺序与木板瓦片顺序一致');
  assert.equal(photos[index].tileId, tappedTile.id, 'index 精确落在被点击的那张照片上');
  assert.equal(photos[index].src, tappedTile.photo);
  assert.equal(photos[index].momentId, b3.id);

  // 找不到传入 tileId 时兜底 index=0；纯文字瓦片 id 不在照片集里时也安全回退
  const fallbackIdx = collectDayViewerPhotos(d29.blocks, 'non-existent-tile').index;
  assert.equal(fallbackIdx, 0);

  // 28 号当天木板只有 4 张自己的照片
  const d28Res = collectDayViewerPhotos(d28.blocks, d28.blocks[0].tiles[0].id);
  assert.equal(d28Res.photos.length, 4);
  assert.ok(d28Res.photos.every((p) => p.momentId === otherDay.id));
}

// 10. 单图日 A：当天总共只有 1 张照片时收成 50%（宽屏 40%）普通卡；planMomentWall 默认行为与多图日完全不变
{
  const singleOnly = [moment('single-1', '2026-12-30', 12, 1)];
  const phonePlan = planDayWalls(singleOnly, { wide: false })[0];
  const phonePhotoTile = phonePlan.blocks.flatMap((b) => b.tiles).find((t) => t.kind === 'photo')!;
  assert.equal(phonePhotoTile.size, 'small');
  assert.equal(phonePhotoTile.width, 50);
  assert.equal(phonePhotoTile.showCaption, false);
  const widePlan = planDayWalls(singleOnly, { wide: true })[0];
  assert.equal(widePlan.blocks.flatMap((b) => b.tiles).find((t) => t.kind === 'photo')!.width, 40);

  // 直接调 planMomentWall 单图仍是原有 hero 主图（64%），单图日紧凑只作用于按天木板
  const rawSingle = planMomentWall(singleOnly, { wide: false });
  assert.equal(rawSingle.flatMap((b) => b.tiles).find((t) => t.kind === 'photo')!.width, 64);

  // 同一天分两批各导入 1 张（共 2 张照片）→ 不触发单图日 A，排布与普通 planMomentWall 完全一致
  const twoBatches = [moment('two-a', '2026-12-31', 9, 1), moment('two-b', '2026-12-31', 19, 1)];
  const dayPlan2 = planDayWalls(twoBatches, { wide: false })[0];
  assert.deepEqual(dayPlan2.blocks, planMomentWall(twoBatches, { wide: false }));
}

// 11. P1-1 / P1-2 旧 page 贴纸迁移：按旧单墙高度精估，不等旧板齐、有内容锚点才迁移，迁移后不漂到页脚/顶部
{
  const slices = [
    { outerTopInPage: 80, clientHeight: 340, paddingTop: 16, paddingBottom: 18 },
    { outerTopInPage: 480, clientHeight: 340, paddingTop: 16, paddingBottom: 18 },
    { outerTopInPage: 880, clientHeight: 340, paddingTop: 16, paddingBottom: 18 },
    { outerTopInPage: 1280, clientHeight: 340, paddingTop: 16, paddingBottom: 18 },
  ];
  const fallbackH = 1680; // 含新日期分隔条与多块木板边框后的新页面高
  const legacyH = estimateLegacyPageHeight(slices, fallbackH, 16);
  // 80 + 6 + 16 + 4*(340-16-18)=1224 + 3*16=48 + 18 + 6 + 20 = 1418
  assert.ok(Math.abs(legacyH - 1418) < 1e-6, `旧单墙高度精估为 1418，实得 ${legacyH}`);
  assert.ok(legacyH < fallbackH - 200, '精估值明显小于累加新多板与分隔缝的虚高，避免底部贴纸往下漂');
  assert.equal(estimateLegacyPageHeight([], fallbackH), fallbackH, '无木板时安全回退 fallback');
  assert.equal(
    estimateLegacyPageHeight([{ outerTopInPage: 0, clientHeight: 50, paddingTop: 16, paddingBottom: 18 }], fallbackH),
    fallbackH,
    '估算异常过小（<=200）时回退 fallback',
  );

  // 模拟页面锚点：第 1～4 块板上各有内容锚点，顶部有 header
  const contentAnchors = new Map<string, RectBox>([
    ['header', { left: 14, top: 0, width: 332, height: 56 }],
    ['tile:old1#p0', { left: 24, top: 110, width: 150, height: 180 }],
    ['tile:old2#p0', { left: 24, top: 510, width: 150, height: 180 }],
    ['tile:old3#p0', { left: 24, top: 910, width: 150, height: 180 }],
    ['tile:old4#p0', { left: 24, top: 1310, width: 180, height: 170 }],
  ]);
  const oldBottomSticker: PlacedSticker = {
    id: 'legacy-bottom-sticker',
    stickerId: 'custom1',
    anchor: 'page',
    rx: 0.35,
    ry: (1395 / legacyH), // 在旧单墙里位于约 y=1395（第 4 天木板附近）
    fx: 0.5,
    fy: 0.5,
    scale: 1,
    rotation: 0,
    z: 1,
  };
  // 当前页 pageBox 是新多板总高（虚高 1680），但迁移用 legacyHeight 作旧基准
  const legacyPageBox = { left: 0, top: 0, width: 360, height: legacyH };
  const res = migratePageAnchoredStickers([oldBottomSticker], contentAnchors, legacyPageBox);
  assert.equal(res.changed, true);
  const moved = res.next[0];
  assert.notEqual(moved.anchor, 'page');
  assert.notEqual(moved.anchor, 'header', '底部旧贴纸绝不能漂到页面顶部 header');
  assert.equal(moved.anchor, 'tile:old4#p0', '底部旧贴纸应吸附到它原本所在的最后一天照片锚点');

  // 静态契约：StickerDecor 迁移 effect 有 loading/boards/content-anchor 三重守卫，且全在标记已迁移之前
  const decorSrc = readFileSync(new URL('../src/components/StickerDecor.tsx', import.meta.url), 'utf8');
  assert.ok(decorSrc.includes('if (!loaded || loading || filtering || pageAnchorMigratedRef.current) return;'));
  const lastMarkIdx = decorSrc.lastIndexOf('pageAnchorMigratedRef.current = true');
  assert.ok(decorSrc.indexOf('if (boards.length === 0) return;') < lastMarkIdx);
  assert.ok(decorSrc.indexOf('if (!hasContentAnchor) return;') < lastMarkIdx);
  assert.ok(decorSrc.indexOf('estimateLegacyPageHeight(') < lastMarkIdx, '用旧单墙估算高度做迁移基准后才标记已迁移');
}

// 12. 照片墙「图片归图片、文字纸片归文字纸片」分开 + 「编辑这一天」草稿纯逻辑 + 长按守卫静态契约
{
  const mA = moment('mix-a', '2026-12-31', 9, 3);
  mA.note = '早上的云像棉花糖';
  const mB = moment('mix-b', '2026-12-31', 12, 1);
  mB.note = '午后的光';
  const mC = moment('mix-c', '2026-12-31', 15, 1); // 纯照片无文字
  const mD = moment('mix-d', '2026-12-31', 20, 0); // 纯文字
  mD.note = '睡前一句话';

  const plan = planDayWalls([mA, mB, mC, mD], { wide: false })[0];
  const photoTiles = plan.blocks.flatMap((b) => b.tiles).filter((t) => t.kind === 'photo');
  assert.deepEqual(
    photoTiles.map((t) => t.id),
    ['mix-a#p0', 'mix-a#p1', 'mix-a#p2', 'mix-b#p0', 'mix-c#p0'],
    '所有照片瓦片 id 与顺序保持不变（手动摆位与照片贴纸锚点不丢）',
  );
  assert.ok(photoTiles.every((t) => t.showCaption === false), '按天木板上照片卡一律纯图片、不挂 caption 文字');
  assert.ok(
    plan.blocks.every((b) => b.rows.every((row) => row.every((t) => t.kind !== 'photo' || !t.showCaption))),
    'cluster 的 rows 内照片瓦片同样关掉 caption',
  );

  const noteBlockIds = plan.blocks.filter((b) => b.kind === 'note').map((b) => b.id);
  assert.deepEqual(noteBlockIds, ['note:mix-a', 'note:mix-b', 'note:mix-d'], '有文字的随感各一张独立纸片，无文字不产空纸片，纯文字不重复');
  const allNoteTiles = plan.blocks.flatMap((b) => b.tiles).filter((t) => t.kind === 'note');
  assert.ok(allNoteTiles.every((t) => t.photo === null && t.photoIndex === -1 && t.id === `${t.momentId}#text`));

  // 1A：文字纸片紧跟在它所属的那组照片块后面
  const idxClusterA = plan.blocks.findIndex((b) => b.id === 'cluster:mix-a');
  const idxNoteA = plan.blocks.findIndex((b) => b.id === 'note:mix-a');
  assert.equal(idxClusterA, 0);
  assert.equal(idxNoteA, idxClusterA + 1, '多图簇的文字纸片紧跟该簇后面');
  const idxNoteB = plan.blocks.findIndex((b) => b.id === 'note:mix-b');
  assert.ok(plan.blocks[idxNoteB - 1].tiles.some((t) => t.id === 'mix-b#p0'), '单图随感的文字纸片紧跟包含其照片的照片组后面');
  assert.ok(idxNoteB < plan.blocks.findIndex((b) => b.id === 'note:mix-d'));

  // 大图连看只收照片、忽略文字纸片
  const viewer = collectDayViewerPhotos(plan.blocks, 'mix-c#p0');
  assert.equal(viewer.photos.length, 5);
  assert.equal(viewer.photos[viewer.index].tileId, 'mix-c#p0');

  // 单张照片 + 文字：照片仍收成 50% 纯图卡，文字独立成纸片紧随其后
  const singleMix = moment('s-mix', '2026-12-31', 10, 1);
  singleMix.note = '一张也有话要说';
  const sPlan = planDayWalls([singleMix], { wide: false })[0];
  const sPhoto = sPlan.blocks.flatMap((b) => b.tiles).find((t) => t.kind === 'photo')!;
  assert.equal(sPhoto.width, 50);
  assert.equal(sPhoto.showCaption, false);
  assert.equal(sPlan.blocks[1].id, 'note:s-mix');
  assert.equal(sPlan.blocks[1].tiles[0].kind, 'note');

  // day-edit 草稿：补记时间落在当天
  const nowTs = moment('now', '2027-01-01', 15, 0).createdAt;
  assert.equal(dayDraftRowCreatedAt('2027-01-01', nowTs), nowTs);
  assert.equal(localDayKey(dayDraftRowCreatedAt('2026-12-31', nowTs)), '2026-12-31');

  // 初始无改动；给原本无文字的单照片补文字只 upsert 这一条且保留原 createdAt/id
  const rows = buildDayEditRows([mB, mC]);
  assert.equal(dayDraftHasChanges(rows), false);
  assert.equal(planDayEditCommit(rows, nowTs).savedCount, 0);
  rows[1] = { ...rows[1], note: '补上一句话' };
  assert.equal(isDayDraftRowDirty(rows[1]), true);
  const p1 = planDayEditCommit(rows, nowTs);
  assert.equal(p1.savedCount, 1);
  assert.equal(p1.deletedCount, 0);
  assert.equal(p1.upserts[0].id, 'mix-c');
  assert.equal(p1.upserts[0].note, '补上一句话');
  assert.equal(p1.upserts[0].createdAt, mC.createdAt);

  // 标记删除可单独生成 deletes（软删除 id），与 upsert 一起返回
  rows[0] = { ...rows[0], markedDelete: true };
  const p2 = planDayEditCommit(rows, nowTs);
  assert.deepEqual(p2.deletes, ['mix-b']);
  assert.equal(p2.deletedCount, 1);
  assert.equal(p2.savedCount, 1);

  // 校验原子性：未标记删除的空行拦截整次提交，不先删别的条目
  rows[1] = { ...rows[1], photos: [], note: '   ' };
  const p3 = planDayEditCommit(rows, nowTs);
  assert.equal(p3.invalidRowIndex, 1);
  assert.equal(p3.upserts.length, 0);
  assert.deepEqual(p3.deletes, []);
  rows[1] = { ...rows[1], markedDelete: true };
  const p4 = planDayEditCommit(rows, nowTs);
  assert.equal(p4.invalidRowIndex, null);
  assert.deepEqual(p4.deletes.sort(), ['mix-b', 'mix-c']);

  // 新建补记：空白新行不算未保存改动；填了文字后保存生成目标 day 的新 Moment
  const newRow = createDayDraftRow('2026-12-31', 'new-fixed-id', nowTs);
  assert.equal(dayDraftHasChanges([newRow]), false);
  assert.equal(newRow.markedDelete, false);
  newRow.note = '  补记冬天  ';
  assert.equal(dayDraftHasChanges([newRow]), true);
  const p5 = planDayEditCommit([newRow], nowTs);
  assert.equal(p5.savedCount, 1);
  assert.equal(p5.upserts[0].id, 'new-fixed-id');
  assert.equal(p5.upserts[0].note, '补记冬天');
  assert.equal(p5.upserts[0].photo, '');
  assert.equal(localDayKey(p5.upserts[0].createdAt), '2026-12-31');
  // 新建后又标删除：不创建也不产生删除请求
  newRow.markedDelete = true;
  assert.equal(planDayEditCommit([newRow], nowTs).upserts.length, 0);
  assert.equal(planDayEditCommit([newRow], nowTs).deletes.length, 0);

  // 静态契约：分隔条无 relativeText、编辑按钮与导出同组、弹层长按不再触发外层贴纸管理
  const mvSrc = readFileSync(new URL('../src/components/MomentsView.tsx', import.meta.url), 'utf8');
  assert.ok(!mvSrc.includes('relativeText'), 'MomentsView 不再渲染 relativeText');
  assert.ok(!mvSrc.includes('weekText') && !mvSrc.includes('moment-day-week'), 'MomentsView 分隔条不再渲染星期');
  const tapeSrc = mvSrc.slice(mvSrc.indexOf('className="moment-day-tape"'), mvSrc.indexOf('className="moment-day-pencil"'));
  assert.ok(!tapeSrc.includes('moment-day-week') && tapeSrc.includes('{label.dateText}'), '黄色胶带内只剩 dateText');
  const cssText = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const tapeRule = cssText.slice(cssText.indexOf('.moment-day-tape {'), cssText.indexOf('.moment-day-tape-rib'));
  assert.ok(tapeRule.includes('flex: 0 0 auto;'), '黄色胶带 flex 不收缩，避免内部日期被挤');
  const dateRule = cssText.slice(cssText.indexOf('.moment-day-date {'), cssText.indexOf('.moment-day-pencil {'));
  assert.ok(!dateRule.includes('text-overflow') && !dateRule.includes('overflow: hidden'), '日期文本不再设置省略号截断');
  assert.ok(mvSrc.includes('className="moment-day-actions"') && mvSrc.includes('className="moment-day-edit"'));
  assert.ok(mvSrc.indexOf('className="moment-day-edit"') < mvSrc.indexOf('className="moment-day-export"'), '编辑按钮在导出左边');
  assert.ok(mvSrc.includes('moments={editDayMoments}'), '编辑面板接收未过滤的当天完整随感');
  const blankDownSrc = mvSrc.slice(mvSrc.indexOf('function handlePagePointerDown'), mvSrc.indexOf('function handlePagePointerMove'));
  assert.ok(blankDownSrc.includes('overlayOpenRef.current'), '弹层打开时 handlePagePointerDown 直接拦截');
  assert.ok(blankDownSrc.includes('!pageRef.current?.contains(target)'), 'Portal 到 body 的非 DOM 子节点不启动空白长按');
  assert.ok(blankDownSrc.includes('current !== session || overlayOpenRef.current'), '长按计时回调二次检查弹层状态');
  const beginPhotoSrc = mvSrc.slice(mvSrc.indexOf('function beginPhotoPress'), mvSrc.indexOf('function cancelBlankPress'));
  assert.ok(beginPhotoSrc.includes('overlayOpenRef.current'), '弹层打开时禁止底层照片开始拖拽按压');
  assert.ok(mvSrc.includes('if (decorating) setDecorating(false);'), '打开导出/编辑时自动退出贴纸装饰模式收起托盘');

  const sheetSrc = readFileSync(new URL('../src/components/DayBoardExportSheet.tsx', import.meta.url), 'utf8');
  assert.ok(!sheetSrc.includes('label.relativeText'), '导出弹层副标题也不拼 relativeText');
  assert.ok(sheetSrc.includes('onPointerDown={(e) => e.stopPropagation()}'), '导出浮层拦截 pointerdown 冒泡');
  assert.ok(sheetSrc.includes('onContextMenu='), '导出浮层拦截 contextmenu 长按系统菜单');

  const editSheetSrc = readFileSync(new URL('../src/components/DayMomentsEditSheet.tsx', import.meta.url), 'utf8');
  assert.ok(!sheetSrc.includes('weekText') && !editSheetSrc.includes('weekText'), '导出与编辑弹层也不显示星期');
  assert.ok(editSheetSrc.includes('return false;'), '编辑弹层返回守卫在确认放弃态继续拦截而不是穿透关闭');
  assert.ok(!editSheetSrc.includes('timeOfDayLabel') && !editSheetSrc.includes('待删除 ·'), '编辑弹层条目不再标注时间，避免补记后时间顺序看起来错乱');
  assert.ok(editSheetSrc.includes('confirmDiscardRef.current') && editSheetSrc.includes('setConfirmDiscard(false)'), '连续返回/取消只退出放弃确认，不直接丢弃草稿');
  const makerSrc = readFileSync(new URL('../src/components/StickerMaker.tsx', import.meta.url), 'utf8');
  assert.ok(makerSrc.includes('savingRef.current') && makerSrc.includes('if (savingRef.current) return false;'), '贴纸工坊保存中拦截系统返回');
  const storeSrc = readFileSync(new URL('../src/lib/photo-layout-store.ts', import.meta.url), 'utf8');
  assert.ok(storeSrc.includes('runTx([STORE_META]') && storeSrc.includes('store.put({ key: PHOTO_LAYOUT_KEY, value: entries })') && storeSrc.includes('store.put({ key: PHOTO_LAYOUT_BOARD_V2_KEY, value: 1 })'), '摆位与 boardV2 标记放同一事务写入');
  assert.ok(storeSrc.includes('版本标记瞬时读失败不能当作旧版'), '读版本标记失败时不迁移清零');
  for (const token of ['保存这一天', '给这一天补一条随感', '撤销删除', 'registerBackCloser', 'planDayEditCommit', 'fileToPhoto', '回收站']) {
    assert.ok(editSheetSrc.includes(token), `DayMomentsEditSheet 应包含 ${token}`);
  }

  // 13. 外部复查收口：补记时间戳唯一且顺序稳定、空白新行不拦保存、contextmenu 不拦输入框、部分写入重试标删无残留、文字纸片紧凑省略
  {
    // #1 过去某天连续补多条：时间戳严格递减、互不重合、全部落在当天，sortMoments 后顺序与抽屉一致
    const pastDay = '2026-12-31';
    const existLate = moment('exist-late', pastDay, 15, 1);
    const existEarly = moment('exist-early', pastDay, 9, 1);
    const baseNow = new Date(2027, 0, 1, 15, 0, 0).getTime();
    let editRows = buildDayEditRows([existLate, existEarly]);
    for (let k = 1; k <= 3; k += 1) {
      editRows = assignDayDraftCreatedAt(
        [...editRows, createDayDraftRow(pastDay, `past-new-${k}`, baseNow)],
        pastDay,
        baseNow,
      );
    }
    for (let i = 1; i < editRows.length; i += 1) {
      assert.ok(editRows[i - 1].createdAt > editRows[i].createdAt, `抽屉第 ${i} 行时间应严格早于上一行`);
    }
    assert.equal(new Set(editRows.map((r) => r.createdAt)).size, editRows.length, '所有行 createdAt 互不重合');
    assert.ok(editRows.every((r) => localDayKey(r.createdAt) === pastDay), '新建补记时间戳都落在过去当天');
    assert.equal(editRows[0].createdAt, existLate.createdAt);
    assert.equal(editRows[1].createdAt, existEarly.createdAt);
    editRows[2].note = '补记一';
    editRows[3].note = '补记二';
    editRows[4].note = '补记三';
    const pastPlan = planDayEditCommit(editRows, baseNow);
    assert.equal(pastPlan.upserts.length, 3);
    assert.equal(pastPlan.invalidRowIndex, null);
    const rebuiltMoments = [
      ...[existLate, existEarly].map((m) => ({ ...m })),
      ...pastPlan.upserts,
    ].sort(sortMoments);
    assert.deepEqual(rebuiltMoments.map((m) => m.id), editRows.map((r) => r.id), '保存排序后与抽屉从上到下顺序完全一致');

    // 今天的新行追加在抽屉底部时时间早于当天已有行，不会跳到当天顶部；放在最上方时用当前时刻
    const todayDay = '2027-01-01';
    const todayLate = moment('today-late', todayDay, 14, 1);
    const todayEarly = moment('today-early', todayDay, 10, 1);
    const todayRowsBottom = assignDayDraftCreatedAt(
      [...buildDayEditRows([todayLate, todayEarly]), createDayDraftRow(todayDay, 'today-new-bottom', baseNow)],
      todayDay,
      baseNow,
    );
    assert.ok(todayRowsBottom[2].createdAt < todayEarly.createdAt, '抽屉底部的新行保存后仍在底部不往上跳');
    const todayRowsTop = assignDayDraftCreatedAt(
      [createDayDraftRow(todayDay, 'today-new-top', baseNow), ...buildDayEditRows([todayLate, todayEarly])],
      todayDay,
      baseNow,
    );
    assert.equal(todayRowsTop[0].createdAt, baseNow, '放在最上方的新行用当前时刻');
    assert.ok(todayRowsTop[0].createdAt > todayRowsTop[1].createdAt);

    // #2 空白新建行不再拦截整次保存，也不产生 upsert；已有行被清空仍然原子拦截
    const e1 = moment('keep-dirty', pastDay, 16, 1);
    const e2 = moment('mark-del', pastDay, 11, 1);
    const filledNew = createDayDraftRow(pastDay, 'filled-new', baseNow);
    filledNew.note = '有内容的新行';
    const blankNew = createDayDraftRow(pastDay, 'blank-new', baseNow);
    const mixedRows = [
      { ...buildDayEditRows([e1])[0], note: '改了字' },
      blankNew,
      { ...buildDayEditRows([e2])[0], markedDelete: true },
      filledNew,
    ];
    assert.equal(dayDraftHasChanges(mixedRows), true);
    const mixedPlan = planDayEditCommit(mixedRows, baseNow);
    assert.equal(mixedPlan.invalidRowIndex, null, '空白新建行不触发 invalidRowIndex');
    assert.deepEqual(mixedPlan.upserts.map((u) => u.id).sort(), ['filled-new', 'keep-dirty'].sort());
    assert.deepEqual(mixedPlan.deletes, ['mark-del']);
    assert.equal(mixedPlan.savedCount, 2);
    assert.equal(mixedPlan.deletedCount, 1);
    // 只有一列完全空白的新建补记时点保存：计划为空（UI 层静默关闭，不写任何数据）
    const onlyBlankPlan = planDayEditCommit([blankNew], baseNow);
    assert.equal(onlyBlankPlan.invalidRowIndex, null);
    assert.equal(onlyBlankPlan.upserts.length, 0);
    assert.equal(onlyBlankPlan.deletes.length, 0);

    // #4 部分 upsert 成功后第二条失败：同步已落库行快照，重试不重复写、标删除能真正删掉已写入的新行
    const nA = createDayDraftRow(pastDay, 'partial-A', baseNow);
    nA.note = '第一条新补记';
    const nB = createDayDraftRow(pastDay, 'partial-B', baseNow);
    nB.note = '第二条新补记';
    const firstPlan = planDayEditCommit([nA, nB], baseNow);
    assert.equal(firstPlan.upserts.length, 2);
    // 模拟第一条 onSave 成功、第二条抛错后回写
    const reconciled = reconcileDraftRowsAfterPartialSave([nA, nB], [firstPlan.upserts[0]]);
    assert.equal(reconciled[0].isNew, false);
    assert.ok(reconciled[0].base && reconciled[0].base.id === 'partial-A');
    assert.equal(isDayDraftRowDirty(reconciled[0]), false, '已落库行 base 更新后不再算脏');
    const retrySame = planDayEditCommit(reconciled, baseNow + 100);
    assert.deepEqual(retrySame.upserts.map((u) => u.id), ['partial-B'], '直接重试只补写未成功的第二条');
    const markedAfterFail = [{ ...reconciled[0], markedDelete: true }, reconciled[1]];
    const delPlan = planDayEditCommit(markedAfterFail, baseNow + 200);
    assert.ok(delPlan.deletes.includes('partial-A'), '已落库新行随后标删除必须进入 deletes，不残留');

    // #3 contextmenu 只在非输入框区域 preventDefault，textarea 长按选字/粘贴可用
    const ctxIdx = editSheetSrc.indexOf('onContextMenu={(e) => {');
    const ctxBlock = editSheetSrc.slice(ctxIdx, editSheetSrc.indexOf('}}', ctxIdx) + 2);
    assert.ok(ctxBlock.includes("closest('input, textarea')"), '编辑弹层 contextmenu 排除 input/textarea');
    assert.ok(ctxBlock.includes('e.stopPropagation()'), '编辑弹层 contextmenu 仍阻止冒泡');
    assert.ok(ctxIdx >= 0 && editSheetSrc.indexOf('e.preventDefault();', ctxIdx) > editSheetSrc.indexOf("closest('input, textarea')", ctxIdx), '输入框不执行 preventDefault');

    // 文字纸片紧凑化：宽度收窄、短内容自适应矮卡片、最多 2 行省略、点击进详情看全文；导出同步 2 行省略
    const noteFixtures = [
      { ...moment('n-short', '2026-12-30', 18, 1), note: '今天很开心', photos: ['data:image/jpeg;base64,1'], photo: 'data:image/jpeg;base64,1' },
      { ...moment('n-long', '2026-12-30', 12, 1), note: '这是一段很长很长的话，超过两行以后应该只显示两行省略号，点进去才能看到完整的文字内容，避免文字纸片把整面照片墙撑得很高', photos: ['data:image/jpeg;base64,2'], photo: 'data:image/jpeg;base64,2' },
      { ...moment('n-only', '2026-12-30', 9, 0), note: '纯文字的小纸条也要小巧', photo: '', photos: [] },
    ];
    const compactPlan = planDayWalls(noteFixtures, { wide: false })[0];
    const compactNoteTiles = compactPlan.blocks.flatMap((b) => b.tiles).filter((t) => t.kind === 'note');
    assert.equal(compactNoteTiles.length, 3, '每条有文字的随感仍然各有一张纸片');
    assert.ok(compactNoteTiles.every((t) => t.width >= 47 && t.width <= 55), `纸片宽度应收窄到 47~55%，实际 ${compactNoteTiles.map((t) => t.width)}`);
    assert.ok(compactNoteTiles.every((t) => t.showCaption === false && t.id.endsWith('#text')), '纸片瓦片 id 与无 caption 契约不变');
    assert.ok(planMomentWall(noteFixtures, { wide: false }).filter((b) => b.kind === 'note').every((b) => b.tiles[0].width >= 58), 'notePaperBlock 默认参数不变，planMomentWall 原行为不回改');

    const cssText2 = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    const noteCardTileRule = cssText2.slice(cssText2.indexOf(".moment-tile[data-kind='note'] {"), cssText2.indexOf(".moment-tile[data-kind='note'] .moment-pin"));
    assert.ok(noteCardTileRule.includes('min-height: 0'), '文字纸片卡片不再强制 96px 最小高度');
    const noteTextRule = cssText2.slice(cssText2.indexOf('.moment-note-card-text {'), cssText2.indexOf('.moment-note-card-date {'));
    assert.ok(noteTextRule.includes('-webkit-line-clamp: 2;') && noteTextRule.includes('overflow: hidden;'), '纸片正文最多 2 行并以省略号截断');
    assert.ok(!noteTextRule.includes('-webkit-line-clamp: 5'), '不再保留 5 行大纸片');
    assert.ok(mvSrc.includes('else onOpen(moment);'), '点击文字纸片仍走 onOpen 打开该条详情查看全文');

    const renderSrc = readFileSync(new URL('../src/lib/day-export-render.ts', import.meta.url), 'utf8');
    assert.ok(renderSrc.includes('tile.noteLineClamp') && renderSrc.includes('dateTopY'), '导出海报文字纸片按 DOM line-clamp 行数省略绘制');
    assert.ok(renderSrc.includes("fcs.getPropertyValue('-webkit-line-clamp')"), '导出读取纸片 CSS 行数上限');
  }
}

console.log('day-wall-migration.test.ts: OK');
