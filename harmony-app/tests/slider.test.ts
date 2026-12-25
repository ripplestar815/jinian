// 背景虚化/遮罩滑块的数值换算（拖动按钮、键盘调节）
import {
  clampSliderValue,
  sliderProgress,
  sliderStepPrecision,
  sliderValueFromDrag,
  sliderValueFromKey,
  snapSliderValue,
} from '../src/lib/slider.ts';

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

check('夹紧范围下限', clampSliderValue(-5, 0, 24), 0);
check('夹紧范围上限', clampSliderValue(99, 0, 24), 24);
check('非法值回落到下限', clampSliderValue(Number.NaN, 0, 24), 0);
check('范围反着传也能夹紧', clampSliderValue(30, 24, 0), 24);

check('整数步长对齐', snapSliderValue(11.4, 0, 24, 1), 11);
check('整数步长四舍五入', snapSliderValue(11.6, 0, 24, 1), 12);
check('遮罩步长 2 对齐到偶数', snapSliderValue(57, 0, 80, 2), 58);
check('超出上限被夹回', snapSliderValue(999, 0, 24, 1), 24);
check('浮点步长不拖尾巴', snapSliderValue(1.23456, 1, 4, 0.05), 1.25);
check('下限小数位比步长多也不拖尾巴', snapSliderValue(0.15, 0.05, 1, 0.1), 0.15);
check('科学计数法步长精度', sliderStepPrecision(1e-7), 7);
check('步长非法时按 1 处理', snapSliderValue(3.4, 0, 10, 0), 3);

// 轨道宽 300px：从 12 开始向右拖 150px（正好一半跨度），0..24 → 24
check('拖到一半跨度', sliderValueFromDrag(12, 150, 300, 0, 24, 1), 24);
check('向回拖一半跨度', sliderValueFromDrag(12, -150, 300, 0, 24, 1), 0);
check('小位移按步长取整', sliderValueFromDrag(12, 12.5, 300, 0, 24, 1), 13);
check('拖出轨道右端夹到上限', sliderValueFromDrag(12, 9999, 300, 0, 24, 1), 24);
check('拖出轨道左端夹到下限', sliderValueFromDrag(12, -9999, 300, 0, 24, 1), 0);
check('步长 2 时拖出偶数', sliderValueFromDrag(58, 13, 300, 0, 80, 2), 62);
check('轨道宽度为 0 时不改变数值', sliderValueFromDrag(12, 100, 0, 0, 24, 1), 12);

check('方向键右加一步', sliderValueFromKey(12, 'ArrowRight', 0, 24, 1), 13);
check('方向键左减一步', sliderValueFromKey(12, 'ArrowLeft', 0, 24, 1), 11);
check('方向键上也被处理', sliderValueFromKey(12, 'ArrowUp', 0, 24, 1), 13);
check('方向键下也被处理', sliderValueFromKey(12, 'ArrowDown', 0, 24, 1), 11);
check('右边界不越界', sliderValueFromKey(24, 'ArrowRight', 0, 24, 1), 24);
check('左边界不越界', sliderValueFromKey(0, 'ArrowLeft', 0, 24, 1), 0);
check('PageUp 走 10 步', sliderValueFromKey(0, 'PageUp', 0, 80, 2), 20);
check('PageDown 走 10 步', sliderValueFromKey(80, 'PageDown', 0, 80, 2), 60);
check('Home 回到下限', sliderValueFromKey(58, 'Home', 0, 80, 2), 0);
check('End 到上限', sliderValueFromKey(12, 'End', 0, 80, 2), 80);
check('End 按步长对齐且不越界', sliderValueFromKey(0, 'End', 0, 10, 3), 9);
check('不认识的键交给浏览器', sliderValueFromKey(12, 'Tab', 0, 24, 1), null);

check('进度从 0 开始', sliderProgress(0, 0, 24), 0);
check('进度到 1 结束', sliderProgress(24, 0, 24), 1);
check('进度按比例', sliderProgress(6, 0, 24), 0.25);
check('进度夹紧越界值', sliderProgress(99, 0, 24), 1);
check('最大等于最小时进度为 0', sliderProgress(5, 5, 5), 0);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
