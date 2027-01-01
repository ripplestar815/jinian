import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { formatFull, formatMD } from '../lib/date';
import { heatmapFrequency, heatmapNoteDegree } from '../lib/instrument';
import {
  MELODY_GAP_MS,
  MELODY_UNLOCKED_KEY,
  addUnlockedMelody,
  degreeLabel,
  lineHint,
  lockedMelodies,
  melodyById,
  melodyFrequencies,
  melodyIndexForDate,
  parseUnlockedMelodies,
  pushMelodyNote,
  readCustomMelodies,
  shouldShowMelodyHint,
} from '../lib/melody';
import type { MelodyHintRequest, MelodyPlayRequest, MelodySong } from '../lib/melody';
import { heatmapCellOn, heatmapCellsInOrder, levelOf } from '../lib/stats';
import type { HeatmapGrid } from '../lib/stats';
import { isAudioRunning, playGlissNote, playHeatmapNote, unlockAudio } from '../lib/tone';
import { catMelodyEnd, catMelodyStart } from '../lib/cat-companion';
import { readHeatmapSound, writeHeatmapSound } from '../lib/heatmap-prefs';

interface Props {
  grid: HeatmapGrid;
  total: number;
  streak: number;
  today: string;
  /** 从设置页乐谱列表点进来时，定位到对应歌曲并逐行演奏 */
  melodyPlay?: MelodyPlayRequest | null;
  onExitMelodyPlay?: () => void;
  /** 小猫菜单进来时，立刻弹出一首待解锁乐谱的暗号提示（跳过 10% 概率） */
  melodyHint?: MelodyHintRequest | null;
  onClearMelodyHint?: () => void;
}

interface DragState {
  pointerId: number;
  lastIndex: number;
  startX: number;
  startY: number;
  moved: boolean;
}

interface HintState {
  visible: boolean;
  songId: string | null;
  dismissed: boolean;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
function readUnlocked(): string[] {
  try {
    return parseUnlockedMelodies(localStorage.getItem(MELODY_UNLOCKED_KEY));
  } catch {
    return [];
  }
}

function createHintState(today: string): HintState {
  const locked = lockedMelodies(readUnlocked());
  if (locked.length === 0 || !shouldShowMelodyHint(Math.random())) {
    return { visible: false, songId: null, dismissed: false };
  }
  const song = locked[melodyIndexForDate(today, locked.length)];
  return { visible: true, songId: song.id, dismissed: false };
}

/** 最近 5 周的完成方格阵：7 列（周一到周日）× 5 行；点格子看数量，按住划过能连续弹音阶 */
export function CompletionHeatmap({
  grid,
  total,
  streak,
  today,
  melodyPlay = null,
  onExitMelodyPlay,
  melodyHint = null,
  onClearMelodyHint,
}: Props) {
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(readHeatmapSound);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [unlocked, setUnlocked] = useState<string[]>(readUnlocked);
  const [customMelodies] = useState<MelodySong[]>(() => readCustomMelodies());
  const [hintState, setHintState] = useState<HintState>(() => createHintState(today));
  const [celebration, setCelebration] = useState<{ id: string; nonce: number } | null>(null);
  const [perfLine, setPerfLine] = useState(0);
  const [perfDone, setPerfDone] = useState(false);
  /** 从「放松一下」主动进入待解谱提示，或用户已经真正弹响小乐谱 */
  const [hintRequested, setHintRequested] = useState(false);
  const [hintStarted, setHintStarted] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const playedDownRef = useRef(false);
  const melodyBufferRef = useRef<number[]>([]);
  const melodyLastAtRef = useRef(0);
  const rewardTimersRef = useRef<number[]>([]);
  const hideHintTimerRef = useRef<number | null>(null);
  const hintRef = useRef<HTMLDivElement | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const clearMelodyHintRef = useRef(onClearMelodyHint);
  clearMelodyHintRef.current = onClearMelodyHint;

  const cells = heatmapCellsInOrder(grid);
  const picked = pickedDate ? heatmapCellOn(grid, pickedDate) : null;
  const performanceSong = melodyById(melodyPlay?.id, customMelodies);
  const performanceActive = performanceSong !== null;
  const hintSong =
    hintState.visible && !hintState.dismissed ? melodyById(hintState.songId) : null;
  const hintVisible = hintSong !== null && !unlocked.includes(hintSong.id);
  const celebratingFirst = celebration !== null && celebration.id === hintSong?.id;
  const lockedCount = lockedMelodies(unlocked).length;
  const hintCardVisible = performanceActive || hintSong !== null;
  const melodySinging =
    performanceActive || (hintSong !== null && (hintRequested || hintStarted));

  useEffect(() => {
    melodyBufferRef.current = [];
    melodyLastAtRef.current = 0;
  }, [performanceSong?.id, perfLine, hintState.songId]);

  useEffect(() => {
    if (!melodyPlay) {
      setPerfLine(0);
      setPerfDone(false);
      return;
    }
    setPerfLine(0);
    setPerfDone(false);
    melodyBufferRef.current = [];
    melodyLastAtRef.current = 0;
    const timer = window.setTimeout(() => {
      hintRef.current?.scrollIntoView({ block: 'center' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [melodyPlay?.nonce]);

  useEffect(() => {
    if (!melodyHint) return;
    if (hideHintTimerRef.current !== null) {
      window.clearTimeout(hideHintTimerRef.current);
      hideHintTimerRef.current = null;
    }
    rewindMelody();
    setCelebration(null);
    setHintRequested(true);
    setHintStarted(false);
    setHintState({ visible: true, songId: melodyHint.songId, dismissed: false });
    const timer = window.setTimeout(() => {
      hintRef.current?.scrollIntoView({ block: 'center' });
      onClearMelodyHint?.();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [melodyHint?.nonce]);

  useEffect(
    () => () => {
      rewardTimersRef.current.forEach((id) => window.clearTimeout(id));
      rewardTimersRef.current = [];
      if (hideHintTimerRef.current !== null) window.clearTimeout(hideHintTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    // 带 melodyHint 首次挂载时，上面的 effect 刚把 hintRequested 设为 true；
    // 这里不能拿本次 render 的旧 hintSong（通常还是 null）把它清掉，等 hint 用完或换曲再收
    if (hintSong !== null || melodyHint) return;
    setHintRequested(false);
    setHintStarted(false);
  }, [hintSong, melodyHint]);

  // 主动进入逐行演奏 / 放松乐谱，或真正弹响小乐谱时小猫拿话筒；随机出现但没弹不切唱歌
  useEffect(() => {
    if (melodySinging) catMelodyStart();
    else catMelodyEnd();
  }, [melodySinging]);

  // 卸载时收起唱歌状态，并清掉尚未被 80ms 定时器消费的待解谱提示，避免下次打开重复弹出
  useEffect(
    () => () => {
      catMelodyEnd();
      clearMelodyHintRef.current?.();
    },
    [],
  );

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
    writeHeatmapSound(next);
  }

  function rewindMelody() {
    melodyBufferRef.current = [];
    melodyLastAtRef.current = 0;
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
      handleMelodyNote(index);
    }
  }

  /** 首次解锁：把整首多行乐谱按顺序弹一遍，比玩家刚敲的暗号更长 */
  function playMelodyExcerpt(song: MelodySong): number {
    const step = 155;
    const start = 180;
    const notes = melodyFrequencies(song);
    notes.forEach((frequency, index) => {
      const timer = window.setTimeout(() => {
        playHeatmapNote(frequency, index % 2 === 0 ? -0.1 : 0.1);
      }, start + index * step);
      rewardTimersRef.current.push(timer);
    });
    return start + notes.length * step + 900;
  }

  function unlockHintSong(song: MelodySong) {
    const nextUnlocked = addUnlockedMelody(unlocked, song.id);
    setUnlocked(nextUnlocked);
    try {
      localStorage.setItem(MELODY_UNLOCKED_KEY, JSON.stringify(nextUnlocked));
    } catch {
      /* 存不了就只在本次打开期间生效 */
    }
    setCelebration({ id: song.id, nonce: Date.now() });
    const duration = playMelodyExcerpt(song);
    if (hideHintTimerRef.current !== null) window.clearTimeout(hideHintTimerRef.current);
    hideHintTimerRef.current = window.setTimeout(() => {
      hideHintTimerRef.current = null;
      setHintState((current) => ({ ...current, dismissed: true }));
      setCelebration(null);
    }, duration);
  }

  function handleMelodyNote(index: number) {
    if (performanceSong && perfDone) return;
    const target = performanceSong
      ? (performanceSong.lines[perfLine] ?? [])
      : hintVisible && hintSong
        ? (hintSong.lines[0] ?? [])
        : null;
    if (!target || target.length === 0) return;
    if (!performanceSong && hintVisible && hintSong) setHintStarted(true);

    const now = Date.now();
    if (now - melodyLastAtRef.current > MELODY_GAP_MS) melodyBufferRef.current = [];
    melodyLastAtRef.current = now;

    const row = Math.floor(index / WEEKDAYS.length);
    const col = index % WEEKDAYS.length;
    const degree = heatmapNoteDegree(row, col);
    const result = pushMelodyNote(melodyBufferRef.current, degree, target);
    melodyBufferRef.current = result.buffer;
    if (!result.matched) return;

    melodyLastAtRef.current = 0;
    if (performanceSong) {
      if (perfLine + 1 < performanceSong.lines.length) {
        setPerfLine((current) => current + 1);
      } else {
        setPerfDone(true);
      }
      return;
    }
    if (!hintSong || !hintVisible) return;
    unlockHintSong(hintSong);
  }

  function cycleHintSong() {
    const locked = lockedMelodies(unlocked);
    if (locked.length <= 1) return;
    const currentIndex = locked.findIndex((song) => song.id === hintState.songId);
    const next = locked[(currentIndex + 1) % locked.length];
    rewindMelody();
    setCelebration(null);
    setHintStarted(false);
    setHintState((current) => ({ ...current, songId: next.id }));
  }

  function restartPerformance() {
    rewindMelody();
    setPerfLine(0);
    setPerfDone(false);
  }

  function exitPerformance() {
    rewindMelody();
    setPerfLine(0);
    setPerfDone(false);
    onExitMelodyPlay?.();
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

  const visibleLine = performanceActive
    ? (performanceSong.lines[Math.min(perfLine, performanceSong.lines.length - 1)] ?? [])
    : hintSong
      ? (hintSong.lines[0] ?? [])
      : [];
  const visibleLineText = lineHint(visibleLine);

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
          const noteLabel = degreeLabel(
            heatmapNoteDegree(Math.floor(index / WEEKDAYS.length), index % WEEKDAYS.length),
          );
          const showNoteDigit = hintCardVisible && soundOn;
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
            >
              {showNoteDigit ? (
                <span className="heatmap-note" aria-hidden="true">
                  {noteLabel}
                </span>
              ) : null}
            </button>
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

      {hintCardVisible ? (
        <div
          ref={hintRef}
          className={`melody-hint${performanceActive ? ' is-performing' : ''}${
            celebratingFirst ? ' is-celebrating' : ''
          }${!soundOn ? ' is-muted' : ''}`}
        >
          <div className="melody-hint-head">
            <span className="melody-hint-title">
              {performanceActive ? `♪ 乐谱 · ${performanceSong.title}` : '♪ 小乐谱'}
            </span>
            {performanceActive ? (
              <span className="melody-hint-actions">
                {perfDone ? (
                  <button type="button" className="melody-next" onClick={restartPerformance}>
                    重奏
                  </button>
                ) : null}
                <button type="button" className="melody-next" onClick={exitPerformance}>
                  退出
                </button>
              </span>
            ) : lockedCount > 1 && !celebratingFirst ? (
              <button
                type="button"
                className="melody-next"
                aria-label="换一首小乐谱"
                onClick={cycleHintSong}
              >
                换一首
              </button>
            ) : null}
          </div>
          <div className="melody-hint-body" aria-live="polite">
            {performanceActive ? (
              <span className="melody-line-meta">
                第 {Math.min(perfLine + 1, performanceSong.lines.length)} /{' '}
                {performanceSong.lines.length} 行
              </span>
            ) : null}
            <span
              key={performanceActive ? `${performanceSong.id}-${perfLine}` : hintSong?.id}
              className="melody-notes"
              aria-label={`简谱 ${visibleLineText}`}
            >
              {visibleLineText}
            </span>
            {performanceActive ? (
              perfDone ? (
                <span className="melody-tip is-done">演奏完成 · {performanceSong.title}</span>
              ) : (
                <span className="melody-tip">
                  {!soundOn ? '打开音效，照着敲' : '按方格数字敲（′ 为高音），敲完自动下一行'}
                </span>
              )
            ) : celebratingFirst ? (
              <span key={celebration?.nonce} className="melody-stamp" role="status">
                彩蛋 · {hintSong?.title}
              </span>
            ) : (
              <span className="melody-tip">
                {!soundOn ? '打开音效，按数字敲对' : '按方格数字敲对（′ 为高音）'}
              </span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
