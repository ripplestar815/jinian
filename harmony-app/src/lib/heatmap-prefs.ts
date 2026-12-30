const SOUND_KEY = 'quick-do:heatmap-sound';

/** 最近 5 周方格的音效开关，默认开启 */
export function readHeatmapSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeHeatmapSound(on: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}
