// 照片墙拖拽与贴纸手势的纯计算单测
import {
  PHOTO_CARD_HOLD_MS,
  PHOTO_CARD_TOUCH_SLOP_PX,
  baseCenterFromRect,
  clampPhotoOffset,
  clampStickerCenter,
  decidePhotoPress,
  edgeAutoScrollVelocity,
  findMomentFallbackAnchor,
  photoTransformString,
  placementFromStickerCenter,
  previewFromDrag,
  previewFromPinch,
  stickerAnchorMomentId,
  stickerCenterFromPlacement,
  stickerTransformString,
} from '../src/lib/wall-gesture.ts';
import type { PlacedSticker } from '../src/lib/stickers.ts';
import type { RectBox } from '../src/lib/wall-gesture.ts';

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

function near(name: string, actual: number, expected: number, tolerance = 1e-6) {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${expected}（误差≤${tolerance}）\n   实际 ${actual}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

// ---- 1. 按压判定：卡片长按容忍手抖、鼠标/笔移动即拖 ----
{
  check(
    '触屏卡片 12px 微抖且在长按时间内继续等待（旧 8px 阈值会误取消）',
    decidePhotoPress({ elapsedMs: 150, distancePx: 12, pointerType: 'touch' }),
    'wait',
  );
  check(
    '触屏卡片 12px 微抖后按满 260ms 激活',
    decidePhotoPress({ elapsedMs: PHOTO_CARD_HOLD_MS, distancePx: PHOTO_CARD_TOUCH_SLOP_PX - 1, pointerType: 'touch' }),
    'activate',
  );
  check(
    '触屏卡片未到长按就移动 20px 判定为滑屏取消（不抢滚动）',
    decidePhotoPress({ elapsedMs: 120, distancePx: 20, pointerType: 'touch' }),
    'cancel',
  );
  check(
    '鼠标在卡片本体移动 8px 立即拖动',
    decidePhotoPress({ elapsedMs: 30, distancePx: 8, pointerType: 'mouse' }),
    'activate',
  );
  check(
    '触控笔在卡片本体移动 8px 立即拖动',
    decidePhotoPress({ elapsedMs: 30, distancePx: 8, pointerType: 'pen' }),
    'activate',
  );
}

// ---- 2. 旋转 + 图钉 transform-origin 下逆推未旋转中心 ----
{
  // 独立写正向变换：local 点绕 origin 旋转 tilt 再平移 (dx,dy)，最后加未变换左上角
  const width = 170;
  const height = 206;
  const pinXPct = 38;
  const tiltDeg = -3.4;
  const dx = 35.5;
  const dy = -22.25;
  const baseTopLeftX = 80;
  const baseTopLeftY = 140;
  const rad = (tiltDeg * Math.PI) / 180;
  const ox = (pinXPct / 100) * width;
  const oy = 0;
  const mapPoint = (x: number, y: number) => {
    const rx = x - ox;
    const ry = y - oy;
    return {
      x: baseTopLeftX + ox + dx + rx * Math.cos(rad) - ry * Math.sin(rad),
      y: baseTopLeftY + oy + dy + rx * Math.sin(rad) + ry * Math.cos(rad),
    };
  };
  const corners = [
    mapPoint(0, 0),
    mapPoint(width, 0),
    mapPoint(width, height),
    mapPoint(0, height),
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const baseCenter = baseCenterFromRect({
    rectLeft: left,
    rectTop: top,
    rectWidth: right - left,
    rectHeight: bottom - top,
    wallLeft: 0,
    wallTop: 0,
    offsetX: dx,
    offsetY: dy,
    width,
    height,
    pinXPct,
    tiltDeg,
  });
  near('逆推未旋转中心 X 精确', baseCenter.x, baseTopLeftX + width / 2, 1e-9);
  near('逆推未旋转中心 Y 精确', baseCenter.y, baseTopLeftY + height / 2, 1e-9);
}

// ---- 3. 照片边界钳制 ----
{
  const base = {
    baseCenterX: 120,
    baseCenterY: 150,
    tileWidth: 160,
    tileHeight: 200,
    wallWidth: 360,
    wallHeight: 800,
    margin: 8,
  };
  check('范围内偏移原样保留', clampPhotoOffset({ ...base, offsetX: 30, offsetY: -40 }), { x: 30, y: -40 });
  // 右边界中心最多 360 - 8 - 80 = 272 -> 偏移最多 152
  check('右边界钳制偏移为最大允许值', clampPhotoOffset({ ...base, offsetX: 500, offsetY: 0 }).x, 152);
  check(
    '超窄墙时卡片居中不卡死',
    clampPhotoOffset({ ...base, offsetX: -999, offsetY: 0, wallWidth: 120 }),
    { x: -60, y: 0 },
  );
}

// ---- 3.1 木板边界：旋转后的真实包围盒也完整留在墙内 ----
{
  const width = 260;
  const height = 190;
  const pinXPct = 45;
  const tiltDeg = 2.5;
  const wallWidth = 360;
  const wallHeight = 800;
  const margin = 10;
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const ox = (pinXPct / 100) * width;
  const vx = width / 2 - ox;
  const vy = height / 2;
  const shiftY = sin * vx + cos * vy - vy;
  const halfH = (Math.abs(width * sin) + Math.abs(height * cos)) / 2;
  const top = clampPhotoOffset({
    offsetX: 0,
    offsetY: -9999,
    baseCenterX: 180,
    baseCenterY: 110,
    tileWidth: width,
    tileHeight: height,
    wallWidth,
    wallHeight,
    margin,
    tiltDeg,
    pinXPct,
  });
  near('倾斜照片上边界不露出木板', 110 + top.y + shiftY - halfH, margin, 1e-6);
  const bottom = clampPhotoOffset({
    offsetX: 0,
    offsetY: 9999,
    baseCenterX: 180,
    baseCenterY: 110,
    tileWidth: width,
    tileHeight: height,
    wallWidth,
    wallHeight,
    margin,
    tiltDeg,
    pinXPct,
  });
  near('倾斜照片下边界不露出木板', 110 + bottom.y + shiftY + halfH, wallHeight - margin, 1e-6);
}

{
  const wall: RectBox = { left: 40, top: 500, width: 360, height: 900 };
  const rotation = 45;
  const rad = (rotation * Math.PI) / 180;
  const width = 80 * 1.5;
  const height = 120 * 1.5;
  const halfW = (width * Math.abs(Math.cos(rad)) + height * Math.abs(Math.sin(rad))) / 2;
  const halfH = (width * Math.abs(Math.sin(rad)) + height * Math.abs(Math.cos(rad))) / 2;
  const farBottom = clampStickerCenter(9999, 9999, 80, 120, 1.5, wall, rotation);
  near('旋转贴纸右边界留在木板内', farBottom.x + halfW, wall.left + wall.width, 1e-6);
  near('旋转贴纸下边界留在木板内', farBottom.y + halfH, wall.top + wall.height, 1e-6);
  const farTop = clampStickerCenter(-9999, -9999, 80, 120, 1.5, wall, rotation);
  near('旋转贴纸左边界留在木板内', farTop.x - halfW, wall.left, 1e-6);
  near('旋转贴纸上边界留在木板内', farTop.y - halfH, wall.top, 1e-6);
}

// ---- 4. 变换字符串与 -0 规范化 ----
{
  check('照片 transform 字符串规范化 -0 与多余小数', photoTransformString(-0.001, 12.3456, -2.5), 'translate3d(0px, 12.35px, 0) rotate(-2.5deg)');
  check('贴纸 transform 字符串稳定', stickerTransformString(100.006, 200, -12, 1.23456), 'translate3d(100.01px, 200px, 0) rotate(-12deg) scale(1.2346)');
}

// ---- 5. 贴纸落点 <-> PlacedSticker 精确往返（松手不跳位的数学保证） ----
{
  const pageBox: RectBox = { left: 0, top: 0, width: 380, height: 1400 };
  const anchors = new Map<string, RectBox>([
    ['tile:m1#p0', { left: 24, top: 320, width: 170, height: 210 }],
    ['tile:m1#p1', { left: 208, top: 332, width: 130, height: 165 }],
    ['block:b2', { left: 20, top: 560, width: 330, height: 180 }],
    ['search', { left: 18, top: 120, width: 344, height: 44 }],
  ]);
  const base: PlacedSticker = {
    id: 'sp1',
    stickerId: 'builtin:doodle-star',
    anchor: 'page',
    rx: 0.5,
    ry: 0.5,
    fx: 0.5,
    fy: 0.5,
    scale: 1,
    rotation: 0,
    z: 1,
  };
  const samples = [
    { x: 108, y: 410, scale: 1.37, rot: 17.32 }, // 瓦片内部
    { x: 200, y: 418, scale: 0.86, rot: -33.7 }, // 两张瓦片缝隙
    { x: 260, y: 640, scale: 2.12, rot: 174.86 }, // 块内部 + 接近 ±180°
    { x: 16, y: 1398, scale: 1.6, rot: -179.94 }, // 贴边需钳制的位置
    { x: 370, y: 130, scale: 3.4, rot: 179.96 },
  ];
  for (const sample of samples) {
    const item = placementFromStickerCenter(base, sample.x, sample.y, sample.scale, sample.rot, anchors, pageBox);
    const back = stickerCenterFromPlacement(item, anchors, pageBox, 86, 86, false)!;
    const expected = stickerCenterFromPlacement(
      { ...item, scale: item.scale },
      anchors,
      pageBox,
      86,
      86,
      false,
    )!;
    near(`贴纸往返 X 不漂（${sample.x},${sample.y}）`, back.x, expected.x, 1e-9);
    near(`贴纸往返 Y 不漂（${sample.x},${sample.y}）`, back.y, expected.y, 1e-9);
    check(`保存的 scale 与预览一致（${sample.scale}）`, item.scale, Math.min(3.5, Math.max(0.3, sample.scale)));
    // 对未贴边被二次钳制的样本，往返必须等于首次钳制后的预览中心
    const firstClamped = stickerCenterFromPlacement(
      { anchor: 'page', rx: sample.x / pageBox.width, ry: sample.y / pageBox.height, fx: 0.5, fy: 0.5, scale: item.scale },
      anchors,
      pageBox,
      86,
      86,
      true,
    )!;
    // 只有已在内侧的样本才要求严格等于原始输入
    if (sample.x >= 70 && sample.x <= 310 && sample.y >= 100 && sample.y <= 1300) {
      near(`未贴边样本往返等于原输入 X`, back.x, firstClamped.x, 1e-9);
      near(`未贴边样本往返等于原输入 Y`, back.y, firstClamped.y, 1e-9);
    }
  }
}

// ---- 6. 双指松一指连续 + 跨 ±180° 旋转不跳 ----
{
  const pageBox: RectBox = { left: 0, top: 0, width: 380, height: 1400 };
  const startA = { x: 100, y: 300 };
  const startB = { x: 200, y: 300 }; // 起点角度 0°，方便算角度差
  const m0 = pinchStart(startA, startB);
  const movedA = { x: 110, y: 312 };
  const movedB = { x: 255, y: 340 };
  const pose2 = previewFromPinch(m0, [movedA, movedB], 86, 86, pageBox)!;

  // 松一根手指后剩下 movedB 继续拖动：以当前 pose 做基准，位置完全不动
  const remaining = movedB;
  const dragBaseline = {
    pointer: { ...remaining },
    center: { x: pose2.left, y: pose2.top },
    scale: pose2.scale,
    rotation: pose2.rotation,
  };
  const poseAfterLift = previewFromDrag(dragBaseline, remaining, 86, 86, pageBox);
  check('双指松一指切回单指瞬间位置/缩放/角度零跳变', poseAfterLift, {
    left: pose2.left,
    top: pose2.top,
    scale: pose2.scale,
    rotation: pose2.rotation,
  });

  // 跨 ±180°：起始两指连线角度 170°，转到 -170°（即逆时针/顺时针跨过 ±180 界线 20°）
  const deg = Math.PI / 180;
  const p0a = { x: 100 + 50 * Math.cos(170 * deg), y: 300 + 50 * Math.sin(170 * deg) };
  const p0b = { x: 100 - 50 * Math.cos(170 * deg), y: 300 - 50 * Math.sin(170 * deg) };
  const pinch170 = pinchStart(p0a, p0b);
  const p1a = { x: 100 + 50 * Math.cos(-170 * deg), y: 300 + 50 * Math.sin(-170 * deg) };
  const p1b = { x: 100 - 50 * Math.cos(-170 * deg), y: 300 - 50 * Math.sin(-170 * deg) };
  const wrappedPose = previewFromPinch(pinch170, [p1a, p1b], 86, 86, pageBox)!;
  near('跨 ±180° 旋转方向连续（不反向跳 340°）', wrappedPose.rotation, 20, 0.2);
}

function pinchStart(a: { x: number; y: number }, b: { x: number; y: number }) {
  return {
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    center: { x: 120, y: 360 },
    scale: 1,
    rotation: 0,
  };
}

// ---- 7. 边缘自动滚动速度 ----
{
  check('屏幕中部不自动滚动', edgeAutoScrollVelocity(400, 50, 750), 0);
  if (!(edgeAutoScrollVelocity(60, 50, 750) < 0 && edgeAutoScrollVelocity(745, 50, 750) > 0)) {
    failed++;
    console.log('✗ 上下边缘自动滚动方向错误');
  } else {
    console.log('✓ 上下边缘自动滚动方向正确');
  }
}

// ---- 8. 贴纸锚点归属与缺失锚点回退 ----
{
  check('tile 照片锚点解析随感 id', stickerAnchorMomentId('tile:m1#p0'), 'm1');
  check('tile 文字锚点解析随感 id', stickerAnchorMomentId('tile:m1#text'), 'm1');
  check(
    'block 锚点解析随感 id',
    [
      stickerAnchorMomentId('block:cluster:m2'),
      stickerAnchorMomentId('block:note:m3'),
      stickerAnchorMomentId('block:hero:m4'),
      stickerAnchorMomentId('block:row:m5:2'),
    ],
    ['m2', 'm3', 'm4', 'm5'],
  );
  check(
    '页面锚点不绑定随感',
    [stickerAnchorMomentId('page'), stickerAnchorMomentId('header'), stickerAnchorMomentId('search')],
    [null, null, null],
  );

  const anchors = new Map<string, RectBox>();
  const pageBox: RectBox = { left: 0, top: 0, width: 390, height: 844 };
  const item: PlacedSticker = {
    id: 'sp1',
    stickerId: 'st-check',
    anchor: 'tile:m1#p0',
    rx: 0,
    ry: 0,
    fx: 0.5,
    fy: 0.5,
    scale: 1,
    rotation: 0,
    z: 1,
  };
  check(
    '锚定随感不在墙上且禁止回退时隐藏孤儿贴纸',
    stickerCenterFromPlacement(item, anchors, pageBox, 50, 50, false),
    null,
  );
  check(
    '活动随感仅因布局块变化缺锚点时仍可回退到页面位置',
    stickerCenterFromPlacement(item, anchors, pageBox, 50, 50, true) !== null,
    true,
  );
  const tileBox: RectBox = { left: 20, top: 30, width: 60, height: 80 };
  const textBox: RectBox = { left: 0, top: 0, width: 100, height: 40 };
  check(
    'tile 失锚优先回退到该随感仍在的照片瓦片',
    findMomentFallbackAnchor(
      new Map([['tile:m1#text', textBox], ['tile:m1#p1', tileBox]]),
      'm1',
    ),
    'tile:m1#p1',
  );
  check(
    '只有文字瓦片时回退到文字瓦片',
    findMomentFallbackAnchor(new Map([['tile:m1#text', textBox]]), 'm1'),
    'tile:m1#text',
  );
  check(
    'tile 失锚传入 fallbackAnchor 时按剩余瓦片定位（不再返回 null）',
    stickerCenterFromPlacement(
      { ...item, anchor: 'tile:m1#p9' },
      new Map([['tile:m1#p1', tileBox]]),
      pageBox,
      50,
      50,
      false,
      undefined,
      'tile:m1#p1',
    ) !== null,
    true,
  );
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
