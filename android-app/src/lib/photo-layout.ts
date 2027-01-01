/** 随感照片墙的手动摆位（纯数据，不碰 IndexedDB / 浏览器） */
export interface PhotoLayoutEntry {
  /** 瓦片 id，照片为 `随感id#p下标`，纯文字为 `随感id#text` */
  id: string;
  /** 相对照片墙宽度的归一化偏移；纵向同样除以墙宽，缩放时保持相对关系 */
  x: number;
  y: number;
  /**
   * 首次手动拖动时的顺序号：数字越小越早拖动，渲染层级越高。
   * 因此先拖动的照片会压住后拖动的照片。
   */
  order: number;
}

export const PHOTO_LAYOUT_KEY = 'momentWall.photoLayouts';
export const PHOTO_LAYOUT_UPDATED_EVENT = 'quick-do:photo-layout-updated';
/** 照片在墙上被拖动或复位（尚未落库也可触发）：贴纸层据此跟随照片，不触发读库覆盖 */
export const MOMENT_WALL_MOVED_EVENT = 'quick-do:moment-wall-moved';
export const MAX_PHOTO_LAYOUTS = 300;
const MAX_OFFSET = 100;
const MAX_ORDER = 1_000_000;
const MAX_Z = 90_000;

export function sanitizePhotoLayouts(value: unknown): PhotoLayoutEntry[] {
  if (!Array.isArray(value)) return [];
  const out: PhotoLayoutEntry[] = [];
  const seen = new Set<string>();
  const clampNumber = (input: unknown, min: number, max: number, fallback: number): number =>
    typeof input === 'number' && Number.isFinite(input) ? Math.min(max, Math.max(min, input)) : fallback;
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Partial<PhotoLayoutEntry>;
    if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 200) continue;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({
      id: row.id,
      x: clampNumber(row.x, -MAX_OFFSET, MAX_OFFSET, 0),
      y: clampNumber(row.y, -MAX_OFFSET, MAX_OFFSET, 0),
      order: Math.round(clampNumber(row.order, 1, MAX_ORDER, 1)),
    });
    if (out.length >= MAX_PHOTO_LAYOUTS) break;
  }
  return out;
}

export function photoLayoutMap(entries: readonly PhotoLayoutEntry[]): Map<string, PhotoLayoutEntry> {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

/** 首次拖动分配顺序号；后续再拖同一张沿用原顺序号，保持先拖的在上面 */
export function nextPhotoOrder(entries: readonly PhotoLayoutEntry[]): number {
  let max = 0;
  for (const entry of entries) {
    if (entry.order > max) max = entry.order;
  }
  return Math.min(MAX_ORDER, max + 1);
}

/** 手动摆过的照片层级始终高于默认排布（默认瓦片没有 z-index）；先拖动的更高 */
export function photoZIndex(entry: PhotoLayoutEntry): number {
  return Math.max(1, MAX_Z - Math.min(MAX_ORDER, Math.max(1, entry.order)) + 1);
}

export function photoOffsetPixels(
  entry: PhotoLayoutEntry | undefined,
  wallWidth: number,
): { x: number; y: number } {
  if (!entry || wallWidth <= 0) return { x: 0, y: 0 };
  return { x: entry.x * wallWidth, y: entry.y * wallWidth };
}
