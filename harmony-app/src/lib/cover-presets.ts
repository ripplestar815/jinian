/** 预置封面的编号与系列：不含图片资源，网页和单测都能直接用 */
export interface PresetCoverMeta {
  id: string;
  series: string;
}

export const PRESET_COVER_META: readonly PresetCoverMeta[] = [
  { id: 'cover-01', series: '暮色' },
  { id: 'cover-02', series: '暮色' },
  { id: 'cover-03', series: '暮色' },
  { id: 'cover-04', series: '晴朗' },
  { id: 'cover-05', series: '晴朗' },
  { id: 'cover-06', series: '晴朗' },
  { id: 'cover-07', series: '纸感' },
  { id: 'cover-08', series: '纸感' },
  { id: 'cover-09', series: '纸感' },
  { id: 'cover-10', series: '星河' },
  { id: 'cover-11', series: '星河' },
  { id: 'cover-12', series: '星河' },
];

export const PRESET_COVER_IDS: readonly string[] = PRESET_COVER_META.map((cover) => cover.id);

/** 没指定封面时按标题稳定地取一张：同一条纪念日每次打开都是同一张 */
export function autoCoverId(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return PRESET_COVER_IDS[hash % PRESET_COVER_IDS.length];
}

/** 随机换一张预置封面；传 exclude 时尽量不抽到当前那张 */
export function randomCoverId(exclude?: string): string {
  const pool =
    exclude && PRESET_COVER_IDS.length > 1
      ? PRESET_COVER_IDS.filter((id) => id !== exclude)
      : PRESET_COVER_IDS;
  return pool[Math.floor(Math.random() * pool.length)];
}
