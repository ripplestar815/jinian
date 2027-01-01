// 背景图裁剪的几何计算（纯函数）
import { readFileSync } from 'node:fs';
import {
  MAX_OUTPUT_EDGE,
  MIN_OUTPUT_EDGE,
  clampCropZoom,
  cropGeometry,
  displayAspects,
  outputEdge,
  outputSize,
} from '../src/lib/bg-crop.ts';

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

const round = (value: number) => Math.round(value * 100) / 100;

// 竖构图：4000×3000 的照片放进 424×953 的预览框
const portrait = {
  imageWidth: 4000,
  imageHeight: 3000,
  frameWidth: 424,
  frameHeight: 953,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};
const base = cropGeometry(portrait);

check('cover：短边铺满预览框高度', Math.round(base.drawHeight), 953);
check('cover：宽度溢出（可以左右拖）', base.drawWidth > 424, true);
check('高度没有可拖空间', round(base.maxOffsetY), 0);
check('宽度可拖范围', round(base.maxOffsetX), round((base.drawWidth - 424) / 2));
check('默认居中：裁到图片水平中间', round(base.sourceX + base.sourceWidth / 2), 2000);
check('默认居中：竖向整张都在', round(base.sourceY), 0);
check('裁剪高度等于原图高', round(base.sourceHeight), 3000);

// 边界夹紧：拖太远只会停在边上
const clamped = cropGeometry({ ...portrait, offsetX: 99999, offsetY: -99999 });
check('横向偏移被夹到上限', round(clamped.offsetX), round(clamped.maxOffsetX));
check('竖向偏移夹回 0', round(clamped.offsetY), 0);
check('往右拖到底：看到图片最左边', round(clamped.sourceX), 0);
const otherEdge = cropGeometry({ ...portrait, offsetX: -99999 });
check('往左拖到底：看到图片最右边', round(otherEdge.sourceX + otherEdge.sourceWidth), 4000);

// 放大一倍：可见范围减半
const zoomed = cropGeometry({ ...portrait, zoom: 2 });
check('放大后绘制宽度翻倍', round(zoomed.drawWidth), round(base.drawWidth * 2));
check('放大后裁剪宽度减半', round(zoomed.sourceWidth), round(base.sourceWidth / 2));
check('放大后仍居中', round(zoomed.sourceX + zoomed.sourceWidth / 2), 2000);

// 横构图照片（4000×2000）放进竖屏预览框：高度铺满，左右溢出，能左右拖
const landscape = cropGeometry({
  imageWidth: 4000,
  imageHeight: 2000,
  frameWidth: 424,
  frameHeight: 953,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
});
check('横图：高度正好铺满预览框', Math.round(landscape.drawHeight), 953);
check('横图：宽度溢出（可以左右拖）', Math.round(landscape.maxOffsetX) > 0, true);
check('横图：竖向没有可拖空间', Math.round(landscape.maxOffsetY), 0);
check('横图：竖向整张都在', Math.round(landscape.sourceHeight), 2000);
check('横图：横向只截中间一段', round(landscape.sourceWidth), round(424 / (953 / 2000)));

// 缩放范围
check('缩放下限是 1', clampCropZoom(0.2), 1);
check('缩放上限是 4', clampCropZoom(99), 4);
check('非法缩放回落到 1', clampCropZoom(Number.NaN), 1);

// 输出尺寸：按屏幕物理像素，封顶 2560
check('手机 3x 屏给到上限', outputEdge(424, 953, 3), MAX_OUTPUT_EDGE);
check('物理像素不足时给下限', outputEdge(424, 953, 1), MIN_OUTPUT_EDGE);
check('桌面大屏也不超过上限', outputEdge(900, 1600, 2), MAX_OUTPUT_EDGE);
const size = outputSize(424, 953, MAX_OUTPUT_EDGE);
check('输出保持预览框宽高比', round(size.width / size.height), round(424 / 953));
check('输出长边等于目标', size.height, MAX_OUTPUT_EDGE);

// 坏数据不炸
const broken = cropGeometry({ ...portrait, imageWidth: 0 });
check('原图宽为 0 时返回空几何', broken.drawWidth, 0);
check('原图宽为 0 时裁剪矩形为 0', broken.sourceWidth, 0);

// 横竖取景框比例：与当前方向无关，长边/短边成对出现
const aspects = displayAspects(1120, 736);
check('横屏取景比例是长边比短边', round(aspects.wide), round(1120 / 736));
check('竖屏取景比例是短边比长边', round(aspects.tall), round(736 / 1120));
const rotated = displayAspects(736, 1120);
check('旋转后横屏比例不变', round(rotated.wide), round(aspects.wide));
check('旋转后竖屏比例不变', round(rotated.tall), round(aspects.tall));
check('坏尺寸不产生 NaN', Number.isFinite(displayAspects(0, 0).wide), true);

// 与鸿蒙同步：系统返回 / 侧滑应先取消背景裁剪，而不是离开设置页把草稿丢在半路
const cropperSource = readFileSync(
  new URL('../src/components/BackgroundCropper.tsx', import.meta.url),
  'utf8',
);
check(
  '背景裁剪界面注册返回键取消（saving 时不响应）',
  cropperSource.includes("import { registerBackCloser } from '../lib/back'") &&
    cropperSource.includes('registerBackCloser(() => {') &&
    cropperSource.includes('if (saving) return false;') &&
    cropperSource.includes('onCancel();'),
  true,
);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
