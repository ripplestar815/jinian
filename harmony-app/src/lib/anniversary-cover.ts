import cover01 from '../assets/covers/cover-01.jpg';
import cover02 from '../assets/covers/cover-02.jpg';
import cover03 from '../assets/covers/cover-03.jpg';
import cover04 from '../assets/covers/cover-04.jpg';
import cover05 from '../assets/covers/cover-05.jpg';
import cover06 from '../assets/covers/cover-06.jpg';
import cover07 from '../assets/covers/cover-07.jpg';
import cover08 from '../assets/covers/cover-08.jpg';
import cover09 from '../assets/covers/cover-09.jpg';
import cover10 from '../assets/covers/cover-10.jpg';
import cover11 from '../assets/covers/cover-11.jpg';
import cover12 from '../assets/covers/cover-12.jpg';
import { PRESET_COVER_META, autoCoverId } from './cover-presets.ts';
import type { PresetCoverMeta } from './cover-presets.ts';
import type { Anniversary } from '../types.ts';

const SRC_BY_ID: Record<string, string> = {
  'cover-01': cover01,
  'cover-02': cover02,
  'cover-03': cover03,
  'cover-04': cover04,
  'cover-05': cover05,
  'cover-06': cover06,
  'cover-07': cover07,
  'cover-08': cover08,
  'cover-09': cover09,
  'cover-10': cover10,
  'cover-11': cover11,
  'cover-12': cover12,
};

/** 打包进应用的预置封面：提前生成好，不联网、不占用户相册 */
export interface PresetCover extends PresetCoverMeta {
  src: string;
}

export const PRESET_COVERS: readonly PresetCover[] = PRESET_COVER_META.map((cover) => ({
  ...cover,
  src: SRC_BY_ID[cover.id] ?? cover01,
}));

const PRESET_BY_ID = new Map(PRESET_COVERS.map((cover) => [cover.id, cover]));

export { autoCoverId };

/** 按封面设置和标题种子取图：自己的照片优先，其次指定的预置图，没指定时自动分配一张 */
export function coverSrcFor(cover: Anniversary['cover'], seed: string): string {
  if (cover?.kind === 'photo') return cover.value;
  const id = cover?.kind === 'preset' ? cover.value : autoCoverId(seed);
  return PRESET_BY_ID.get(id)?.src ?? PRESET_COVERS[0].src;
}

/** 列表、详情和桌面卡片统一用它取封面图 */
export function coverSrcOf(item: Anniversary): string {
  return coverSrcFor(item.cover, item.title.trim() || item.id);
}
