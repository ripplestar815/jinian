import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { formatFull, formatMD } from '../lib/date';
import { heatmapFrequency } from '../lib/instrument';
import { heatmapCellOn, heatmapCellsInOrder, levelOf } from '../lib/stats';
import type { HeatmapGrid } from '../lib/stats';
import { isAudioRunning, playGlissNote, playHeatmapNote, unlockAudio } from '../lib/tone';

interface Props {
  grid: HeatmapGrid;
  total: number;
  streak: number;
}

interface DragState {
  pointerId: number;
  lastIndex: number;
  startX: number;
  startY: number;
  moved: boolean;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SOUND_KEY = 'quick-do:heatmap-sound';

function readSoundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** 最近 5 周的完成方格阵：7 列（周一到周日）× 5 行；点格子看数量，按住划过能连续弹音阶 */
export function CompletionHeatmap({ grid, total, streak }: Props) {
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(readSoundOn);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const playedDownRef = useRef(false);
  const resetTimerRef = useRef<number | null>(null);
  const cells = heatmapCellsInOrder(grid);
  const picked = pickedDate ? heatmapCellOn(grid, pickedDate) : null;

  function clearResetTimer() {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }

  /** 一次按压/拖动结束后稍等一拍再清标记，让随后的 click 先被吞掉；期间来了新按压就取消 */
  function scheduleReset() {
    clearResetTimer();
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      suppressClickRef.current = false;
      playedDownRef.current = false;
    }, 60);
  }

  // 点击也是 ArkWeb 认可的解锁手势；页面里的任意点击都提前解锁音频
  useEffect(() => {
    if (!soundOn) return;
    unlockAudio();
    const unlock = () => unlockAudio();
    window.addEventListener('click', unlock, { capture: true, passive: true });
    const stopDrag = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setActiveIndex(null);
      scheduleReset();
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    return () => {
      window.removeEventListener('click', unlock, true);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      clearResetTimer();
    };
  }, [soundOn]);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    if (next) {
      unlockAudio();
    } else {
      dragRef.current = null;
      setActiveIndex(null);
      // 关声音时若刚划完，别让残留的“吞 click”标记把下一次点日期吃掉
      clearResetTimer();
      suppressClickRef.current = false;
      playedDownRef.current = false;
    }
    try {
      localStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
    } catch {
      /* 存不了就只在本次打开期间生效 */
    }
  }

  function playCell(index: number, gliss: boolean) {
    const row = Math.floor(index / WEEKDAYS.length);
    const col = index % WEEKDAYS.length;
    const frequency = heatmapFrequency(row, col);
    const pan = (col - 3) * 0.045;
    if (gliss) {
      playGlissNote(frequency, pan);
    } else {
      playHeatmapNote(frequency, pan);
    }
  }

  function cellIndexAtPoint(x: number, y: number): number | null {
    const el = document.elementFromPoint(x, y);
    const cell = el?.closest<HTMLElement>('.heatmap-grid .heatmap-cell');
    const raw = cell?.dataset.cellIndex;
    if (raw === undefined) return null;
    const index = Number(raw);
    return Number.isInteger(index) ? index : null;
  }

  function handleCellPointerDown(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    if (!soundOn || dragRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    clearResetTimer();
    suppressClickRef.current = false;
    playedDownRef.current = false;
    unlockAudio();
    if (isAudioRunning()) {
      playCell(index, false);
      playedDownRef.current = true;
    }
    setActiveIndex(index);
    dragRef.current = {
      pointerId: event.pointerId,
      lastIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  }

  function handleGridPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (dx * dx + dy * dy < 16) return;
      drag.moved = true;
      suppressClickRef.current = true;
    }
    const next = cellIndexAtPoint(event.clientX, event.clientY);
    if (next === null || next === drag.lastIndex) return;
    drag.lastIndex = next;
    setActiveIndex(next);
    playCell(next, true);
  }

  function handleCellClick(index: number, date: string) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      playedDownRef.current = false;
      return;
    }
    if (soundOn && !playedDownRef.current) playCell(index, false);
    playedDownRef.current = false;
    setPickedDate((current) => (current === date ? null : date));
  }

  return (
    <div className="heatmap">
      <div className="heatmap-head">
        <span className="heatmap-title">最近 5 周</span>
        <span className="heatmap-head-right">
          <button
            type="button"
            className={`heatmap-sound${soundOn ? ' is-on' : ''}`}
            aria-pressed={soundOn}
            aria-label={soundOn ? '关闭格子音效' : '开启格子音效'}
            title="点格子可以弹出音阶，按住划过能连续弹一串音：向右或向下一格，音高升高一级"
            onClick={toggleSound}
          >
            <span aria-hidden="true">♪</span> {soundOn ? '开' : '关'}
          </button>
          <span className="heatmap-total">完成 {total} 条</span>
        </span>
      </div>

      <div className="heatmap-weekdays" aria-hidden="true">
        {WEEKDAYS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div
        className={`heatmap-grid${soundOn ? ' is-instrument' : ''}`}
        onPointerMove={handleGridPointerMove}
      >
        {cells.map((cell, index) => {
          const level = levelOf(cell.count);
          const selected = picked?.date === cell.date;
          return (
            <button
              key={cell.date}
              type="button"
              data-cell-index={index}
              className={`heatmap-cell lv-${level}${cell.future ? ' is-future' : ''}${
                selected ? ' is-picked' : ''
              }${activeIndex === index ? ' is-ringing' : ''}`}
              aria-label={`${formatFull(cell.date)}，完成 ${cell.count} 条`}
              title={`${formatFull(cell.date)} · 完成 ${cell.count} 条`}
              onPointerDown={(event) => handleCellPointerDown(event, index)}
              onClick={() => handleCellClick(index, cell.date)}
            />
          );
        })}
      </div>

      <div className="heatmap-foot">
        <span>
          {picked
            ? `${formatMD(picked.date)} · 完成 ${picked.count} 条`
            : `${formatMD(grid.start)} – ${formatMD(grid.end)}`}
        </span>
        <span>连续 {streak} 天</span>
      </div>

      <div className="heatmap-legend" aria-hidden="true">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <i key={level} className={`heatmap-cell lv-${level}`} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
