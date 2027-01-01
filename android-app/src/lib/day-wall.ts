/**
 * 随感按天拆分成独立软木板：纯数据分组与日期文案，不碰 DOM。
 * 同一天内的随感顺序与整墙传入顺序完全一致；每天独立跑 planMomentWall，
 * 因此「别的某天新增/删除随感」绝不会重排这一天的分组与 block id；
 * 按天木板上「图片归图片、文字归文字」：所有照片瓦片不再挂 caption 文字，文字统一独立成文字纸片；
 * 仅「当天只有 1 张照片」时把该照片卡收成约 50% 宽普通拍立得（单图日 A），不影响 planMomentWall 本身。
 */
import { notePaperBlock, planMomentWall } from './moment-wall.ts';
import type { MomentWallBlock, MomentWallMoment, MomentWallOptions } from './moment-wall.ts';

/** 按天拆板默认把「当天仅 1 张照片」收成约 50% 宽普通卡（不放大成整墙首块 64% 主图）；设 false 可关闭 */
export interface PlanDayWallOptions extends MomentWallOptions {
  compactDaySingle?: boolean;
}

export interface DayGroup<T> {
  /** YYYY-MM-DD 本地自然日 */
  day: string;
  moments: T[];
}

export interface DayWallPlan<T extends MomentWallMoment> extends DayGroup<T> {
  blocks: MomentWallBlock<T>[];
}

export function localDayKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 按本地自然日分组，保持日期第一次出现的顺序与组内顺序（不改动原数组） */
export function groupMomentsByDay<T extends { createdAt: number }>(
  moments: readonly T[],
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  const byDay = new Map<string, T[]>();
  for (const moment of moments) {
    const day = localDayKey(moment.createdAt);
    const existing = byDay.get(day);
    if (existing) {
      existing.push(moment);
    } else {
      const list: T[] = [moment];
      byDay.set(day, list);
      groups.push({ day, moments: list });
    }
  }
  return groups;
}

/**
 * 每天调用一次 planMomentWall，再做按天木板的「图文分开」：
 * - 照片瓦片一律 showCaption=false（纯图片拍立得 + 图钉，不挂文字说明）；
 * - 凡 note 非空的随感都有且仅有一张独立文字纸片（id `${momentId}#text`、块 id `note:${momentId}`）；
 * - 混合随感的文字纸片紧跟在包含它照片的「那一组照片块」后面（单图拼行内多条的纸片按组内顺序依次排在该组后）；
 * - 纯文字随感的文字纸片保留在原时间位置；照片块 id 与照片瓦片 id 不变，贴纸与手动摆位锚点不丢；
 * - 仅当天只有 1 张照片时默认把该照片收成约 50% 普通卡。
 */
export function planDayWalls<
  T extends MomentWallMoment & { createdAt: number },
>(moments: readonly T[], options: PlanDayWallOptions = {}): DayWallPlan<T>[] {
  const compactDaySingle = options.compactDaySingle !== false;
  const wide = options.wide === true;
  const planOptions: MomentWallOptions = { wide };
  return groupMomentsByDay(moments).map((group) => {
    const rawBlocks = planMomentWall(group.moments, planOptions);
    const photoTileCount = rawBlocks.reduce(
      (sum, b) => sum + b.tiles.filter((t) => t.kind === 'photo').length,
      0,
    );
    const compactSingle = compactDaySingle && photoTileCount === 1;
    const momentMap = new Map(group.moments.map((m) => [m.id, m]));
    const hasText = new Set(
      group.moments.filter((m) => (m.note ?? '').trim().length > 0).map((m) => m.id),
    );
    const emittedNoteIds = new Set<string>();
    const assembled: MomentWallBlock<T>[] = [];

    const mapTile = (tile: MomentWallBlock<T>['tiles'][number]) => {
      if (tile.kind !== 'photo') return { ...tile, showCaption: false };
      if (compactSingle) {
        return {
          ...tile,
          size: 'small' as const,
          width: wide ? 40 : 50,
          aspect: 'auto' as const,
          showCaption: false,
        };
      }
      return { ...tile, showCaption: false };
    };

    for (const block of rawBlocks) {
      if (block.kind === 'note') {
        emittedNoteIds.add(block.groupId);
        const source = momentMap.get(block.groupId) ?? block.tiles.find((t) => t.momentId === block.groupId)?.moment;
        if (hasText.has(block.groupId) && source) {
          const compactMargin = block.marginTop === 0 ? 0 : Math.min(block.marginTop, wide ? 12 : 10);
          assembled.push(notePaperBlock(source, wide, compactMargin, true));
        }
        continue;
      }
      assembled.push({
        ...block,
        tiles: block.tiles.map(mapTile),
        rows: block.rows.length > 0 ? block.rows.map((row) => row.map(mapTile)) : block.rows,
      });

      // 1A：紧跟在这组照片块后面，按组内照片顺序插入各随感独立的文字纸片
      const seenInBlock = new Set<string>();
      for (const tile of block.tiles) {
        if (tile.kind !== 'photo') continue;
        const mid = tile.momentId;
        if (seenInBlock.has(mid) || emittedNoteIds.has(mid) || !hasText.has(mid)) continue;
        seenInBlock.add(mid);
        emittedNoteIds.add(mid);
        const source = momentMap.get(mid) ?? tile.moment;
        assembled.push(notePaperBlock(source, wide, wide ? 12 : 10, true));
      }
    }

    // 防御兜底：任何有文字却未生成纸片的随感在当天末尾补齐，绝不让文字凭空消失
    for (const m of group.moments) {
      if (hasText.has(m.id) && !emittedNoteIds.has(m.id)) {
        assembled.push(notePaperBlock(m, wide, wide ? 12 : 10, true));
      }
    }

    const blocks = assembled.map((b, index) => {
      if (index === 0) return b.marginTop === 0 ? b : { ...b, marginTop: 0 };
      if (b.marginTop > 0) return b;
      return { ...b, marginTop: wide ? 18 : 15 };
    });
    return {
      day: group.day,
      moments: group.moments,
      blocks,
    };
  });
}

export interface DayViewerPhotoItem {
  src: string;
  momentId: string;
  photoIndex: number;
  createdAt: number;
  tileId: string;
}

/**
 * 同一块天木板上的所有照片（跨分批导入的不同随感合并）按木板块与瓦片顺序收集大图预览列表。
 * 跳过纯文字纸片、不串其它天；按被点瓦片 id 定位 initialIndex（找不到时兜底 0）。
 */
export function collectDayViewerPhotos<T extends MomentWallMoment>(
  blocks: readonly MomentWallBlock<T>[] | undefined,
  tappedTileId: string,
): { photos: DayViewerPhotoItem[]; index: number } {
  const photos: DayViewerPhotoItem[] = [];
  if (blocks) {
    for (const block of blocks) {
      for (const tile of block.tiles) {
        if (tile.kind !== 'photo' || !tile.photo) continue;
        photos.push({
          src: tile.photo,
          momentId: tile.momentId,
          photoIndex: tile.photoIndex,
          createdAt: tile.moment.createdAt ?? 0,
          tileId: tile.id,
        });
      }
    }
  }
  const found = photos.findIndex((p) => p.tileId === tappedTileId);
  return { photos, index: found >= 0 ? found : 0 };
}

export interface DayDividerLabel {
  dateText: string;
  fullText: string;
}

/** 统一短日期「2026.12.27」（10 个半角字符、固定宽度），不带星期与「今天/昨天/明天」词条，窄屏胶带也不会被挤成省略号 */
export function dayDividerLabel(day: string): DayDividerLabel {
  const dateText = day.replace(/-/g, '.');
  return { dateText, fullText: dateText };
}
