import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APP_BRAND_NAME,
  APP_BRAND_SLOGAN,
  APP_HARMONY_DOWNLOAD_URL,
  APP_HUAWEI_APP_ID,
  EXPORT_CORNER_RADIUS,
  EXPORT_FRAME_PAPER_COLOR,
  EXPORT_FRAME_PX,
  EXPORT_FOOTER_HEIGHT,
  EXPORT_FOOTER_NONE_BOTTOM,
  EXPORT_MAX_BITMAP_HEIGHT,
  EXPORT_OUTPUT_WIDTH_PX,
  EXPORT_PIXEL_RATIO,
  EXPORT_PNG_MIME,
  EXPORT_POSTER_WIDTH,
  coverCropRect,
  exportBoardScale,
  exportChromeHeight,
  exportInnerBoardWidth,
  exportWatermarkMetaText,
  maxBoardOuterDesignHeight,
  maxExportPageSpanScreenPx,
  packBlocksIntoPages,
  planExportPageBoard,
  posterPageLayout,
  stickerBelongsToBoard,
  wrapTextLines,
} from '../src/lib/day-export.ts';
import { buildQrMatrix } from '../src/lib/qr-matrix.ts';

// 1. 品牌与商店链接常量
assert.equal(APP_BRAND_NAME, '记念');
assert.equal(APP_BRAND_SLOGAN, '记下念念不忘的瞬间');
assert.equal(APP_HUAWEI_APP_ID, '6917623901548379242');
assert.equal(APP_HARMONY_DOWNLOAD_URL, 'https://appgallery.huawei.com/app/detail?id=com.jinian.app');

// 2. 二维码矩阵：包含静区、尺寸合法、三个定位角都在，中心定位图形正确
const qr = buildQrMatrix(APP_HARMONY_DOWNLOAD_URL);
assert.equal(qr.cells.length, qr.size);
assert.ok(qr.modules >= 21 && (qr.modules - 17) % 4 === 0, `QR 版本边长不合法: ${qr.modules}`);
assert.equal(qr.quietZone, 4);
// 静区整圈为白
for (let i = 0; i < qr.size; i += 1) {
  assert.equal(qr.cells[0][i], false);
  assert.equal(qr.cells[i][0], false);
}
// 左上定位图形外框 7x7：左上角与四角黑、内部第 1 圈白、3x3 核心黑
assert.equal(qr.cells[4][4], true);
assert.equal(qr.cells[4][10], true);
assert.equal(qr.cells[10][4], true);
assert.equal(qr.cells[5][5], false);
assert.equal(qr.cells[6][6], true);

// 3. 海报尺寸与真圆角奶黄纸相框一致性（PNG 保留 alpha，外轮廓四角全透明，不超过 8192）
assert.notEqual(EXPORT_FRAME_PAPER_COLOR.toLowerCase(), '#ffffff', '外相框不用纯白');
assert.equal(EXPORT_PNG_MIME, 'image/png', '真圆角外角必须用带透明通道的 PNG 输出，不能用 JPEG');
assert.ok(EXPORT_CORNER_RADIUS >= 40, '最外轮廓圆角半径足够明显，不是只画内框线');
for (const boardCanvasH of [900, 3600, 7000, 12000]) {
  const p = posterPageLayout(boardCanvasH, true);
  assert.equal(p.width, EXPORT_POSTER_WIDTH, '设计版式宽仍为 1200');
  assert.equal(p.pixelWidth, EXPORT_OUTPUT_WIDTH_PX, '超采样物理输出宽为 2000');
  assert.equal(EXPORT_OUTPUT_WIDTH_PX, 2000);
  assert.equal(p.pixelRatio, EXPORT_PIXEL_RATIO);
  assert.ok(p.height * EXPORT_PIXEL_RATIO <= EXPORT_MAX_BITMAP_HEIGHT + 1e-6, `物理总高上限 ${p.height}*k 超 8000`);
  assert.ok(p.pixelHeight <= EXPORT_MAX_BITMAP_HEIGHT, '像素高度硬上限 8000');
  assert.equal(p.pixelHeight, Math.min(EXPORT_MAX_BITMAP_HEIGHT, Math.round(p.height * EXPORT_PIXEL_RATIO)));
  assert.equal(p.board.x, 0, '带水印去掉左右纸框：木板左缘贴画布左缘');
  assert.equal(p.width - (p.board.x + p.board.width), 0, '带水印木板右缘贴画布右缘（铺满全宽 1200）');
  assert.equal(p.board.y, 0, '带水印去掉顶部纸框：木板顶贴画布顶缘');
  assert.equal(p.board.width, EXPORT_POSTER_WIDTH);
  assert.ok(p.board.height >= 120);
  assert.equal(p.cornerRadius, EXPORT_CORNER_RADIUS, '底部水印栏两下角按圆润圆角裁切');
  assert.equal(p.includeWatermark, true);
  assert.ok(p.icon.x >= 30, '图标距左纸边留足内边距不贴边');
  assert.ok(p.icon.y > p.footerTop);
  assert.ok(p.width - (p.qr.x + p.qr.outerSize) >= 30, '二维码距右纸边留足内边距');
  // 「扫码下载」区域留白宽松：上方离虚线远、离二维码底远、下方离纸底边也有足够余量
  assert.ok(p.qr.y - p.ruleY >= 16, `二维码与上方虚线间距过近: ${p.qr.y - p.ruleY}`);
  assert.ok(p.qr.captionBaselineY - (p.qr.y + p.qr.outerSize) >= 18, '二维码底部与扫码下载文字之间留白充足');
  assert.ok(p.height - p.qr.captionBaselineY >= 28, '扫码下载文字下方留白充足，不挤底边');
  assert.equal(p.footerTop, p.board.height, '底部水印栏紧贴木板底边下方');
  assert.equal(p.height - p.footerTop, EXPORT_FOOTER_HEIGHT);
  assert.equal(p.ruleY, p.footerTop, '分隔直线就在木板底边与水印栏顶边交界处，不下移');

  // 无水印模式：整张图就是纯木板，上/下/左/右均无纸边、无 footer 区
  const clean = posterPageLayout(boardCanvasH, false);
  assert.equal(clean.includeWatermark, false);
  assert.equal(clean.board.x, 0);
  assert.equal(clean.board.y, 0);
  assert.equal(clean.board.width, EXPORT_POSTER_WIDTH);
  assert.equal(EXPORT_FRAME_PX, 0);
  assert.equal(EXPORT_FOOTER_NONE_BOTTOM, 0);
  assert.equal(exportChromeHeight(false), 0, '无水印非木板区域高度为 0');
  assert.equal(clean.height, clean.board.height, '无水印总高度恰好等于橡木板外框高度（无任何纸边）');
  assert.equal(clean.footerTop, clean.height);
  assert.equal(
    clean.height,
    Math.min(maxBoardOuterDesignHeight(false), Math.max(120, boardCanvasH)),
  );
  assert.ok(clean.height <= p.height, '无水印版不应比带水印更高');
  assert.equal(
    p.height,
    Math.min(maxBoardOuterDesignHeight(true), Math.max(120, boardCanvasH)) + EXPORT_FOOTER_HEIGHT,
  );
  assert.ok(clean.pixelHeight <= EXPORT_MAX_BITMAP_HEIGHT && clean.pixelWidth === 2000);
  if (boardCanvasH <= maxBoardOuterDesignHeight(true)) {
    assert.ok(clean.height < p.height, '未触顶时无水印版比带水印矮一条水印栏');
    assert.ok(Math.abs(p.height - clean.height - EXPORT_FOOTER_HEIGHT) < 1e-6);
  } else {
    assert.equal(p.pixelHeight, EXPORT_MAX_BITMAP_HEIGHT, '超高页触顶后物理像素高正好钳在 8000');
  }
  assert.equal(exportChromeHeight(true), EXPORT_FOOTER_HEIGHT);
}

// 4. 缩放与每页最大屏幕高度反算：普通手机木板 360px 宽时卡片是屏幕的 3 倍大，不糊
const scale = exportBoardScale(360);
assert.ok(Math.abs(scale - exportInnerBoardWidth() / 360) < 1e-9);
assert.equal(exportInnerBoardWidth(), EXPORT_POSTER_WIDTH, '无外纸框：木板外框宽即画布全宽 1200');
assert.ok(90 * scale >= 230, `普通三列小卡片在导出图上宽度 ${90 * scale}px 应 ≥230px`);
const maxSpan = maxExportPageSpanScreenPx(360, true);
assert.ok(maxSpan > 1150 && maxSpan < 1600, `无外纸框后 360 宽木板单页屏幕可用跨度约 1314（带水印），实得 ${maxSpan}`);
assert.ok(Math.abs(maxSpan - (maxBoardOuterDesignHeight(true) / exportBoardScale(360) - 44)) < 1e-6);
assert.ok(maxExportPageSpanScreenPx(360, false) > maxSpan, '无水印不占 footer 高度，可用跨度更大');

// 5. 分页只在块与块之间切，绝不切开单块，且保持顺序与无遗漏
const blocks = [
  { top: 18, bottom: 420 },
  { top: 440, bottom: 900 },
  { top: 920, bottom: 1500 },
  { top: 1520, bottom: 1950 },
  { top: 1970, bottom: 2700 },
];
const pages = packBlocksIntoPages(blocks, 1300);
assert.ok(pages.length >= 2);
assert.deepEqual(pages.flat(), [0, 1, 2, 3, 4]);
for (const page of pages) {
  assert.ok(page.length >= 1);
  const top = Math.min(...page.map((i) => blocks[i].top));
  const bottom = Math.max(...page.map((i) => blocks[i].bottom));
  assert.ok(bottom - top <= 1300 || page.length === 1, `单页跨度 ${bottom - top} 超限且含多块`);
}
// 单个超大块也至少独立成一页不丢内容
assert.deepEqual(packBlocksIntoPages([{ top: 0, bottom: 9000 }], 1300), [[0]]);
assert.deepEqual(packBlocksIntoPages([], 1300), []);

// 6. coverCropRect：横图裁左右、竖图裁上下，中心保持居中
const cropWide = coverCropRect(2000, 1000, 300, 300);
assert.deepEqual(cropWide, { sx: 500, sy: 0, sw: 1000, sh: 1000 });
const cropTall = coverCropRect(1000, 2000, 500, 250);
assert.deepEqual(cropTall, { sx: 0, sy: 750, sw: 1000, sh: 500 });

// 7. 实测宽度换行：不估算字数、不超出 maxWidth、最多 maxLines 行、超长补省略号
const fixedMeasure = (s: string) => s.length * 10;
const lines1 = wrapTextLines(fixedMeasure, '傍晚的风把云吹成了橘子色', 100, 2);
assert.ok(lines1.length <= 2);
assert.equal(lines1.join('').length, 12, '12 个字刚好两行放下不应加省略号');
const lines2 = wrapTextLines(fixedMeasure, '今天傍晚的风把云吹成了橘子色特别好看我们都舍不得回家吃饭呢', 100, 2);
assert.equal(lines2.length, 2);
assert.ok(lines2[1].endsWith('…'), '超出 2 行应带省略号');
for (const line of lines2) assert.ok(fixedMeasure(line) <= 100, `行宽超限: ${line}`);
const lines3 = wrapTextLines(fixedMeasure, 'supercalifragilisticexpialidocious', 60, 2);
assert.equal(lines3.length, 2);
for (const line of lines3) assert.ok(fixedMeasure(line) <= 60, '超长英文硬拆也不超宽');
assert.deepEqual(wrapTextLines(fixedMeasure, '   ', 100, 2), []);
// 显式换行保留（与屏幕 pre-wrap 一致）；省略号按码点截断不切半 emoji 代理对
assert.deepEqual(wrapTextLines(fixedMeasure, '第一行\n第二行', 200, 3), ['第一行', '第二行']);
assert.deepEqual(wrapTextLines(fixedMeasure, 'a\n\nb', 100, 3), ['a', '', 'b']);
assert.deepEqual(wrapTextLines(fixedMeasure, 'a\n\nb', 100, 2), ['a…']);
const emojiLines = wrapTextLines(fixedMeasure, '😀😀😀', 30, 1);
assert.deepEqual(emojiLines, ['😀…']);

// 8. 贴纸导出范围：只带当天 board / tile / block 上的，排除 page / header / search 和其它天的
const boardAnchors = new Set(['tile:m1#p0', 'block:cluster:m1']);
assert.equal(stickerBelongsToBoard({ anchor: 'board:2026-12-27' }, '2026-12-27', boardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'tile:m1#p0' }, '2026-12-27', boardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'block:cluster:m1' }, '2026-12-27', boardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'page' }, '2026-12-27', boardAnchors), false);
assert.equal(stickerBelongsToBoard({ anchor: 'header' }, '2026-12-27', boardAnchors), false);
assert.equal(stickerBelongsToBoard({ anchor: 'search' }, '2026-12-27', boardAnchors), false);
assert.equal(stickerBelongsToBoard({ anchor: 'board:2026-12-26' }, '2026-12-27', boardAnchors), false);
// 旧整墙分组留下的失锚 block 贴纸：本板仍有同随感瓦片锚点时归本板（导出按回退锚点画出）
const staleBoardAnchors = new Set(['tile:m9#p0']);
assert.equal(stickerBelongsToBoard({ anchor: 'block:row:m9:2' }, '2026-12-27', staleBoardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'block:row:m8:1' }, '2026-12-27', staleBoardAnchors), false);
// 删图后下标失效的 tile 贴纸：本板仍有同随感瓦片锚点时归本板
assert.equal(stickerBelongsToBoard({ anchor: 'tile:m9#p5' }, '2026-12-27', staleBoardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'tile:m9#removed' }, '2026-12-27', staleBoardAnchors), true);
assert.equal(stickerBelongsToBoard({ anchor: 'tile:m7#p5' }, '2026-12-27', staleBoardAnchors), false);

// 9. 新加功能按钮手绘风与「分享 / 保存」对齐防回归（按文档顺序合并命中规则模拟计算样式）
const cssText = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function computedStyleOf(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cssText)) !== null) {
    const sels = m[1].split(',').map((s) => s.trim());
    if (!sels.includes(selector)) continue;
    for (const decl of m[2].split(';')) {
      const idx = decl.indexOf(':');
      if (idx < 0) continue;
      const k = decl.slice(0, idx).trim();
      const v = decl.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
  }
  return out;
}

const shareBtn = computedStyleOf('.day-export-secondary.btn-ghost');
const saveBtn = computedStyleOf('.day-export-primary.btn-primary');
for (const [name, st] of [['分享', shareBtn], ['保存', saveBtn]] as const) {
  assert.equal(st.margin, '0', `${name}按钮 margin 必须清零，不能残留 .btn-ghost 的 margin-top:18px`);
  assert.equal(st.height, '48px', `${name}按钮显式高度必须 48px，盖掉 .btn-ghost 44px / .btn-primary 50px`);
  assert.equal(st['font-family'], 'var(--font-hand)', `${name}按钮用统一手写字体`);
  assert.equal(st['font-size'], 'calc(15px * var(--fs-zoom, 1))', `${name}按钮字号一致（安卓字号缩放）`);
  assert.equal(st['font-weight'], '600', `${name}按钮字重一致`);
  assert.equal(st['border-radius'], 'var(--r-ctl)', `${name}按钮用手剪不规则圆角`);
  assert.equal(st['box-shadow'], 'var(--shadow-pop)', `${name}按钮用主题自适应错位阴影`);
  assert.equal(st.filter, 'url(#rough-sm)', `${name}按钮带手抖滤镜`);
}
const actions = computedStyleOf('.day-export-actions');
assert.equal(actions['grid-template-columns'], '1fr 1fr', '分享与保存等宽并排');
assert.equal(actions['align-items'], 'stretch', '分享与保存纵向拉伸对齐');

for (const sel of [
  '.day-export-close',
  '.day-export-page-chip',
  '.moment-day-export',
  '.moment-day-edit',
  '.photo-viewer-nav',
  '.photo-viewer .moment-zoom-close',
]) {
  const st = computedStyleOf(sel);
  assert.equal(st['font-family'], 'var(--font-hand)', `${sel} 应手写体`);
  assert.equal(st.filter, 'url(#rough-sm)', `${sel} 应带手抖滤镜`);
}
const optChip = computedStyleOf('.day-export-opt-chip');
assert.equal(optChip['font-family'], 'var(--font-hand)', '水印 chip 应手写体');
assert.equal(optChip.filter, 'url(#rough-sm)', '水印 chip 应带手抖滤镜');

// 9b. 日期分隔条「编辑 / 导出」严格同尺寸同美术风格、并排对齐；「编辑这一天」底部按钮同高对齐
const dayEditBtn = computedStyleOf('.moment-day-edit');
const dayExportBtn = computedStyleOf('.moment-day-export');
for (const key of ['height', 'margin', 'padding', 'border-radius', 'font-family', 'font-size', 'font-weight', 'box-shadow', 'filter', 'background']) {
  assert.equal(dayEditBtn[key], dayExportBtn[key], `分隔条「编辑」与「导出」的 ${key} 必须一致`);
}
assert.equal(dayEditBtn.height, '32px');
assert.equal(dayEditBtn.margin, '0');
const dayActions = computedStyleOf('.moment-day-actions');
assert.equal(dayActions.display, 'flex');
assert.equal(dayActions.flex, 'none', '按钮组不被日期文字压缩');
assert.equal(dayActions['align-items'], 'center');

const dayCancel = computedStyleOf('.day-edit-cancel-btn');
const daySave = computedStyleOf('.day-edit-save-btn');
for (const key of ['height', 'margin', 'font-family', 'font-size', 'font-weight', 'border-radius', 'box-shadow', 'filter']) {
  assert.equal(dayCancel[key], daySave[key], `编辑这一天「取消 / 保存这一天」的 ${key} 必须一致`);
}
assert.equal(dayCancel.height, '48px');
assert.equal(dayCancel.margin, '0');

// 10. P2-1 外宽缩放与内框净宽/净高精确对应 + 极端超高单块 fit 后仍不破坏几何恒等
for (const wm of [true, false]) {
  const plan = planExportPageBoard(360, 60, 900, 3, 354, wm);
  assert.ok(Math.abs(plan.innerCanvasW + 2 * plan.borderScaled - plan.layout.board.width) < 1e-6, '内边框净宽 + 两侧木框 = 外框宽 1128（P2-1）');
  assert.ok(Math.abs(plan.rawSpan * plan.scale + 2 * plan.borderScaled - plan.layout.board.height) < 1e-6, '内边框净高 + 上下木框 = 外框高（P2-1）');
  assert.equal(plan.layout.pixelWidth, 2000);
  assert.ok(plan.layout.pixelHeight <= EXPORT_MAX_BITMAP_HEIGHT);

  // 模拟一整块极高分组（约 5 万屏幕 px）触发本页 fit 微缩，恒等式与 8000 上限仍成立
  const huge = planExportPageBoard(360, 60, 50060, 3, 354, wm);
  assert.ok(huge.scale < plan.scale, '超大单块本页 scale 被 fit 缩小');
  assert.ok(huge.layout.pixelHeight <= EXPORT_MAX_BITMAP_HEIGHT, 'fit 后物理总高不超 8000');
  assert.ok(Math.abs(huge.rawSpan * huge.scale + 2 * huge.borderScaled - huge.layout.board.height) < 1e-6, 'fit 后内容净高与外框高仍精确一致，不压木框也不留白错位');
}

// 11. 多页/无水印页码文案与单图日无多余装饰
assert.equal(exportWatermarkMetaText('12月27日', 24, 0, 2), '12月27日 · 第 1/2 张');
assert.equal(exportWatermarkMetaText('12月27日', 24, 1, 2), '12月27日 · 第 2/2 张');
assert.equal(exportWatermarkMetaText('12月27日', 24, 0, 1), '12月27日 · 24 张照片');
assert.equal(maxExportPageSpanScreenPx(360, false), Math.max(200, maxBoardOuterDesignHeight(false) / exportBoardScale(360) - 44));

// 12. 长预览顶部可拖到的 CSS 契约：滚动容器 display:block，绝不 justify-content:center，兄弟子项不收缩
const previewWrap = computedStyleOf('.day-export-preview-wrap');
assert.equal(previewWrap.display, 'block', '预览滚动容器必须 display:block，消除 flex 居中负 scroll 原点');
assert.equal(previewWrap['overflow-y'], 'auto');
assert.equal(previewWrap['overflow-x'], 'hidden');
assert.equal(previewWrap['justify-content'], undefined, '滚动容器上不允许再设 justify-content');
assert.equal(previewWrap['touch-action'], 'pan-y');
const previewPaper = computedStyleOf('.day-export-preview-paper');
assert.equal(previewPaper.display, 'block');
assert.ok(previewPaper.padding === '0' || previewPaper.padding === '0px', '预览不再垫一圈白纸/虚线框误导用户，看到即导出原图');
assert.ok(previewPaper.border === '0' || previewPaper.border === '0px' || previewPaper['border-top-width'] === '0px', '预览容器无外边框线');
assert.equal(previewPaper.background, 'transparent', '预览纸垫容器背景透明，不假装给无水印图加白边');
for (const sel of ['.day-export-head', '.day-export-options', '.day-export-pages', '.day-export-note', '.day-export-msg', '.day-export-actions']) {
  assert.ok(computedStyleOf(sel).flex.includes('none'), `${sel} 必须 flex:none 不被长预览挤掉`);
}

// 13. 按页懒渲染会话、分页签移出滚动区、切页回顶、busy 返回守卫源码契约
const sheetSrc = readFileSync(new URL('../src/components/DayBoardExportSheet.tsx', import.meta.url), 'utf8');
const pagesChipsIdx = sheetSrc.indexOf('className="day-export-pages"');
const previewWrapIdx = sheetSrc.indexOf('className="day-export-preview-wrap"');
assert.ok(pagesChipsIdx > 0 && previewWrapIdx > pagesChipsIdx, '页签渲染在 preview-wrap 外部（JSX 顺序：pages 在前 wrap 在后）');
const pagesBlockStart = sheetSrc.indexOf('{pageCount > 1 && !error ? (');
const wrapOpenIdx = sheetSrc.indexOf('<div className="day-export-preview-wrap"');
assert.ok(pagesBlockStart > 0 && pagesBlockStart < wrapOpenIdx, '分页签 JSX 块整体位于 preview-wrap 开标签之前（不在滚动区内被滚走）');
assert.ok(sheetSrc.includes('scrollTop = 0'), '切页或新图渲染后预览自动回到顶部');
assert.ok(sheetSrc.includes('return false;'), '保存/分享中返回键返回 false 拦截且不出栈');
assert.ok(sheetSrc.includes('registerBackCloser'), '导出弹层注册返回键守卫');
assert.ok(!sheetSrc.includes('renderDayBoardExport('), '弹层不再一次性渲染所有页，改用会话按页渲染');
assert.ok(sheetSrc.includes('appendNativeExportSession') && sheetSrc.includes('commitNativeExportSession'), '多页原生保存走会话暂存 + 一次确认框');

const renderSrc = readFileSync(new URL('../src/lib/day-export-render.ts', import.meta.url), 'utf8');
assert.ok(renderSrc.includes('ctx.scale(layout.pixelRatio, layout.pixelRatio)'), '渲染时一次 scale 到设计坐标系');
assert.ok(!renderSrc.includes('roundedRectPath(ctx, 0, 0, canvas.width'), '圆角路径不使用物理像素宽（否则右上角裁错）');
assert.ok(renderSrc.includes('ctx.setTransform(1, 0, 0, 1, 0, 0)'), '二维码在物理像素空间画整数模块');
assert.ok(renderSrc.includes('canvas.width = 1;') && renderSrc.includes('canvas.height = 1;'), '每页画完立即释放 canvas 位图内存');
assert.ok(!renderSrc.includes('image/jpeg'), '不再残留 JPEG 输出');
assert.ok(!renderSrc.includes('drawPlainPageMarker') && !renderSrc.includes('exportPlainPageMarker'), '无水印纯木板不再在图上画任何页码文字');
assert.ok(renderSrc.includes('roundedRectPathRadii(') && renderSrc.includes('boardOuterR'), '外轮廓用支持上角随橡木板圆角、下角圆润的圆角路径裁切');
assert.ok(renderSrc.includes('if (includeWatermark) {\n          ctx.fillStyle = EXPORT_FRAME_PAPER_COLOR;'), '只有带水印时才铺底部奶黄纸底，无水印不画纸底');
assert.ok(!renderSrc.includes('setLineDash([9, 8])') && !renderSrc.includes('setLineDash('), '水印交界不再画铅笔虚线');
assert.ok(renderSrc.includes('const straightBottom = layout.includeWatermark;') && renderSrc.includes('const rBR = straightBottom ? 0 : r;') && renderSrc.includes('const rBL = straightBottom ? 0 : r;'), '带水印时木板底部左右两角 0 圆角直切，分隔交界无倒角');
assert.ok(renderSrc.includes("ctx.strokeStyle = 'rgba(43, 41, 39, 0.22)';") && renderSrc.includes('ctx.lineWidth = 0.75;') && renderSrc.includes('ctx.moveTo(0, layout.footerTop);') && renderSrc.includes('ctx.lineTo(layout.width, layout.footerTop);'), '交界处只画一条贯穿全宽、0.75 设计 px 极细低对比直线');
// 安卓原生桥：QuickDoJsBridge 暴露 saveExportSession / shareImage / 专注到点提醒方法
const jsBridgeSrc = readFileSync(new URL('../android/app/src/main/java/com/jinian/app/QuickDoJsBridge.java', import.meta.url), 'utf8');
for (const method of ['saveExportSession', 'shareImage', 'setFocusTimerEnd', 'clearFocusTimerEnd']) {
  assert.ok(jsBridgeSrc.includes(`public void ${method}(`), `QuickDoJsBridge 暴露 ${method}`);
}
// 14. 复查第 4 点、分享返回值与原生 #3（文件名与 append 回滚）契约
const runRenderIdx = sheetSrc.indexOf('const runRender = useCallback');
const busyGuardIdx = sheetSrc.indexOf('if (busyRef.current) {', runRenderIdx);
const disposeSessionIdx = sheetSrc.indexOf('prevSession?.dispose()', runRenderIdx);
assert.ok(runRenderIdx > 0 && busyGuardIdx > runRenderIdx && disposeSessionIdx > busyGuardIdx, 'runRender 在销毁旧 session 前先检查 busyRef 防保存中 library 变化误毁会话');
assert.ok(sheetSrc.includes('pendingLibraryRefreshRef.current = true;') && sheetSrc.includes('pendingLibraryRefreshRef.current = false;'), 'busy 中跳过 runRender 时记录 pendingLibraryRefreshRef 补刷标志');
assert.ok(sheetSrc.includes('runRenderRef.current = runRender;') && sheetSrc.includes('void runRenderRef.current();'), 'busy 结束后通过 runRenderRef 调最新闭包补刷（避免用旧 library）');
const busyEffectIdx = sheetSrc.indexOf('}, [busy]);');
const busyEffectStart = sheetSrc.lastIndexOf('useEffect(() => {', busyEffectIdx);
const busyEffectBlock = sheetSrc.slice(busyEffectStart, busyEffectIdx);
assert.ok(busyEffectIdx > 0 && busyEffectStart > 0 && busyEffectBlock.includes('pendingLibraryRefreshRef.current') && busyEffectBlock.includes('runRenderRef.current()'), 'busy 归零后的 useEffect 统一消费 pendingLibraryRefreshRef 补刷');
const handleSaveIdx = sheetSrc.indexOf('async function handleSave');
const handleShareIdx = sheetSrc.indexOf('async function handleShare');
const handleSaveBlock = sheetSrc.slice(handleSaveIdx, handleShareIdx);
assert.ok(handleSaveBlock.includes('} finally {') && handleSaveBlock.indexOf('} finally {') < handleSaveBlock.indexOf('abortNativeExportSession(stagedSessionId)'), '未提交的原生暂存会话在 finally 统一 abort，提前 return 也不残留');
const shareSrc = readFileSync(new URL('../src/lib/share-image.ts', import.meta.url), 'utf8');
assert.ok(shareSrc.includes('const shared = await shareNativeImage(') && shareSrc.includes('return { shared, fellBackToSave: false };'), '分享结果使用原生真实 shared 返回值不误报');
assert.ok(jsBridgeSrc.includes('"append".equals(action)') && jsBridgeSrc.includes('"commit".equals(action)') && jsBridgeSrc.includes('"abort".equals(action)'), 'saveExportSession 支持 append/commit/abort');
assert.ok(jsBridgeSrc.includes('item.isPng ? "image/png" : "image/jpeg"') && jsBridgeSrc.includes('savePhotoBytes(bytes, name, isPng ? "image/png" : "image/jpeg")'), '相册保存与分享按真实格式写 PNG / JPEG MIME');
assert.ok(renderSrc.includes('stickerPages') && renderSrc.includes('findMomentFallbackAnchor(boardAnchors'), '导出贴纸按页归属并只在本板内回退失锚锚点');
assert.ok(renderSrc.includes("item.anchor.startsWith('tile:')"), '导出失锚回退同时覆盖 tile 与 block 锚点');
assert.ok(renderSrc.includes('Math.max(0, measured.radius * scale)'), '顶部圆角使用木板实际圆角映射，不强制最小圆角');
assert.ok(renderSrc.includes('BASE_URL}icon-512.png'), '品牌图标复用 public/icon-512.png 单一来源');
assert.ok(jsBridgeSrc.includes('qd-psession-') && jsBridgeSrc.includes('qd-share-'), '临时文件命名与孤儿清扫前缀保持一致');
assert.ok(jsBridgeSrc.includes('while (list.size() > appendPrevLen) list.remove(list.size() - 1);'), 'append 中途失败回滚已 push 进会话列表的路径，保持文件与内存一致');
const schedulerSrc = readFileSync(new URL('../android/app/src/main/java/com/jinian/app/ReminderScheduler.java', import.meta.url), 'utf8');
assert.ok(schedulerSrc.includes('ACTION_FOCUS_TIMER_END') && schedulerSrc.includes('setFocusTimerEnd(') && schedulerSrc.includes('clearFocusTimerEnd('), 'Android 专注到点提醒独立 Action，不被日程重排清掉');
const activitySrc = readFileSync(new URL('../android/app/src/main/java/com/jinian/app/MainActivity.java', import.meta.url), 'utf8');
assert.ok(activitySrc.includes('json.put("openFocus", true)'), '点专注结束通知进专注页');
assert.ok(activitySrc.includes('getBooleanExtra(ReminderScheduler.EXTRA_FOCUS_TIMER_END, false)') && activitySrc.includes('removeExtra(ReminderScheduler.EXTRA_FOCUS_TIMER_END)'), 'MainActivity 识别并清理专注通知启动标记');
assert.ok(activitySrc.includes('sweepOldShareFiles(this)'), '启动/回前台清扫历史分享临时图');
const receiverSrc = readFileSync(new URL('../android/app/src/main/java/com/jinian/app/ReminderReceiver.java', import.meta.url), 'utf8');
assert.ok(receiverSrc.includes('ACTION_FOCUS_TIMER_END.equals(intent.getAction())') && receiverSrc.includes('onFocusTimerAlarm(context, intent)'), 'ReminderReceiver 分流专注到点广播');
assert.ok(schedulerSrc.includes('rearmFocusTimerEnd(context);') && schedulerSrc.includes('Intent(app, ReminderReceiver.class).setAction(ACTION_REMIND)'), '重启补排专注提醒且日程重排只撤 ACTION_REMIND 闹钟');
assert.ok(jsBridgeSrc.includes('exportSessions.remove(safeId)') && jsBridgeSrc.includes('deleteQuietly(item.file)'), 'commit/abort 清理临时文件');
const manifestSrc = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
assert.ok(manifestSrc.includes('androidx.core.content.FileProvider') && manifestSrc.includes('${applicationId}.fileprovider'), 'FileProvider 存在');
const filePathsSrc = readFileSync(new URL('../android/app/src/main/res/xml/file_paths.xml', import.meta.url), 'utf8');
assert.ok(filePathsSrc.includes('<cache-path name="my_cache_images" path="." />'), 'FileProvider cache-path 覆盖分享临时图目录');

console.log('day-export.test.ts: OK');
