/**
 * 最近 5 周方格的音高映射。
 *
 * 列为周一→周日，行为第 1→5 周（从上到下）：
 * 向右一格、向下一格都沿 C 大调升高一级，同一斜线的格子同音。
 * 范围从 C4 到 F5，刚好够弹常见的小曲子。
 */

const SCALE_SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;
/** 左上角 C4；A4 = 69 = 440Hz */
const BASE_MIDI = 60;

export function heatmapNoteDegree(row: number, col: number): number {
  return Math.max(0, Math.floor(row)) + Math.max(0, Math.floor(col));
}

export function midiOfScaleDegree(degree: number, baseMidi: number = BASE_MIDI): number {
  const d = Math.max(0, Math.floor(degree));
  const octave = Math.floor(d / SCALE_SEMITONES.length);
  const step = d % SCALE_SEMITONES.length;
  return baseMidi + octave * 12 + SCALE_SEMITONES[step];
}

export function frequencyOfMidi(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function heatmapFrequency(row: number, col: number): number {
  return frequencyOfMidi(midiOfScaleDegree(heatmapNoteDegree(row, col)));
}
