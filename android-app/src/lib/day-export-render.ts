/**
 * 按天照片墙导出 Canvas 渲染（仅在浏览器 / ArkWeb 运行，不进 node 纯逻辑测试）。
 * 原则：
 * - 屏幕这块 `.moment-wall` 长什么样，导出就是什么样：直接测 DOM 的布局位置、手动偏移、旋转、图钉与贴纸中心；
 * - 木板配色始终实时读取 `.moment-wall` 的 computed CSS 变量（深色/浅色跟随当前屏幕与系统主题，不另设浅色木板）；
 * - 外相框为带圆润倒角的奶黄纸张框（内围保留原橡木框），可选是否带底部品牌/二维码水印；
 * - 字体用与 DOM 完全相同的 fontFamily 栈（Canvas 逐字回退规则与 DOM 一致），换行逐字 measureText 实测；
 * - 照片与贴纸透明 PNG 按绘制尺寸绘制，图片分批解码避免内存尖峰，单张失败画手绘占位不拖垮整张图；
 * - 输出真圆角透明通道 PNG（最外轮廓四角 alpha=0，保存与分享均使用 .png 后缀，不丢圆角）；
 * - 超采样输出 2000px 宽（设计坐标仍为 1200，ctx.scale(pixelRatio, pixelRatio) 一次后全按设计坐标画）；
 * - 会话式按页懒渲染：预览只画当前页；每次只解码本页用到的照片与贴纸，画完释放位图并回收临时 canvas。
 */
import { formatYMD } from './date.ts';
import {
  APP_BRAND_NAME,
  APP_BRAND_SLOGAN,
  APP_HARMONY_DOWNLOAD_URL,
  EXPORT_FRAME_PAPER_COLOR,
  EXPORT_OUTPUT_WIDTH_PX,
  EXPORT_PNG_MIME,
  LIGHT_CORK_PALETTE,
  coverCropRect,
  exportWatermarkMetaText,
  maxExportPageSpanScreenPx,
  packBlocksIntoPages,
  planExportPageBoard,
  posterPageLayout,
  qrCaptionCenterX,
  stickerBelongsToBoard,
  wrapTextLines,
} from './day-export.ts';
import type { CorkPalette, PosterPageLayout } from './day-export.ts';
import { buildQrMatrix } from './qr-matrix.ts';
import { resolveSticker, stickerBaseSize } from './stickers.ts';
import type { PlacedSticker, StickerLibraryState } from './stickers.ts';
import {
  findMomentFallbackAnchor,
  readWallBox,
  stickerAnchorMomentId,
  stickerCenterFromPlacement,
} from './wall-gesture.ts';
import type { RectBox } from './wall-gesture.ts';

/** 品牌图标复用 public/icon-512.png（与 App 图标同源，避免打包重复副本） */
const APP_ICON_URL = `${import.meta.env.BASE_URL}icon-512.png`;

export interface DayExportOptions {
  boardEl: HTMLElement;
  pageEl: HTMLElement;
  day: string;
  library: StickerLibraryState;
  placedStickers: readonly PlacedSticker[];
  /** 是否在奶黄纸框底部带图标/宣传语/二维码水印（false 为无水印纯净版） */
  includeWatermark: boolean;
  photoCountHint: number;
}

export interface DayExportResult {
  /** 按页顺序的 PNG data URL（最外轮廓四角为全透明像素） */
  dataUrls: string[];
  fileBaseName: string;
  width: number;
  height: number;
}

interface TileBoxInfo {
  id: string;
  blockIndex: number;
  zSort: number;
  domOrder: number;
  x: number;
  y: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  tilt: number;
  pinX: number;
  pinColor: string;
  pinRadius: number;
  isHero: boolean;
  isNote: boolean;
  noteBg: string;
  photoSrc: string | null;
  photoBox: { x: number; y: number; w: number; h: number } | null;
  noteText: string;
  dateText: string;
  textFamily: string;
  textWeight: string;
  textSize: number;
  textLineHeight: number;
  textColor: string;
  dateFamily: string;
  dateSize: number;
  dateColor: string;
  noteLineClamp: number;
  dateTopY: number;
  contentTop: number;
  padL: number;
  padR: number;
  padT: number;
}

interface StickerDrawInfo {
  src: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  scale: number;
  rotation: number;
  z: number;
}

interface BoardMeasurement {
  palette: CorkPalette;
  boardOuterWidth: number;
  clientWidth: number;
  borderLeft: number;
  borderTop: number;
  radius: number;
  tiles: TileBoxInfo[];
  stickers: StickerDrawInfo[];
  blockIndicesByPage: number[][];
  stickerPages: StickerDrawInfo[][];
  sliceTops: number[];
  sliceBottoms: number[];
}

function pxNum(value: string, fallback = 0): number {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 沿 offsetParent 链累加到 stopAt（结果相对 stopAt 的 padding edge，不受 transform 影响） */
function layoutPosIn(el: HTMLElement, stopAt: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = el;
  let guard = 0;
  while (cur && cur !== stopAt && guard < 30) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
    guard += 1;
  }
  return { x, y };
}

function numericZ(el: HTMLElement): number {
  const z = getComputedStyle(el).zIndex;
  if (z === 'auto' || z === '') return 0;
  const n = parseInt(z, 10);
  return Number.isFinite(n) ? n : 0;
}

function readPalette(boardEl: HTMLElement): CorkPalette {
  const cs = getComputedStyle(boardEl);
  const read = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const rootCs = getComputedStyle(document.documentElement);
  return {
    corkBg: read('--cork-bg', LIGHT_CORK_PALETTE.corkBg),
    corkFleckLight: read('--cork-fleck-light', LIGHT_CORK_PALETTE.corkFleckLight),
    corkFleckDark: read('--cork-fleck-dark', LIGHT_CORK_PALETTE.corkFleckDark),
    corkRim: read('--cork-rim', LIGHT_CORK_PALETTE.corkRim),
    corkEdge: read('--cork-edge', LIGHT_CORK_PALETTE.corkEdge),
    polaroid: read('--polaroid', LIGHT_CORK_PALETTE.polaroid),
    polaroidInk: read('--polaroid-ink', LIGHT_CORK_PALETTE.polaroidInk),
    polaroidSoft: read('--polaroid-soft', LIGHT_CORK_PALETTE.polaroidSoft),
    polaroidLine: read('--polaroid-line', LIGHT_CORK_PALETTE.polaroidLine),
    ink: rootCs.getPropertyValue('--ink').trim() || LIGHT_CORK_PALETTE.ink,
  };
}

function collectBoardAnchorsRelativeToPage(boardEl: HTMLElement): Set<string> {
  const set = new Set<string>();
  const selfName = boardEl.dataset.stickerAnchor;
  if (selfName) set.add(selfName);
  boardEl.querySelectorAll<HTMLElement>('[data-sticker-anchor]').forEach((el) => {
    const name = el.dataset.stickerAnchor;
    if (name) set.add(name);
  });
  return set;
}

function measurePageAnchors(pageEl: HTMLElement): { anchors: Map<string, RectBox>; pageBox: RectBox } {
  const pageRect = pageEl.getBoundingClientRect();
  const anchors = new Map<string, RectBox>();
  pageEl.querySelectorAll<HTMLElement>('[data-sticker-anchor]').forEach((el) => {
    const name = el.dataset.stickerAnchor;
    if (!name) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    anchors.set(name, {
      left: r.left - pageRect.left,
      top: r.top - pageRect.top,
      width: r.width,
      height: r.height,
    });
  });
  return {
    anchors,
    pageBox: { left: 0, top: 0, width: Math.max(1, pageRect.width), height: Math.max(1, pageRect.height) },
  };
}

function measureBoard(opts: DayExportOptions): BoardMeasurement {
  const { boardEl, pageEl, day, library, placedStickers, includeWatermark } = opts;
  const palette = readPalette(boardEl);
  const boardRect = boardEl.getBoundingClientRect();
  const pageRect = pageEl.getBoundingClientRect();
  const bcs = getComputedStyle(boardEl);
  const borderLeft = pxNum(bcs.borderLeftWidth, 3);
  const borderTop = pxNum(bcs.borderTopWidth, 3);
  const radius = pxNum(bcs.borderTopLeftRadius, 14);
  const clientWidth = boardEl.clientWidth || boardRect.width - borderLeft * 2;

  // 顶层 .moment-block 列表，用来给瓦片标记所属块下标以便「只在块之间分页」
  const blockEls = Array.from(boardEl.children).filter((el): el is HTMLElement =>
    (el as HTMLElement).classList.contains('moment-block'),
  );
  const blockIndexOf = new Map<HTMLElement, number>();
  blockEls.forEach((el, index) => blockIndexOf.set(el, index));

  const tileEls = Array.from(boardEl.querySelectorAll<HTMLElement>('.moment-tile[data-tile-id]'));
  const tiles: TileBoxInfo[] = [];

  tileEls.forEach((el, domOrder) => {
    const pos = layoutPosIn(el, boardEl);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w <= 0 || h <= 0) return;
    const parentBlock = el.closest<HTMLElement>('.moment-block');
    const blockIndex = parentBlock && blockIndexOf.has(parentBlock) ? blockIndexOf.get(parentBlock)! : 0;
    const tcs = getComputedStyle(el);
    const isNote = el.dataset.kind === 'note';
    const isHero = el.dataset.size === 'hero';
    const pinColor = tcs.getPropertyValue('--pin-color').trim() || '#e58d8d';
    const dx = pxNum(el.style.getPropertyValue('--drag-x'), 0);
    const dy = pxNum(el.style.getPropertyValue('--drag-y'), 0);
    const tilt = pxNum(el.style.getPropertyValue('--tilt'), 0);
    const pinX = pxNum(el.style.getPropertyValue('--pin-x'), 50);

    let photoSrc: string | null = null;
    let photoBox: { x: number; y: number; w: number; h: number } | null = null;
    let noteText = '';
    let dateText = '';
    let noteLineClamp = 2;
    let dateTopY = 0;
    let contentTop = 0;
    let textFamily = tcs.fontFamily;
    let textWeight = tcs.fontWeight || '400';
    let textSize = 13;
    let textLineHeight = 19;
    let textColor = palette.polaroidInk;
    let dateFamily = textFamily;
    let dateSize = 10.5;
    let dateColor = palette.polaroidSoft;
    const padL = pxNum(tcs.paddingLeft, 6);
    const padR = pxNum(tcs.paddingRight, 6);
    const padT = pxNum(tcs.paddingTop, 6);
    const borderL = pxNum(tcs.borderLeftWidth, 1);
    const borderT = pxNum(tcs.borderTopWidth, 1);

    if (isNote) {
      const card = el.querySelector<HTMLElement>('.moment-note-card');
      const textEl = el.querySelector<HTMLElement>('.moment-note-card-text');
      const dateEl = el.querySelector<HTMLElement>('.moment-note-card-date');
      if (card) {
        const cp = layoutPosIn(card, el);
        contentTop = cp.y + borderT;
      }
      if (textEl) {
        const fcs = getComputedStyle(textEl);
        noteText = (textEl.textContent ?? '').trim();
        textFamily = fcs.fontFamily;
        textWeight = fcs.fontWeight || '400';
        textSize = pxNum(fcs.fontSize, 15);
        textLineHeight = pxNum(fcs.lineHeight, textSize * 1.5);
        textColor = fcs.color || palette.polaroidInk;
        contentTop = layoutPosIn(textEl, el).y + borderT;
        const clampRaw = parseInt(fcs.getPropertyValue('-webkit-line-clamp') || '', 10);
        if (Number.isFinite(clampRaw) && clampRaw > 0) noteLineClamp = clampRaw;
      }
      if (dateEl) {
        const dcs = getComputedStyle(dateEl);
        dateText = (dateEl.textContent ?? '').trim();
        dateFamily = dcs.fontFamily;
        dateSize = pxNum(dcs.fontSize, 11);
        dateColor = dcs.color || palette.polaroidSoft;
        dateTopY = layoutPosIn(dateEl, el).y + borderT;
      }
    } else {
      const img = el.querySelector<HTMLImageElement>('.moment-tile-photo img');
      const photoWrap = el.querySelector<HTMLElement>('.moment-tile-photo');
      if (img) {
        const attrSrc = img.getAttribute('src') || img.src;
        photoSrc = attrSrc || null;
      }
      if (photoWrap) {
        const pp = layoutPosIn(photoWrap, el);
        photoBox = {
          x: pp.x + borderL,
          y: pp.y + borderT,
          w: photoWrap.offsetWidth,
          h: photoWrap.offsetHeight,
        };
      }
      const caption = el.querySelector<HTMLElement>('.moment-tile-caption');
      const noteEl = el.querySelector<HTMLElement>('.moment-tile-note');
      const dateEl = el.querySelector<HTMLElement>('.moment-tile-date');
      if (caption) {
        const cp = layoutPosIn(caption, el);
        contentTop = cp.y + borderT + pxNum(getComputedStyle(caption).paddingTop, 7);
      } else if (photoBox) {
        contentTop = photoBox.y + photoBox.h + 6;
      }
      if (noteEl) {
        const ncs = getComputedStyle(noteEl);
        noteText = (noteEl.textContent ?? '').trim();
        textFamily = ncs.fontFamily;
        textWeight = ncs.fontWeight || '400';
        textSize = pxNum(ncs.fontSize, 13);
        textLineHeight = pxNum(ncs.lineHeight, textSize * 1.45);
        textColor = ncs.color || palette.polaroidInk;
      }
      if (dateEl) {
        const dcs = getComputedStyle(dateEl);
        dateText = (dateEl.textContent ?? '').trim();
        dateFamily = dcs.fontFamily;
        dateSize = pxNum(dcs.fontSize, 10.5);
        dateColor = dcs.color || palette.polaroidSoft;
      }
    }

    tiles.push({
      id: el.dataset.tileId || `${domOrder}`,
      blockIndex,
      zSort: numericZ(el),
      domOrder,
      x: pos.x,
      y: pos.y,
      w,
      h,
      dx,
      dy,
      tilt,
      pinX,
      pinColor,
      pinRadius: isHero ? 10 : 7.5,
      isHero,
      isNote,
      noteBg: isNote ? getComputedStyle(el).backgroundColor || '#f8f0dc' : palette.polaroid,
      photoSrc,
      photoBox,
      noteText,
      dateText,
      textFamily,
      textWeight,
      textSize,
      textLineHeight,
      textColor,
      dateFamily,
      dateSize,
      dateColor,
      noteLineClamp,
      dateTopY,
      contentTop,
      padL,
      padR,
      padT,
    });
  });

  // 每个块的屏幕坐标纵向跨度（compactBlocks 下标即分页用的紧凑块下标）
  const compactBlocks: { originalIndex: number; top: number; bottom: number }[] = [];
  for (let bi = 0; bi < Math.max(1, blockEls.length); bi += 1) {
    const group = tiles.filter((t) => t.blockIndex === bi);
    if (group.length === 0) continue;
    let minTop = Infinity;
    let maxBottom = -Infinity;
    for (const t of group) {
      minTop = Math.min(minTop, t.y + t.dy);
      maxBottom = Math.max(maxBottom, t.y + t.dy + t.h);
    }
    compactBlocks.push({ originalIndex: bi, top: minTop, bottom: maxBottom });
  }
  // 把 tile.blockIndex 重写成 compactBlocks 的下标
  const origToCompact = new Map<number, number>();
  compactBlocks.forEach((b, idx) => origToCompact.set(b.originalIndex, idx));
  for (const t of tiles) t.blockIndex = origToCompact.get(t.blockIndex) ?? 0;
  const cleanIntervals = compactBlocks.map((b) => ({ top: b.top - 10, bottom: b.bottom + 6 }));

  const maxSpanScreenPx = maxExportPageSpanScreenPx(boardRect.width || clientWidth, includeWatermark);
  const pageGroups = packBlocksIntoPages(cleanIntervals, maxSpanScreenPx);
  const blockIndicesByPage = pageGroups;
  const sliceTops: number[] = [];
  const sliceBottoms: number[] = [];
  pageGroups.forEach((group, pageIdx) => {
    const groupTiles = tiles.filter((t) => group.includes(t.blockIndex));
    const minTileTop = groupTiles.length ? Math.min(...groupTiles.map((t) => t.y + t.dy)) : cleanIntervals[group[0]]?.top ?? 0;
    const maxTileBottom = groupTiles.length ? Math.max(...groupTiles.map((t) => t.y + t.dy + t.h)) : cleanIntervals[group[0]]?.bottom ?? 400;
    // 图钉在屏幕坐标里探出卡片顶部约 22.5px：后续页顶部留出 24px 屏幕 px；第一页保留完整 0 起点木板内边距
    const rawTop = pageIdx === 0 ? 0 : Math.max(0, minTileTop - 24);
    sliceTops.push(rawTop);
    if (pageIdx === pageGroups.length - 1) {
      sliceBottoms.push(maxTileBottom + 14);
    } else {
      const nextGroup = pageGroups[pageIdx + 1];
      const nextGroupTiles = tiles.filter((t) => nextGroup.includes(t.blockIndex));
      const nextMin = nextGroupTiles.length ? Math.min(...nextGroupTiles.map((t) => t.y + t.dy)) : maxTileBottom + 16;
      sliceBottoms.push(Math.max(maxTileBottom + 4, nextMin - 24));
    }
  });

  // 贴纸：仅这块木板上的，坐标与 StickerDecor 完全同一套公式，再换算成相对木板内边框原点
  const { anchors, pageBox } = measurePageAnchors(pageEl);
  const wallBox = readWallBox(pageEl);
  const thisBoardBoxInPage: RectBox = {
    left: boardRect.left - pageRect.left,
    top: boardRect.top - pageRect.top,
    width: boardRect.width,
    height: boardRect.height,
  };
  const boardAnchorNames = collectBoardAnchorsRelativeToPage(boardEl);
  const boardAnchors = new Map<string, RectBox>();
  for (const [name, box] of anchors) {
    if (boardAnchorNames.has(name)) boardAnchors.set(name, box);
  }
  const boardContentLeftInPage = boardRect.left - pageRect.left + borderLeft;
  const boardContentTopInPage = boardRect.top - pageRect.top + borderTop;
  const stickers: StickerDrawInfo[] = [];
  for (const item of placedStickers) {
    if (!stickerBelongsToBoard(item, day, boardAnchorNames)) continue;
    const def = resolveSticker(item.stickerId, library);
    if (!def) continue;
    const base = stickerBaseSize(def);
    const anchorMomentId = stickerAnchorMomentId(item.anchor);
    // 失锚 block / tile 贴纸只在本木板内回退查找同随感瓦片，避免吸附到别的天的木板
    const fallbackAnchor =
      item.anchor.startsWith('block:') || item.anchor.startsWith('tile:')
        ? findMomentFallbackAnchor(boardAnchors, anchorMomentId)
        : undefined;
    const center = stickerCenterFromPlacement(
      item,
      anchors,
      pageBox,
      base.width,
      base.height,
      true,
      wallBox,
      fallbackAnchor,
      [thisBoardBoxInPage],
    );
    if (!center) continue;
    stickers.push({
      src: def.src,
      cx: center.x - boardContentLeftInPage,
      cy: center.y - boardContentTopInPage,
      width: base.width,
      height: base.height,
      scale: item.scale,
      rotation: item.rotation,
      z: item.z,
    });
  }
  stickers.sort((a, b) => a.z - b.z);

  // 贴纸按中心所在页归属（基于原始分页边界），再把该页上下切片扩到能完整包住贴纸包围盒，
  // 防止跨页切线上贴纸被裁一半或丢掉；贴纸只画在归属页，不会在相邻页重复出现
  const stickerPages: StickerDrawInfo[][] = Array.from(
    { length: Math.max(1, pageGroups.length) },
    () => [],
  );
  for (const sticker of stickers) {
    let pageIdx = Math.max(0, pageGroups.length - 1);
    for (let pi = 0; pi < pageGroups.length - 1; pi += 1) {
      if (sticker.cy < sliceTops[pi + 1]) {
        pageIdx = pi;
        break;
      }
    }
    stickerPages[pageIdx]?.push(sticker);
  }
  for (let pi = 0; pi < stickerPages.length; pi += 1) {
    const list = stickerPages[pi];
    if (!list || list.length === 0) continue;
    let top = sliceTops[pi] ?? 0;
    let bottom = sliceBottoms[pi] ?? 400;
    for (const sticker of list) {
      const radius = (Math.hypot(sticker.width, sticker.height) * sticker.scale) / 2 + 4;
      top = Math.min(top, sticker.cy - radius);
      bottom = Math.max(bottom, sticker.cy + radius);
    }
    const safeTop = Math.max(0, top);
    sliceTops[pi] = safeTop;
    sliceBottoms[pi] = Math.max(safeTop + 120, bottom);
  }

  return {
    palette,
    boardOuterWidth: boardRect.width || boardEl.offsetWidth || clientWidth + borderLeft * 2,
    clientWidth,
    borderLeft,
    borderTop,
    radius,
    tiles,
    stickers,
    blockIndicesByPage,
    stickerPages,
    sliceTops,
    sliceBottoms,
  };
}

/* ---------- 图片顺序/小并发加载，控制内存峰值 ---------- */

function loadImageOnce(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    const done = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => done(null), 20_000);
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(() => done(img)).catch(() => done(img));
      } else {
        done(img);
      }
    };
    img.onerror = () => done(null);
    img.src = src;
  });
}

async function loadImageMap(urls: readonly string[], concurrency = 3): Promise<Map<string, HTMLImageElement | null>> {
  const unique = Array.from(new Set(urls.filter((u) => !!u)));
  const result = new Map<string, HTMLImageElement | null>();
  let cursor = 0;
  const worker = async () => {
    while (cursor < unique.length) {
      const index = cursor++;
      const url = unique[index];
      result.set(url, await loadImageOnce(url));
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, unique.length)) }, () => worker());
  await Promise.all(workers);
  return result;
}

/* ---------- Canvas 绘制辅助 ---------- */

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** 四角分别指定圆角半径（顺序：左上、右上、右下、左下），同样用 arcTo 保证各端一致 */
function roundedRectPathRadii(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rTL: number,
  rTR: number,
  rBR: number,
  rBL: number,
): void {
  const maxR = Math.max(0, Math.min(w, h) / 2);
  const tl = Math.max(0, Math.min(rTL, maxR));
  const tr = Math.max(0, Math.min(rTR, maxR));
  const br = Math.max(0, Math.min(rBR, maxR));
  const bl = Math.max(0, Math.min(rBL, maxR));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** 生成与 CSS radial-gradient 斑点相近的软木颗粒纹理（屏幕 CSS 像素坐标系下 160px 周期） */
function createCorkPattern(ctx: CanvasRenderingContext2D, palette: CorkPalette): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 128;
  tile.height = 128;
  const c = tile.getContext('2d');
  if (!c) return null;
  // 用确定性伪随机布点，斑点尺寸与 CSS 的 11/17/29/37 接近
  let seed = 20261227;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 140; i += 1) {
    const x = rand() * 128;
    const y = rand() * 128;
    const r = 0.7 + rand() * 1.2;
    c.fillStyle = i % 3 === 0 ? palette.corkFleckLight : palette.corkFleckDark;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  return ctx.createPattern(tile, 'repeat');
}

/** 奶黄纸张细腻纸纹（确定性伪随机暖色纤维点，极淡不抢主体） */
function createPaperPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const c = tile.getContext('2d');
  if (!c) return null;
  let seed = 69176239;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 180; i += 1) {
    const x = rand() * 96;
    const y = rand() * 96;
    const r = 0.45 + rand() * 0.8;
    c.fillStyle =
      i % 3 === 0 ? 'rgba(255, 251, 240, 0.42)' : 'rgba(168, 132, 78, 0.075)';
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  return ctx.createPattern(tile, 'repeat');
}

function drawCorkBoard(
  ctx: CanvasRenderingContext2D,
  layout: PosterPageLayout,
  palette: CorkPalette,
  borderPx: number,
  radius: number,
  pattern: CanvasPattern | null,
  scale: number,
): void {
  const { x, y, width, height } = layout.board;
  const r = radius * scale;
  // 带水印时木板下沿与底部水印栏平直相接：交界下两角不倒角（0 圆角直切），底部不画粗墨线，只留极细分隔直线
  const straightBottom = layout.includeWatermark;
  const rBR = straightBottom ? 0 : r;
  const rBL = straightBottom ? 0 : r;
  const rInBR = straightBottom ? 0 : Math.max(2, r - borderPx);
  const rInBL = straightBottom ? 0 : Math.max(2, r - borderPx);
  ctx.save();
  roundedRectPathRadii(ctx, x, y, width, height, r, r, rBR, rBL);
  ctx.fillStyle = palette.corkRim;
  ctx.fill();
  ctx.clip();
  if (straightBottom) {
    ctx.beginPath();
    ctx.moveTo(x + borderPx / 2, y + height);
    ctx.lineTo(x + borderPx / 2, y + r);
    ctx.arcTo(x + borderPx / 2, y + borderPx / 2, x + r, y + borderPx / 2, Math.max(0, r - borderPx / 2));
    ctx.lineTo(x + width - r, y + borderPx / 2);
    ctx.arcTo(x + width - borderPx / 2, y + borderPx / 2, x + width - borderPx / 2, y + r, Math.max(0, r - borderPx / 2));
    ctx.lineTo(x + width - borderPx / 2, y + height);
  } else {
    roundedRectPath(
      ctx,
      x + borderPx / 2,
      y + borderPx / 2,
      Math.max(1, width - borderPx),
      Math.max(1, height - borderPx),
      Math.max(2, r - borderPx / 2),
    );
  }
  ctx.lineWidth = borderPx;
  ctx.strokeStyle = palette.ink;
  ctx.stroke();
  roundedRectPathRadii(ctx, x, y, width, height, r, r, rBR, rBL);
  ctx.clip();

  // 内圈橡木框高光与木纹细条（在原橡木色基础上勾两道木框线，不换背景材质）
  ctx.strokeStyle = palette.corkEdge;
  ctx.lineWidth = Math.max(1.2, borderPx * 0.24);
  roundedRectPathRadii(
    ctx,
    x + borderPx * 1.45,
    y + borderPx * 1.45,
    width - borderPx * 2.9,
    height - borderPx * 2.9,
    Math.max(2, r - borderPx),
    Math.max(2, r - borderPx),
    rInBR,
    rInBL,
  );
  ctx.stroke();

  // 软木区域（木框内缩 4px 屏幕坐标）
  const rimInset = borderPx + 4.5 * scale;
  const cx = x + rimInset;
  const cy = y + rimInset;
  const cw = width - rimInset * 2;
  const ch = height - rimInset * 2;
  ctx.save();
  roundedRectPathRadii(
    ctx,
    cx,
    cy,
    cw,
    ch,
    Math.max(2, r - rimInset * 0.6),
    Math.max(2, r - rimInset * 0.6),
    straightBottom ? 0 : Math.max(2, r - rimInset * 0.6),
    straightBottom ? 0 : Math.max(2, r - rimInset * 0.6),
  );
  ctx.fillStyle = palette.corkBg;
  ctx.fill();
  ctx.clip();
  if (pattern) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  // 软木与木框交界内凹阴影（顶/底/左/右四道柔和渐变）
  const shadowDepth = 22 * scale;
  const darkShadow = 'rgba(70, 40, 15, 0.25)';
  const clear = 'rgba(70, 40, 15, 0)';
  const addGrad = (x0: number, y0: number, x1: number, y1: number, fillRect: () => void) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, darkShadow);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    fillRect();
  };
  addGrad(cx, cy, cx, cy + shadowDepth, () => ctx.fillRect(cx, cy, cw, shadowDepth));
  addGrad(cx, cy + ch, cx, cy + ch - shadowDepth, () => ctx.fillRect(cx, cy + ch - shadowDepth, cw, shadowDepth));
  addGrad(cx, cy, cx + shadowDepth, cy, () => ctx.fillRect(cx, cy, shadowDepth, ch));
  addGrad(cx + cw, cy, cx + cw - shadowDepth, cy, () => ctx.fillRect(cx + cw - shadowDepth, cy, shadowDepth, ch));
  ctx.restore(); // 软木内框 clip
  ctx.restore(); // 外框 clip
}

function drawPin(
  ctx: CanvasRenderingContext2D,
  ox: number,
  pinRadius: number,
  color: string,
  ink: string,
): void {
  const cy = -0.5; // 与 .moment-pin（top:-22.5px 高 44px 居中）圆心一致
  ctx.save();
  ctx.translate(ox, cy);
  // 针尖小细腿（与 ::after 一致旋转 7 度）
  ctx.save();
  ctx.rotate((7 * Math.PI) / 180);
  ctx.fillStyle = 'rgba(43,41,39,0.85)';
  ctx.fillRect(-1, pinRadius - 1, 2, pinRadius * 0.8);
  ctx.restore();
  // 投影
  ctx.fillStyle = 'rgba(43, 41, 39, 0.2)';
  ctx.beginPath();
  ctx.arc(1.6, 2.2, pinRadius, 0, Math.PI * 2);
  ctx.fill();
  // 图钉头
  ctx.fillStyle = color;
  ctx.strokeStyle = ink;
  ctx.lineWidth = pinRadius > 8 ? 1.8 : 1.6;
  ctx.beginPath();
  ctx.ellipse(0, 0, pinRadius, pinRadius * 0.96, 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 高光
  ctx.fillStyle = 'rgba(255, 253, 246, 0.7)';
  ctx.beginPath();
  ctx.ellipse(-pinRadius * 0.34, -pinRadius * 0.36, pinRadius * 0.26, pinRadius * 0.2, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFallbackPhotoBox(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lineColor: string,
): void {
  ctx.save();
  ctx.fillStyle = '#ebe4d8';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = lineColor;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = Math.max(1, w * 0.012);
  // 手绘小山与太阳占位，不画灰底死块
  const cx = w * 0.68;
  const cy = h * 0.3;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.min(w, h) * 0.09, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h * 0.82);
  ctx.lineTo(w * 0.38, h * 0.42);
  ctx.lineTo(w * 0.56, h * 0.64);
  ctx.lineTo(w * 0.7, h * 0.5);
  ctx.lineTo(w * 0.88, h * 0.82);
  ctx.stroke();
  ctx.restore();
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  tile: TileBoxInfo,
  originY: number,
  palette: CorkPalette,
  images: Map<string, HTMLImageElement | null>,
): void {
  ctx.save();
  // 与 DOM transform 完全一致：translate3d(dx, dy, 0) rotate(tilt)，transform-origin 为 (pinX%, 0%)
  ctx.translate(tile.x + tile.dx, tile.y + tile.dy - originY);
  const originX = (tile.pinX / 100) * tile.w;
  ctx.translate(originX, 0);
  ctx.rotate((tile.tilt * Math.PI) / 180);
  ctx.translate(-originX, 0);

  // 拍立得白卡投影与本体
  ctx.save();
  ctx.shadowColor = tile.isHero ? 'rgba(35, 20, 8, 0.34)' : 'rgba(35, 20, 8, 0.3)';
  ctx.shadowBlur = tile.isHero ? 18 : 12;
  ctx.shadowOffsetX = tile.isHero ? 2 : 1;
  ctx.shadowOffsetY = tile.isHero ? 4 : 3;
  roundedRectPath(ctx, 0, 0, tile.w, tile.h, tile.isNote ? 4 : 2.5);
  ctx.fillStyle = tile.noteBg || palette.polaroid;
  ctx.fill();
  ctx.restore();

  roundedRectPath(ctx, 0, 0, tile.w, tile.h, tile.isNote ? 4 : 2.5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.polaroidLine;
  ctx.stroke();

  if (tile.isNote) {
    // 文字纸片：方格纸纹理
    ctx.save();
    roundedRectPath(ctx, 1, 1, tile.w - 2, tile.h - 2, 3);
    ctx.clip();
    ctx.strokeStyle = 'rgba(43, 41, 39, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 15; gx < tile.w; gx += 15) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, tile.h);
    }
    for (let gy = 15; gy < tile.h; gy += 15) {
      ctx.moveTo(0, gy);
      ctx.lineTo(tile.w, gy);
    }
    ctx.stroke();
    ctx.restore();

    const innerW = Math.max(20, tile.w - tile.padL - tile.padR);
    ctx.fillStyle = tile.textColor;
    ctx.font = `${tile.textWeight} ${tile.textSize}px ${tile.textFamily}`;
    ctx.textBaseline = 'top';
    const noteMaxLines = Math.max(1, tile.noteLineClamp || 2);
    const noteLines = wrapTextLines(
      (s) => ctx.measureText(s).width,
      tile.noteText,
      innerW,
      noteMaxLines,
    );
    const dateTopY = tile.dateText && tile.dateTopY > 0 ? tile.dateTopY : tile.h - tile.padT - tile.dateSize * 1.3;
    const maxTextBottom = dateTopY - 1;
    let ty = tile.contentTop;
    for (const line of noteLines) {
      if (ty + tile.textLineHeight > maxTextBottom) break;
      ctx.fillText(line, tile.padL, ty);
      ty += tile.textLineHeight;
    }
    if (tile.dateText) {
      ctx.font = `400 ${tile.dateSize}px ${tile.dateFamily}`;
      ctx.fillStyle = tile.dateColor;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'right';
      ctx.fillText(tile.dateText, tile.padL + innerW, dateTopY);
      ctx.textAlign = 'left';
    }
  } else {
    // 照片：object-fit cover
    if (tile.photoBox) {
      const pb = tile.photoBox;
      ctx.save();
      roundedRectPath(ctx, pb.x, pb.y, pb.w, pb.h, 1);
      ctx.clip();
      const img = tile.photoSrc ? images.get(tile.photoSrc) ?? null : null;
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const crop = coverCropRect(img.naturalWidth, img.naturalHeight, pb.w, pb.h);
        try {
          ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, pb.x, pb.y, pb.w, pb.h);
        } catch {
          drawFallbackPhotoBox(ctx, pb.w, pb.h, palette.polaroidSoft);
        }
      } else {
        drawFallbackPhotoBox(ctx, pb.w, pb.h, palette.polaroidSoft);
      }
      ctx.restore();
    }

    // 主图下方文字与日期（只在 showCaption 的卡片有 .moment-tile-caption）
    if (tile.dateText || tile.noteText) {
      const innerW = Math.max(20, tile.w - tile.padL - tile.padR - 2);
      let ty = tile.contentTop;
      ctx.fillStyle = tile.textColor;
      if (tile.noteText) {
        ctx.font = `${tile.textWeight} ${tile.textSize}px ${tile.textFamily}`;
        ctx.textBaseline = 'top';
        const lines = wrapTextLines((s) => ctx.measureText(s).width, tile.noteText, innerW, 2);
        for (const line of lines) {
          if (tile.dateText && ty + tile.textLineHeight > tile.h - tile.dateSize * 1.7) break;
          if (!tile.dateText && ty + tile.textLineHeight > tile.h - 3) break;
          ctx.fillText(line, tile.padL, ty);
          ty += tile.textLineHeight;
        }
        if (tile.dateText) ty += 2;
      }
      if (tile.dateText && ty + tile.dateSize * 1.3 <= tile.h + 1) {
        ctx.font = `400 ${tile.dateSize}px ${tile.dateFamily}`;
        ctx.fillStyle = tile.dateColor;
        ctx.textBaseline = 'top';
        ctx.fillText(tile.dateText, tile.padL, ty);
      }
    }
  }

  // 图钉最后画（压在卡片与文字上方，和 DOM 的 z-index:4 一致）
  drawPin(ctx, originX, tile.pinRadius, tile.pinColor, palette.ink);
  ctx.restore();
}

function drawSticker(
  ctx: CanvasRenderingContext2D,
  sticker: StickerDrawInfo,
  originY: number,
  images: Map<string, HTMLImageElement | null>,
): void {
  const img = images.get(sticker.src) ?? null;
  if (!img) return;
  ctx.save();
  ctx.translate(sticker.cx, sticker.cy - originY);
  ctx.rotate((sticker.rotation * Math.PI) / 180);
  ctx.scale(sticker.scale, sticker.scale);
  ctx.drawImage(img, -sticker.width / 2, -sticker.height / 2, sticker.width, sticker.height);
  ctx.restore();
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  layout: PosterPageLayout,
  options: {
    iconImg: HTMLImageElement | null;
    qr: ReturnType<typeof buildQrMatrix>;
    handFamily: string;
    bodyFamily: string;
    day: string;
    photoCount: number;
    pageIndex: number;
    pageCount: number;
  },
): void {
  // 木板与水印栏交界：横平竖直的极细直线分隔（0.75 设计 px ≈ 1.25 物理像素、低对比淡墨，细到近乎无感；无虚线无圆角）
  ctx.save();
  ctx.strokeStyle = 'rgba(43, 41, 39, 0.22)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(0, layout.footerTop);
  ctx.lineTo(layout.width, layout.footerTop);
  ctx.stroke();
  ctx.restore();

  // App 图标（奶油底圆角小方标，加一圈细墨线与硬投影）
  const ic = layout.icon;
  ctx.save();
  ctx.fillStyle = 'rgba(43,41,39,0.14)';
  roundedRectPath(ctx, ic.x + 3, ic.y + 4, ic.size, ic.size, 26);
  ctx.fill();
  roundedRectPath(ctx, ic.x, ic.y, ic.size, ic.size, 26);
  ctx.fillStyle = '#fbf6ea';
  ctx.fill();
  ctx.save();
  ctx.clip();
  if (options.iconImg) {
    ctx.drawImage(options.iconImg, ic.x, ic.y, ic.size, ic.size);
  }
  ctx.restore();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#2b2927';
  roundedRectPath(ctx, ic.x, ic.y, ic.size, ic.size, 26);
  ctx.stroke();
  ctx.restore();

  // 标题荧光笔色带 + 手写体「记念」+ 楷体宣传语
  ctx.save();
  ctx.fillStyle = 'rgba(255, 224, 122, 0.88)';
  roundedRectPath(ctx, layout.title.x - 6, layout.title.baselineY - layout.title.fontSize * 0.34, layout.title.fontSize * 2.35, layout.title.fontSize * 0.42, 4);
  ctx.fill();

  ctx.fillStyle = '#2b2927';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${layout.title.fontSize}px ${options.handFamily}`;
  ctx.fillText(APP_BRAND_NAME, layout.title.x, layout.title.baselineY);

  ctx.font = `400 ${layout.slogan.fontSize}px ${options.bodyFamily}`;
  ctx.fillStyle = '#3d3833';
  ctx.fillText(APP_BRAND_SLOGAN, layout.slogan.x, layout.slogan.baselineY);

  ctx.font = `400 ${layout.meta.fontSize}px ${options.bodyFamily}`;
  ctx.fillStyle = '#6f695f';
  const metaText = exportWatermarkMetaText(
    formatYMD(options.day),
    options.photoCount,
    options.pageIndex,
    options.pageCount,
  );
  ctx.fillText(metaText, layout.meta.x, layout.meta.baselineY);
  ctx.restore();

  // 二维码：不要白底卡与墨线方框，直接把深墨模块画在奶黄纸上（静区自然融入纸色）。
  // 切到设备物理像素坐标画整数像素模块，避免超采样 k=5/3 下模块边长出现 6.67 小数像素而糊边
  const q = layout.qr;
  ctx.save();
  const k = layout.pixelRatio;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const qOuterDev = q.outerSize * k;
  const modulePx = Math.max(4, Math.floor(qOuterDev / options.qr.size));
  const drawSize = modulePx * options.qr.size;
  const ox = Math.round(q.x * k + (qOuterDev - drawSize) / 2);
  const oy = Math.round(q.y * k + (qOuterDev - drawSize) / 2);
  ctx.fillStyle = '#221d17';
  for (let r = 0; r < options.qr.size; r += 1) {
    for (let c = 0; c < options.qr.size; c += 1) {
      if (options.qr.cells[r][c]) {
        ctx.fillRect(ox + c * modulePx, oy + r * modulePx, modulePx, modulePx);
      }
    }
  }
  ctx.restore();

  ctx.save();
  ctx.font = `400 20px ${options.bodyFamily}`;
  ctx.fillStyle = '#4a4236';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('扫码下载', qrCaptionCenterX(layout), q.captionBaselineY);
  ctx.textAlign = 'left';
  ctx.restore();
}


/** 读取与项目 --font-hand / --font-body 一致的完整字体栈字符串 */
function readProjectFontFamilies(): { handFamily: string; bodyFamily: string } {
  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.left = '-99999px';
  probe.style.top = '0';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.className = 'day-export-font-probe';
  document.body.appendChild(probe);
  try {
    probe.style.fontFamily = 'var(--font-hand)';
    const handFamily = getComputedStyle(probe).fontFamily || 'KaiTi, serif';
    probe.style.fontFamily = 'var(--font-body)';
    const bodyFamily = getComputedStyle(probe).fontFamily || 'KaiTi, sans-serif';
    return { handFamily, bodyFamily };
  } finally {
    probe.remove();
  }
}

async function waitFontsReady(): Promise<void> {
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }
  } catch {
    // 字体检测失败不阻塞导出，Canvas 用栈内可用字体回退
  }
}

/**
 * 导出会话：量好一次木板 DOM 版式与页划分，之后按需逐页渲染（预览只画当前页，保存逐页暂存）。
 * 每次 renderPage 只解码本页用到的照片与贴纸，画完在 finally 里释放解码引用与 canvas 位图内存。
 */
export interface DayBoardExportSession {
  pageCount: number;
  fileBaseName: string;
  /** 输出 PNG 物理像素宽度（2000） */
  width: number;
  /** 指定页输出 PNG 物理像素高度 */
  heightForPage(pageIndex: number): number;
  /** 渲染指定页，返回真圆角透明通道 PNG data URL */
  renderPage(pageIndex: number): Promise<string>;
  dispose(): void;
}

export async function prepareDayBoardExport(opts: DayExportOptions): Promise<DayBoardExportSession> {
  await waitFontsReady();
  const measured = measureBoard(opts);
  const families = readProjectFontFamilies();
  const includeWatermark = opts.includeWatermark;
  const qr = includeWatermark ? buildQrMatrix(APP_HARMONY_DOWNLOAD_URL) : null;
  const iconImg = includeWatermark ? await loadImageOnce(APP_ICON_URL) : null;

  // 软木颗粒 pattern 与纸张纹理各建一次（复用到多页会话，尺寸极小几乎不占内存）
  const patternCanvas = document.createElement('canvas');
  patternCanvas.width = 4;
  patternCanvas.height = 4;
  const patternCtx = patternCanvas.getContext('2d');
  const pattern = patternCtx ? createCorkPattern(patternCtx, measured.palette) : null;
  const paperPattern = patternCtx ? createPaperPattern(patternCtx) : null;

  const pageCount = Math.max(1, measured.blockIndicesByPage.length);
  const dateCompact = opts.day.replace(/-/g, '');
  const fileBaseName = `jinian-wall-${dateCompact}${includeWatermark ? '' : '-nowm'}`;

  const pagePlanOf = (pageIdx: number) => {
    const blockSet = new Set(measured.blockIndicesByPage[pageIdx] ?? []);
    const pageTiles = measured.tiles.filter((t) => blockSet.has(t.blockIndex));
    const originY = measured.sliceTops[pageIdx] ?? 0;
    const sliceBottom = measured.sliceBottoms[pageIdx] ?? originY + 600;
    const plan = planExportPageBoard(
      measured.boardOuterWidth,
      originY,
      sliceBottom,
      measured.borderLeft,
      measured.clientWidth,
      includeWatermark,
    );
    const pageStickers = measured.stickerPages[pageIdx] ?? [];
    return { pageTiles, pageStickers, originY, ...plan };
  };

  let disposed = false;
  const session: DayBoardExportSession = {
    pageCount,
    fileBaseName,
    width: EXPORT_OUTPUT_WIDTH_PX,
    heightForPage(pageIndex: number): number {
      const safeIdx = Math.min(Math.max(0, pageIndex), pageCount - 1);
      return pagePlanOf(safeIdx).layout.pixelHeight;
    },
    async renderPage(pageIndex: number): Promise<string> {
      if (disposed) throw new Error('导出会话已关闭');
      const safeIdx = Math.min(Math.max(0, pageIndex), pageCount - 1);
      const { pageTiles, pageStickers, originY, scale, rawSpan, borderScaled, layout } = pagePlanOf(safeIdx);
      // 只解码当前这一页真正用到的图片 URL
      const pagePhotoUrls = pageTiles.map((t) => t.photoSrc).filter((u): u is string => !!u);
      const pageStickerUrls = pageStickers.map((s) => s.src);
      const [photoImages, stickerImages] = await Promise.all([
        loadImageMap(pagePhotoUrls, 3),
        loadImageMap(pageStickerUrls, 2),
      ]);
      const images = new Map<string, HTMLImageElement | null>([
        ...photoImages.entries(),
        ...stickerImages.entries(),
      ]);
      const canvas = document.createElement('canvas');
      try {
        canvas.width = layout.pixelWidth;
        canvas.height = layout.pixelHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('当前环境无法创建画布');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // 一次性切到设计坐标系：后面全部按 1200 设计宽度 / layout.height 画，位图实际为 2000 宽超采样
        ctx.scale(layout.pixelRatio, layout.pixelRatio);

        // 外轮廓圆角 clip：圆角外像素全部 100% 透明（PNG alpha），四边不留尖角；顶部跟随木板实际圆角
        const boardOuterR = Math.min(layout.width / 2, Math.max(0, measured.radius * scale));
        const rBottom = includeWatermark ? layout.cornerRadius : boardOuterR;
        ctx.save();
        roundedRectPathRadii(ctx, 0, 0, layout.width, layout.height, boardOuterR, boardOuterR, rBottom, rBottom);
        ctx.clip();

        // 1. 仅带水印时先在整幅图（含木板底部接缝下）铺满奶黄纸与纸纹：木板下方只露这一条水印栏，接缝处零透明缝
        if (includeWatermark) {
          ctx.fillStyle = EXPORT_FRAME_PAPER_COLOR;
          ctx.fillRect(0, 0, layout.width, layout.height);
          if (paperPattern) {
            ctx.fillStyle = paperPattern;
            ctx.fillRect(0, 0, layout.width, layout.height);
          }
        }

        // 2. 原橡木框与当天软木底（木板铺满画布全宽，x=0, y=0，无外纸框、无外投影裁切边）
        drawCorkBoard(
          ctx,
          layout,
          measured.palette,
          borderScaled,
          measured.radius,
          pattern,
          scale,
        );

        // 3. 统一在「木板内边框左上、slice 顶为 0」的局部屏幕坐标系绘制与裁剪（P2-1 外宽一致）
        ctx.save();
        ctx.translate(layout.board.x + borderScaled, layout.board.y + borderScaled);
        ctx.scale(scale, scale);
        roundedRectPath(
          ctx,
          2,
          2,
          Math.max(1, measured.clientWidth - 4),
          Math.max(1, rawSpan - 4),
          Math.max(2, measured.radius * 0.6),
        );
        ctx.clip();

        const orderedTiles = pageTiles.slice().sort((a, b) => {
          if (a.zSort !== b.zSort) return a.zSort - b.zSort;
          return a.domOrder - b.domOrder;
        });
        for (const tile of orderedTiles) {
          drawTile(ctx, tile, originY, measured.palette, images);
        }
        for (const sticker of pageStickers) {
          drawSticker(ctx, sticker, originY, images);
        }
        ctx.restore();

        // 4. 仅底部水印栏（无水印版完全不加 footer，也不加页码文字，纯木板画面干净）
        if (includeWatermark && qr) {
          drawFooter(ctx, layout, {
            iconImg,
            qr,
            handFamily: families.handFamily,
            bodyFamily: families.bodyFamily,
            day: opts.day,
            photoCount: opts.photoCountHint,
            pageIndex: safeIdx,
            pageCount,
          });
        }

        // 5. 沿圆润外轮廓内侧勾淡墨细线：上半圈融进橡木板外墨线，底部给水印栏收出完整手绘边（无水印时融进木板墨线）
        ctx.strokeStyle = includeWatermark ? 'rgba(43, 41, 39, 0.5)' : 'rgba(43, 41, 39, 0.32)';
        ctx.lineWidth = 2.4;
        roundedRectPathRadii(
          ctx,
          1.2,
          1.2,
          layout.width - 2.4,
          layout.height - 2.4,
          Math.max(2, boardOuterR - 1.2),
          Math.max(2, boardOuterR - 1.2),
          Math.max(2, rBottom - 1.2),
          Math.max(2, rBottom - 1.2),
        );
        ctx.stroke();
        ctx.restore(); // 结束最外轮廓圆角 clip，圆角外像素保持全透明

        return canvas.toDataURL(EXPORT_PNG_MIME);
      } finally {
        images.clear();
        // 立即释放 canvas 后备位图内存，不等 GC
        canvas.width = 1;
        canvas.height = 1;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      patternCanvas.width = 1;
      patternCanvas.height = 1;
    },
  };
  return session;
}

/**
 * 兼容一次性全页渲染接口：内部走按页会话逐页渲染（每页画完即释放位图），供外部/旧调用使用。
 * 输出为真圆角透明通道 PNG data URL（物理宽 2000px）。
 */
export async function renderDayBoardExport(opts: DayExportOptions): Promise<DayExportResult> {
  const session = await prepareDayBoardExport(opts);
  try {
    const dataUrls: string[] = [];
    for (let i = 0; i < session.pageCount; i += 1) {
      dataUrls.push(await session.renderPage(i));
    }
    return {
      dataUrls,
      fileBaseName: session.fileBaseName,
      width: session.width,
      height: session.heightForPage(0),
    };
  } finally {
    session.dispose();
  }
}