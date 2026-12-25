// 五周方格音高：向右、向下都沿 C 大调升高一级
import {
  frequencyOfMidi,
  heatmapFrequency,
  heatmapNoteDegree,
  midiOfScaleDegree,
} from '../src/lib/instrument.ts';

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

check('左上角音级是 0', heatmapNoteDegree(0, 0), 0);
check('向右升一级', heatmapNoteDegree(0, 1), 1);
check('向下一级升一级', heatmapNoteDegree(1, 0), 1);
check('右下角音级是 10', heatmapNoteDegree(4, 6), 10);

const degrees = Array.from({ length: 11 }, (_, i) => midiOfScaleDegree(i));
check('前 11 个音是 C 大调 C4–F5', degrees, [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77]);
check('A4 是 440Hz', frequencyOfMidi(69), 440);
check('C4 频率', Number(frequencyOfMidi(60).toFixed(2)), 261.63);
check('C5 频率', Number(frequencyOfMidi(72).toFixed(2)), 523.25);
check('右下角是 F5', Number(heatmapFrequency(4, 6).toFixed(2)), 698.46);
check('向右音高升高', heatmapFrequency(0, 1) > heatmapFrequency(0, 0), true);
check('向下音高升高', heatmapFrequency(1, 0) > heatmapFrequency(0, 0), true);
check('同一条斜线同音', heatmapFrequency(0, 5) === heatmapFrequency(1, 4), true);

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
