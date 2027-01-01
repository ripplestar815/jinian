/**
 * 按天照片墙导出成分享海报：纯几何、分页、换行与配色常量。
 * 不 import DOM / Canvas / React，可在 node 直接单测。
 *
 * 海报结构（木板配色始终跟随当前屏幕/系统主题，不换浅色木板）：
 * - 无水印：整张图就是原橡木软木板本身（上/下/左/右奶黄纸外框全部去掉），外轮廓四角为橡木框自身圆润圆角，
 *   PNG 圆角外像素 100% 透明；内里保留拍立得、图钉、手动摆位与当天木板上的贴纸，不加任何字或页码。
 * - 带水印：去掉上边与左右两边纸框，橡木板顶满画布全宽；只在木板正下方保留一条等宽奶黄纸水印栏
 *   （App 图标 +「记念 / 记下念念不忘的瞬间」+ 无边框二维码 + 日期/页码）。木板底边与水印栏顶边为无倒角直线分界，
 *   分界处只画一条极细低对比实线；整张图最外侧四角（上随木板圆角、下水印栏圆润角）依旧圆润真透明。
 */
import type { PlacedSticker } from './stickers';
import { stickerAnchorMomentId } from './wall-gesture.ts';

export const APP_BRAND_NAME = '记念';
export const APP_BRAND_SLOGAN = '记下念念不忘的瞬间';
/** 华为官方 App Linking 详情格式；AppID 6917623901548379242 存此注释与常量备用 */
export const APP_HUAWEI_APP_ID = '6917623901548379242';
export const APP_HARMONY_DOWNLOAD_URL = `https://appgallery.huawei.com/app/detail?id=com.jinian.app`;

/** 排版设计稿坐标宽度（所有布局/字号仍在 1200 设计坐标里计算） */
export const EXPORT_POSTER_WIDTH = 1200;
/** 超采样倍率：成品位图宽 = 1200 × 5/3 = 2000 物理像素，放大看拍立得与文字更锐利 */
export const EXPORT_PIXEL_RATIO = 5 / 3;
/** 导出成品 PNG 的物理像素宽度（2000px） */
export const EXPORT_OUTPUT_WIDTH_PX = Math.round(EXPORT_POSTER_WIDTH * EXPORT_PIXEL_RATIO);
export const EXPORT_FRAME_PX = 0; // 侧/上奶黄纸外框厚度：已按需求去掉，木板直接顶满画布上/左/右
export const EXPORT_FRAME_PAPER_COLOR = '#f7efdc'; // 温润奶黄纸色（非纯白）：只用于带水印时的底部水印栏
export const EXPORT_CORNER_RADIUS = 48; // 底部水印栏两下角圆润半径（设计坐标 px）；顶部用橡木板自身圆角半径
export const EXPORT_PNG_MIME = 'image/png'; // 必须 PNG：JPEG 不支持 alpha，会把透明外角填成黑/方角
export const EXPORT_BOARD_TOP_BREATH = 0; // 顶部不再额外垫纸边（木板内边距本身给图钉留位）
export const EXPORT_FOOTER_HEIGHT = 272; // 开水印时橡木框下方唯一保留的奶黄纸水印栏高度（宽松留白版）
export const EXPORT_FOOTER_NONE_BOTTOM = 0; // 无水印时底部纸边为 0：整张图就是纯木板
/** 单张导出位图的最大物理像素高度（ArkWeb 8192 上限内留安全余量，防纹理分配失败/缩略模糊） */
export const EXPORT_MAX_BITMAP_HEIGHT = 8000;
/** 兼容旧引用的别名：现在代表物理像素高度上限 */
export const EXPORT_MAX_CANVAS_HEIGHT = EXPORT_MAX_BITMAP_HEIGHT;
export const EXPORT_MIN_CARD_WIDTH = 230; // 导出图上最小拍立得宽度（px），保证字与脸看得清

export interface CorkPalette {
  corkBg: string;
  corkFleckLight: string;
  corkFleckDark: string;
  corkRim: string;
  corkEdge: string;
  polaroid: string;
  polaroidInk: string;
  polaroidSoft: string;
  polaroidLine: string;
  ink: string;
}

/** 与浅色 .moment-wall 完全一致的默认配色（仅在读不到 CSS 变量时作兜底，正常始终用屏幕当前主题木板色） */
export const LIGHT_CORK_PALETTE: CorkPalette = {
  corkBg: '#d2a273',
  corkFleckLight: 'rgba(255, 239, 207, 0.38)',
  corkFleckDark: 'rgba(105, 65, 30, 0.3)',
  corkRim: '#a97645',
  corkEdge: 'rgba(75, 44, 20, 0.5)',
  polaroid: '#fffdf6',
  polaroidInk: '#2b2927',
  polaroidSoft: '#5f5a53',
  polaroidLine: 'rgba(43, 41, 39, 0.28)',
  ink: '#2b2927',
};

/** 海报内橡木板外框设计宽度：无外纸框，木板外框宽度即整张图宽 1200 */
export function exportInnerBoardWidth(): number {
  return EXPORT_POSTER_WIDTH;
}

/**
 * 单块软木板【外框 border-box 宽】映射到海报外木框宽 1200 的设计坐标缩放倍率。
 * 必须传 boardRect.width（含 3px 外边框），不能用 clientWidth，否则内容与 clip 右界会偏出木框。
 */
export function exportBoardScale(screenBoardOuterWidthPx: number): number {
  const w = Number.isFinite(screenBoardOuterWidthPx) && screenBoardOuterWidthPx > 0 ? screenBoardOuterWidthPx : 360;
  return exportInnerBoardWidth() / w;
}

/** 在物理像素高度不超上限的前提下，单页橡木外框最大设计高度 */
export function maxBoardOuterDesignHeight(includeWatermark = true): number {
  const chromeDesignH = exportChromeHeight(includeWatermark);
  return Math.max(120, Math.floor(EXPORT_MAX_BITMAP_HEIGHT / EXPORT_PIXEL_RATIO - chromeDesignH));
}

/** 海报非木板区域总高度：带水印仅底部水印栏高 272，无水印为 0（上下左右均无纸边） */
export function exportChromeHeight(includeWatermark = true): number {
  return includeWatermark ? EXPORT_FOOTER_HEIGHT : 0;
}

/**
 * 在「不缩小卡片导致看不清」的前提下，每页木板内容区最多能容纳多少屏幕 CSS 像素高度。
 * 计算方式：海报最大高度扣除纸框与（可选）水印 footer 后，反算回屏幕木板坐标系高度。
 */
export function maxExportPageSpanScreenPx(
  screenBoardOuterWidthPx: number,
  includeWatermark = true,
): number {
  const scale = exportBoardScale(screenBoardOuterWidthPx);
  const maxBoardDesignH = maxBoardOuterDesignHeight(includeWatermark);
  // 再扣掉每页木板上下内边距余量（屏幕坐标系约 18+18=36px）与边框
  return Math.max(200, maxBoardDesignH / scale - 44);
}

/**
 * 把按屏幕从上到下排列的块区间贪心装进多页：只在块与块之间分页，绝不把一块或一张照片拦腰切断。
 * 返回每组包含的下标数组（至少一个下标，保证总推进）。单块自身超高时独立成页，交由 fit 缩放微调兜底。
 */
export function packBlocksIntoPages(
  blocks: readonly { top: number; bottom: number }[],
  maxSpanScreenPx: number,
): number[][] {
  const pages: number[][] = [];
  let current: number[] = [];
  let groupTop = 0;
  let groupBottom = 0;
  const limit = Math.max(1, maxSpanScreenPx);

  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const bTop = Math.min(b.top, b.bottom);
    const bBottom = Math.max(b.top, b.bottom);
    if (current.length === 0) {
      current = [i];
      groupTop = bTop;
      groupBottom = bBottom;
      continue;
    }
    const nextTop = Math.min(groupTop, bTop);
    const nextBottom = Math.max(groupBottom, bBottom);
    if (nextBottom - nextTop <= limit) {
      current.push(i);
      groupTop = nextTop;
      groupBottom = nextBottom;
    } else {
      pages.push(current);
      current = [i];
      groupTop = bTop;
      groupBottom = bBottom;
    }
  }
  if (current.length > 0) pages.push(current);
  return pages;
}

export interface PosterPageLayout {
  width: number;
  height: number;
  /** 底部两角圆角半径（顶部两角使用橡木板自身圆角半径；圆角外像素完全透明） */
  cornerRadius: number;
  /** 原橡木外框在整张海报上的矩形（含 3px 墨线边框） */
  board: { x: number; y: number; width: number; height: number };
  /** footer 区域顶 y（无水印时等于海报底边，供调试/排版参考） */
  footerTop: number;
  includeWatermark: boolean;
  icon: { x: number; y: number; size: number };
  title: { x: number; baselineY: number; fontSize: number };
  slogan: { x: number; baselineY: number; fontSize: number };
  meta: { x: number; baselineY: number; fontSize: number };
  qr: { x: number; y: number; outerSize: number; captionBaselineY: number };
  ruleY: number;
  /** 超采样倍率（画前 ctx.scale(pixelRatio, pixelRatio)，之后全部按设计坐标画） */
  pixelRatio: number;
  /** 实际输出 PNG 位图宽（物理像素，2000） */
  pixelWidth: number;
  /** 实际输出 PNG 位图高（物理像素，<= EXPORT_MAX_BITMAP_HEIGHT） */
  pixelHeight: number;
}

/**
 * 给定当前页木板外框缩放后的像素高度，计算整张海报各元素的精确位置。
 * - includeWatermark=true：木板下方紧贴一条等宽奶黄纸水印栏（图标/宣传语/无边框二维码/日期页码）；
 * - includeWatermark=false：整张图高度就等于木板外框高度，上下左右均无任何外纸边。
 * 若给定页超高（极端单块超巨大），按比例把 boardHeight 微缩到不超限的范围内。
 */
export function posterPageLayout(
  boardCanvasHeight: number,
  includeWatermark = true,
): PosterPageLayout {
  const maxBoardH = maxBoardOuterDesignHeight(includeWatermark);
  const boardH = Math.min(maxBoardH, Math.max(120, boardCanvasHeight));
  const boardX = 0;
  const boardY = 0;
  const boardW = exportInnerBoardWidth();
  const bottomPad = includeWatermark ? EXPORT_FOOTER_HEIGHT : 0;
  const height = boardY + boardH + bottomPad;
  const footerTop = boardY + boardH;
  const sideInset = 40; // 底部水印栏左右内边距：图标距左 40、二维码外盒距右 40，宽松对称
  const qrBox = 176; // size=41（当前商店链接版本 4）时 modulePx=4，drawSize=164，盒子四周自带宽松缓冲
  const leftX = sideInset + 124 + 28; // 图标右缘再往右 28px
  return {
    width: EXPORT_POSTER_WIDTH,
    height,
    cornerRadius: EXPORT_CORNER_RADIUS,
    board: { x: boardX, y: boardY, width: boardW, height: boardH },
    footerTop,
    includeWatermark,
    icon: { x: sideInset, y: footerTop + 68, size: 124 },
    title: { x: leftX, baselineY: footerTop + 120, fontSize: 50 },
    slogan: { x: leftX, baselineY: footerTop + 164, fontSize: 27 },
    meta: { x: leftX, baselineY: footerTop + 204, fontSize: 21 },
    qr: {
      x: EXPORT_POSTER_WIDTH - sideInset - qrBox,
      y: footerTop + 42,
      outerSize: qrBox,
      captionBaselineY: footerTop + 240,
    },
    ruleY: footerTop, // 直线分隔就在木板底边与水印栏顶边交界处，不再下移
    pixelRatio: EXPORT_PIXEL_RATIO,
    pixelWidth: Math.round(EXPORT_POSTER_WIDTH * EXPORT_PIXEL_RATIO),
    pixelHeight: Math.min(EXPORT_MAX_BITMAP_HEIGHT, Math.round(height * EXPORT_PIXEL_RATIO)),
  };
}

export interface PageBoardScalePlan {
  /** 屏幕 CSS px -> 设计稿 px 的缩放倍率（初始按木板外宽 boardRect.width 映射到全画布宽 1200，超出安全高时本页 fit 微缩） */
  scale: number;
  /** 本页屏幕内容纵向跨度（sliceBottom - originY，屏幕 px） */
  rawSpan: number;
  /** 本页内边框顶在画布设计坐标中的 y 偏移（= board.borderTop + border*scale） */
  borderScaled: number;
  /** 本页内边框净宽在设计坐标中的宽度（= clientWidth * scale） */
  innerCanvasW: number;
  layout: PosterPageLayout;
}

/**
 * 计算单页橡木外框与内容的统一坐标映射（纯函数，可单测）：
 * 外宽（含 3px 边框）映射到 layout.board.width=1200（无外纸框，木板外框即画布全宽），使 clientWidth*scale 恰好等于内外木框净距，
 * 最右/最下拍立得不外溢不被裁；只有极端单组超 8000 物理像素高时才对本页 scale 与高度等比 fit 微缩。
 */
export function planExportPageBoard(
  screenBoardOuterWidthPx: number,
  originY: number,
  sliceBottom: number,
  borderLeftScreenPx: number,
  clientWidthScreenPx: number,
  includeWatermark = true,
): PageBoardScalePlan {
  const border = Number.isFinite(borderLeftScreenPx) && borderLeftScreenPx > 0 ? borderLeftScreenPx : 3;
  const rawSpan = Math.max(120, sliceBottom - originY);
  const clientW = Math.max(1, clientWidthScreenPx);
  const maxBoardDesignH = maxBoardOuterDesignHeight(includeWatermark);
  let scale = exportBoardScale(screenBoardOuterWidthPx);
  let boardOuterDesignH = rawSpan * scale + border * 2 * scale;
  if (boardOuterDesignH > maxBoardDesignH) {
    scale *= maxBoardDesignH / boardOuterDesignH;
    boardOuterDesignH = maxBoardDesignH;
  }
  const layout = posterPageLayout(boardOuterDesignH, includeWatermark);
  return {
    scale,
    rawSpan,
    borderScaled: border * scale,
    innerCanvasW: clientW * scale,
    layout,
  };
}

/** 水印 footer 的日期/数量行：多页写清「第 i/N 张」，避免只写全天总张数让人误会漏照片 */
export function exportWatermarkMetaText(
  dayText: string,
  photoCount: number,
  pageIndex: number,
  pageCount: number,
): string {
  if (pageCount > 1) return `${dayText} · 第 ${pageIndex + 1}/${pageCount} 张`;
  return `${dayText} · ${photoCount} 张照片`;
}

export function qrCaptionCenterX(layout: PosterPageLayout): number {
  return layout.qr.x + layout.qr.outerSize / 2;
}

/**
 * object-fit: cover 的源裁剪矩形：把任意比例照片填满目标相框且不拉伸变形。
 */
export function coverCropRect(
  imgWidth: number,
  imgHeight: number,
  boxWidth: number,
  boxHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const iw = Math.max(1, imgWidth);
  const ih = Math.max(1, imgHeight);
  const bw = Math.max(1, boxWidth);
  const bh = Math.max(1, boxHeight);
  const imgRatio = iw / ih;
  const boxRatio = bw / bh;
  if (imgRatio > boxRatio) {
    const sh = ih;
    const sw = ih * boxRatio;
    return { sx: (iw - sw) / 2, sy: 0, sw, sh };
  }
  const sw = iw;
  const sh = iw / boxRatio;
  return { sx: 0, sy: (ih - sh) / 2, sw, sh };
}

/**
 * 实测宽度换行（不估算字数）：逐字累加 measureWidth，超出 maxWidth 换行，最多 maxLines 行，溢出补省略号。
 * 英文单词优先在空格处断行；中文按字自然断行。
 */
export function wrapTextLines(
  measureWidth: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  // 保留用户手写换行（与屏幕 pre-wrap 一致），只把行内连续空格压成单空格
  const clean = (text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  const limit = Math.max(1, Math.floor(maxLines));
  const maxW = Math.max(8, maxWidth);
  if (!clean) return [];

  // 英文单词优先整体换行；中文与标点逐字可断；连续超长英文/数字也能硬拆不溢出
  const tokens = clean.match(/[A-Za-z0-9_'’-]+|[ \t]+|\n|./gu) ?? [];
  const lines: string[] = [];
  let cur = '';
  let i = 0;
  let stoppedEarly = false;

  const flush = () => {
    if (cur.trim()) lines.push(cur.trimEnd());
    cur = '';
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (token === '\n') {
      if (cur.trim()) lines.push(cur.trimEnd());
      else if (lines.length > 0) lines.push('');
      cur = '';
      i += 1;
      if (lines.length >= limit && tokens.slice(i).some((t) => t.trim().length > 0)) {
        stoppedEarly = true;
        break;
      }
      continue;
    }
    if (/^[ \t]+$/.test(token)) {
      if (!cur) {
        i += 1;
        continue;
      }
      if (measureWidth(`${cur} `) <= maxW) cur = `${cur} `;
      i += 1;
      continue;
    }
    if (measureWidth(token) <= maxW) {
      if (cur && measureWidth(`${cur}${token}`) > maxW) {
        if (lines.length + 1 >= limit) {
          stoppedEarly = true;
          break;
        }
        flush();
      }
      cur = cur ? `${cur}${token}` : token;
      i += 1;
      continue;
    }
    // 超长不可断 token：逐字装入，已消费的字符从当前 token 中扣除，未消费部分留在下一轮
    let consumedChars = 0;
    const chars = Array.from(token);
    for (const ch of chars) {
      if (cur && measureWidth(cur + ch) > maxW) {
        if (lines.length + 1 >= limit) {
          stoppedEarly = true;
          break;
        }
        flush();
      }
      cur += ch;
      consumedChars += 1;
    }
    if (stoppedEarly) break;
    tokens[i] = chars.slice(consumedChars).join('');
  }

  flush();

  const overflowed = stoppedEarly || lines.length > limit;
  if (lines.length > limit) {
    lines.length = limit;
  }
  if (overflowed && lines.length > 0) {
    // 末尾若只剩空行，省略号挂在最后一个有内容的行上
    while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const ellipsis = '…';
    // 按 Unicode 码点截断，避免把 emoji 代理对切半显示成乱码
    const chars = Array.from(lines[lines.length - 1] ?? '');
    while (chars.length > 0 && measureWidth(`${chars.join('')}${ellipsis}`) > maxW) {
      chars.pop();
    }
    lines[lines.length - 1] = `${chars.join('')}${ellipsis}`;
  }
  return lines;
}

/**
 * 单日导出只带「贴在这一块木板上的贴纸」：
 * - board:<day> 锚点贴纸；
 * - 锚点 id 出现在这块木板内部（tile:* / block:*）的贴纸；
 * - 页头 header、搜索框 search、页面级 page、其它木板的贴纸一律不画。
 */
export function stickerBelongsToBoard(
  item: Pick<PlacedSticker, 'anchor'>,
  day: string,
  boardAnchorNames: ReadonlySet<string>,
): boolean {
  const a = item.anchor;
  if (a === `board:${day}`) return true;
  if (a === 'page' || a === 'header' || a === 'search') return false;
  if (boardAnchorNames.has(a)) return true;
  // 旧整墙分组留下的失锚 block 贴纸 / 删照片后下标失效的 tile 贴纸：
  // 屏幕会回退到同随感仍在的瓦片显示；只要这块木板上仍有该随感的瓦片锚点，就归这块木板
  if (a.startsWith('block:') || a.startsWith('tile:')) {
    const momentId = stickerAnchorMomentId(a);
    if (momentId) {
      for (const name of boardAnchorNames) {
        if (name.startsWith('tile:') && stickerAnchorMomentId(name) === momentId) return true;
      }
    }
  }
  return false;
}

export function boardBlockAnchorName(anchor: string | undefined): string | null {
  return anchor && anchor.startsWith('block:') ? anchor : null;
}
