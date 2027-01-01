import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applySwipeResistance,
  resolveSwipeAxis,
  resolveSwipeRelease,
  viewerSwipeThreshold,
} from '../src/lib/photo-viewer-math.ts';

// 1. 横向跟手 1:1（不会再把 x 加到 y 上，中间段位移严格等于手指 dx）
assert.equal(applySwipeResistance(-90, 1, 3, 360), -90);
assert.equal(applySwipeResistance(120, 1, 3, 360), 120);

// 2. 首尾橡皮筋：第一张继续右拖、最后一张继续左拖给阻尼；往里拖依然 1:1
const edgeRight = applySwipeResistance(100, 0, 3, 360);
assert.ok(edgeRight > 0 && edgeRight < 100, `首张右拉应有阻尼但保留反馈，实得 ${edgeRight}`);
assert.equal(applySwipeResistance(-80, 0, 3, 360), -80, '首张往左滑（下一张方向）不受阻尼');
const edgeLeft = applySwipeResistance(-100, 2, 3, 360);
assert.ok(edgeLeft < 0 && edgeLeft > -100, `末张左拉应有阻尼，实得 ${edgeLeft}`);
assert.equal(applySwipeResistance(80, 2, 3, 360), 80, '末张往右滑（上一张方向）不受阻尼');
assert.equal(applySwipeResistance(150, 0, 1, 360), 0, '单张照片不横向滑动');

// 3. 方向锁：横滑锁 x、竖滑锁 y、微抖不锁
assert.equal(resolveSwipeAxis(3, 4), null);
assert.equal(resolveSwipeAxis(30, 5), 'x');
assert.equal(resolveSwipeAxis(20, 40), 'y');
assert.equal(resolveSwipeAxis(6, -30), 'y');

// 4. 松手判定：距离阈值与快甩速度都能切；斜向竖滑不切；到头回弹不循环
const threshold = viewerSwipeThreshold(360);
assert.ok(threshold >= 44 && threshold <= 110);
assert.equal(resolveSwipeRelease({ dx: -threshold - 2, dy: 8, vx: 0, width: 360, index: 1, count: 3 }), 1);
assert.equal(resolveSwipeRelease({ dx: threshold + 2, dy: 8, vx: 0, width: 360, index: 1, count: 3 }), -1);
assert.equal(resolveSwipeRelease({ dx: -24, dy: 4, vx: -0.9, width: 360, index: 1, count: 3 }), 1, '短距离快甩也能切下一张');
assert.equal(resolveSwipeRelease({ dx: -20, dy: 2, vx: -0.1, width: 360, index: 1, count: 3 }), 0, '慢慢蹭一点松手回弹');
assert.equal(resolveSwipeRelease({ dx: -80, dy: 120, vx: -0.8, width: 360, index: 1, count: 3 }), 0, '明显竖向滑动不切图');
assert.equal(resolveSwipeRelease({ dx: -140, dy: 10, vx: -1, width: 360, index: 0, count: 3 }) >= 0, true);
assert.equal(resolveSwipeRelease({ dx: 140, dy: 10, vx: 1, width: 360, index: 0, count: 3 }), 0, '第一张继续右甩回弹不循环');
assert.equal(resolveSwipeRelease({ dx: -140, dy: 10, vx: -1, width: 360, index: 2, count: 3 }), 0, '最后一张继续左甩回弹不循环');

// 5. CSS 防回归：外层 .moment-zoom 有 place-items:center，.photo-viewer 必须重置为 stretch 且舞台宽度 100%，
// 否则纵向 flex 交叉轴居中会把只含绝对定位子元素的舞台收缩成 0 宽，整张图被 overflow:hidden 裁掉看不见。
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
function lastRuleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\r?\\n)${escaped}\\s*\\{`, 'g');
  let lastIdx = -1;
  for (const m of css.matchAll(re)) lastIdx = m.index ?? -1;
  assert.ok(lastIdx >= 0, `找不到样式规则 ${selector}`);
  const open = css.indexOf('{', lastIdx);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}
assert.ok(/align-items:\s*stretch/.test(lastRuleBody('.photo-viewer')), '.photo-viewer 必须 align-items: stretch');
const stageBody = lastRuleBody('.photo-viewer-stage');
assert.ok(/width:\s*100%/.test(stageBody), '.photo-viewer-stage 必须显式 width:100%');
assert.ok(!/inset\s*:/.test(lastRuleBody('.photo-viewer-slide')), '.photo-viewer-slide 不用 height:auto 的 inset 简写');
assert.ok(/height:\s*100%/.test(lastRuleBody('.photo-viewer-slide')), '.photo-viewer-slide 必须显式 height:100%');

// 6. 大图跨批次与手势契约：方向锁后松手 dy 传 0、slide 无 React 内联 transform、ResizeObserver 驱动舞台宽高、连点合并
assert.equal(
  resolveSwipeRelease({ dx: -120, dy: 0, vx: 0, width: 360, index: 1, count: 3 }),
  1,
  '横滑方向锁成立后松手 dy 为 0，横向位移正常切下一张',
);
assert.equal(
  resolveSwipeRelease({ dx: -120, dy: 150, vx: 0, width: 360, index: 1, count: 3 }),
  0,
  '对照：若松手仍带上竖向 dy=150，|dx|<|dy|*1.05 会把横滑误判否决（P1-3 根因）',
);
const viewerSrc = readFileSync(new URL('../src/components/PhotoViewer.tsx', import.meta.url), 'utf8');
assert.ok(viewerSrc.includes('dy: isHorizontalGesture ? 0 : dy'), 'handlePointerUp 松手调用传清零后的 dy');
assert.ok(viewerSrc.includes('queuedDeltaRef.current'), '动画进行中连点合并 queuedDeltaRef');
assert.ok(viewerSrc.includes('new ResizeObserver(') && viewerSrc.includes('setStageBox'), '舞台宽高由 ResizeObserver 实时驱动');
const slideAnchorIdx = viewerSrc.indexOf('data-slide-index={itemIdx}');
assert.ok(slideAnchorIdx > 0, '找到 photo-viewer-slide JSX（data-slide-index）');
const divEnd = viewerSrc.indexOf('>', slideAnchorIdx);
const slideOpenTag = viewerSrc.slice(slideAnchorIdx, divEnd);
assert.ok(!slideOpenTag.includes('style='), 'slide div 开标签不带 React 内联 style');
assert.ok(!viewerSrc.includes('(itemIdx - safeIndex) * stageW'), 'slide 不再由 React 内联 transform 按下标偏移覆盖拖动位移（P1-4）');

// 7. 复查 #1（队列与边界回弹 + 新 slide 挂载后再接续）与 #2（settling 死代码与 zoom timer 清理）契约
const drainFnIdx = viewerSrc.indexOf('const drainQueuedDelta = useCallback');
const layoutEffectIdx = viewerSrc.indexOf('// index 或预渲染窗口变化后在浏览器绘制前把滑轨与缩放同步归位');
const layoutEffectEnd = viewerSrc.indexOf('}, [safeIndex, slotWindowKey', layoutEffectIdx);
assert.ok(drainFnIdx > 0 && layoutEffectIdx > drainFnIdx, 'drainQueuedDelta 定义在 useLayoutEffect 之前');
const layoutEffectBlock = viewerSrc.slice(layoutEffectIdx, layoutEffectEnd);
assert.ok(layoutEffectBlock.includes('applyTrackPosition(0, false)') && layoutEffectBlock.indexOf('applyTrackPosition(0, false)') < layoutEffectBlock.indexOf('drainQueuedDelta()'), '队列 drain 发生在 DOM 定位归位之后');
assert.ok(layoutEffectBlock.includes('applyTransformToDom(false)'), '切图提交后 useLayoutEffect 清理缩放与 transition class');

const goToIdx = viewerSrc.indexOf('const goTo = useCallback');
const goToEnd = viewerSrc.indexOf('goToRef.current = goTo;', goToIdx);
const goToBlock = viewerSrc.slice(goToIdx, goToEnd);
const boundaryBranch = goToBlock.slice(goToBlock.indexOf('if (target === prevIdx) {'), goToBlock.indexOf('setMsg(null);'));
assert.ok(boundaryBranch.includes('drainQueuedDelta()'), '边界回弹 timer 收尾也 drain 队列，最后一张点右再点左不丢点击');
assert.ok(!goToBlock.includes('requestAnimationFrame') && !goToBlock.includes('chainRafRef'), '切图 timer 不再 setIndex 后立刻 rAF 接续旧窗口，改由 useLayoutEffect 在新 slide 挂载后 drain');
assert.ok(goToBlock.includes('saveTargetIndexRef.current = target;'), '切向目标启动动画时同步保存目标索引');

assert.ok(!viewerSrc.includes('setSettling') && !viewerSrc.includes('isCurrent && settling'), 'settling 死 state 已删除，不再让 React 重渲染抹掉 is-zoom-animating');
assert.ok(viewerSrc.includes('zoomAnimTimerRef') && viewerSrc.includes('window.clearTimeout(zoomAnimTimerRef.current)'), '缩放缓动 timeout 存入 ref 并在清理函数中 clearTimeout');
assert.ok(viewerSrc.includes('function runZoomAnimation()') && !viewerSrc.includes('window.setTimeout(() => applyTransformToDom(false), ZOOM_ANIM_MS)'), '两处缩放动画统一走带清理的 runZoomAnimation');
assert.ok(viewerSrc.includes('const targetItem = items[stepPhotoIndex(saveTargetIndexRef.current') && viewerSrc.includes('saveOnePhoto(targetItem.src, targetItem.name)'), '保存目标跟随正在切入的动画目标图，动画途中点保存不存上一张');
const pDownIdx = viewerSrc.indexOf('function handlePointerDown');
const pMoveIdx = viewerSrc.indexOf('function handlePointerMove');
const pDownBlock = viewerSrc.slice(pDownIdx, pMoveIdx);
assert.ok(pDownIdx > 0 && pDownBlock.includes('saveTargetIndexRef.current = indexRef.current;'), '手指按下打断动画时把保存目标收回当前 committed index，松手回原图不会误存下一张');

console.log('photo-viewer-carousel.test.ts: OK');
