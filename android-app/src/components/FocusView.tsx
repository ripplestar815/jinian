import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useWhackGame } from '../hooks/useWhackGame';
import { registerBackCloser } from '../lib/back';
import { WEEKDAY_CN, formatFull, formatMD, weekdayIdx } from '../lib/date';
import {
  FOCUS_MINUTES_MAX,
  FOCUS_MINUTES_MIN,
  FOCUS_PRESETS,
  REST_MINUTES_MAX,
  REST_MINUTES_MIN,
  clockText,
  focusHistoryTotals,
  focusLevelOf,
  focusMinutesMap,
  formatTimer,
  matchingPresetId,
  progressRatio,
  readFocusDurations,
  readFocusHistory,
  completeFocusSession,
  stepFocusMinutes,
  stepRestMinutes,
  writeFocusDurations,
} from '../lib/focus';
import type { FocusDurations, FocusHistory, FocusMode } from '../lib/focus';
import {
  CAT_CHEER_MS,
  CAT_PARTY_MS,
  catCheerEnd,
  catFocusLeave,
  catFocusPause,
  catFocusProgress,
  catFocusStart,
  catFocusStop,
  catPartyEnd,
  catPartyStart,
  catRestEnd,
  catRestPause,
  catRestProgress,
  catRestStart,
  catWhackEnd,
  catWhackResult,
  catWhackStart,
  isCatCelebrating,
} from '../lib/cat-companion';
import { setNativeKeepScreenOn, syncFocusTimerEndNotification } from '../lib/platform/native';
import { heatmapCellsInOrder, heatmapGridOf, streakOf } from '../lib/stats';
import { acquireAudioKeepAlive, playFocusChime, releaseAudioKeepAlive, unlockAudio } from '../lib/tone';
import {
  clearFocusSession,
  createPausedSession,
  createRunningSession,
  focusSessionCreditDay,
  focusTimerEndNotification,
  markFocusSessionDone,
  readFocusKeepScreenOn,
  readFocusSession,
  remainingSecondsFor,
  writeFocusKeepScreenOn,
  writeFocusSession,
} from '../lib/focus-session';
import type { FocusTimerSession } from '../lib/focus-session';
import { readWhackSettings, readWhackSound, writeWhackSound } from '../lib/whack';
import { readNotifyPrefs, useNotifyPrefs } from '../lib/notify-prefs';
import type { WhackSettings } from '../lib/whack';
import { PauseIcon } from './Icons';
import { QuoteBlock } from './QuoteBlock';
import { ThemeToggle } from './ThemeToggle';
import { TomatoMark } from './TomatoMark';
import { WhackPanel } from './WhackPanel';

interface Props {
  /** 当前是否正停留在专注标签页（决定是否保持屏幕常亮） */
  active: boolean;
  today: string;
  /** 小猫菜单「开始专注」递增的启动信号：变化时直接开始 / 继续这一轮计时 */
  startSignal?: number;
  /** 小猫长按菜单「放松一下」选中打地鼠时递增的信号：变化时直接进入小游戏 */
  whackStartSignal?: number;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
/** 沉浸暂停键的手绘方框路径：从顶部中点顺时针绕一圈 */
const IMMERSIVE_FRAME_PATH =
  'M 28 7.6 L 47.9 8.1 L 48.4 28 L 47.8 47.9 L 28.1 48.3 L 8.1 47.8 L 7.6 28 L 8.2 8.1 Z';

/** 专注页：手绘台历式计时，开始后进入只剩壁纸与淡计时/暂停键的沉浸模式 */
export function FocusView({ active, today, startSignal = 0, whackStartSignal = 0 }: Props) {
  const [durations, setDurations] = useState<FocusDurations>(() => readFocusDurations());
  const { focusMinutes, restMinutes } = durations;
  const presetId = matchingPresetId(focusMinutes, restMinutes);
  const [mode, setMode] = useState<FocusMode>('focus');
  const [running, setRunning] = useState(false);
  const [remaining, setRemaining] = useState(() => durations.focusMinutes * 60);
  const [now, setNow] = useState(() => new Date());
  const [history, setHistory] = useState<FocusHistory>(() => readFocusHistory());
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [immersive, setImmersive] = useState(false);
  const [whackSoundOn, setWhackSoundOn] = useState(readWhackSound);
  const [whackSettings, setWhackSettings] = useState<WhackSettings>(readWhackSettings);
  const [keepScreenOn, setKeepScreenOn] = useState(() => readFocusKeepScreenOn());
  const notifyEnabled = useNotifyPrefs().enabled;
  const endAtRef = useRef<number | null>(null);
  const sessionRef = useRef<FocusTimerSession | null>(null);
  const restoredSessionRef = useRef(false);
  const skipGridClickRef = useRef(false);
  const catTimerRef = useRef<number | undefined>(undefined);
  const lastStartSignalRef = useRef(startSignal);
  const lastWhackStartSignalRef = useRef(whackStartSignal);
  const pendingWhackStartRef = useRef(false);
  const prevActiveRef = useRef(active);

  const totalSeconds = (mode === 'focus' ? focusMinutes : restMinutes) * 60;
  const ratio = progressRatio(remaining, totalSeconds);
  const started = remaining < totalSeconds;
  const todayStats = history[today] ?? { sessions: 0, minutes: 0 };
  const minuteMap = useMemo(() => focusMinutesMap(history), [history]);
  const grid = useMemo(() => heatmapGridOf(today, minuteMap), [today, minuteMap]);
  const cells = useMemo(() => heatmapCellsInOrder(grid), [grid]);
  const gridTotals = useMemo(
    () => focusHistoryTotals(history, grid.start, grid.end),
    [history, grid.start, grid.end],
  );
  const streak = useMemo(() => streakOf(minuteMap, today), [minuteMap, today]);
  const detailDate = pickedDate ?? today;
  const detailStats = history[detailDate] ?? { sessions: 0, minutes: 0 };
  const detailAvg =
    detailStats.sessions > 0 ? Math.round(detailStats.minutes / detailStats.sessions) : null;
  const weekday = WEEKDAY_CN[weekdayIdx(today)];
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8));
  const endAt = endAtRef.current;
  const endLabel = running && endAt !== null ? clockText(new Date(endAt)) : null;
  const statusText = running
    ? endLabel
      ? `预计 ${endLabel} 结束`
      : '计时中'
    : started
      ? '已暂停'
      : notice;
  const primaryLabel = running
    ? '暂停'
    : started
      ? '继续'
      : mode === 'focus'
        ? '开始专注'
        : '开始休息';
  const immersiveOn = immersive && active;
  const whackEnabled = active && !immersiveOn && !running;
  const whack = useWhackGame({
    cells,
    history,
    enabled: whackEnabled,
    soundOn: whackSoundOn,
    settings: whackSettings,
  });
  const whackPanelPhase =
    whack.phase === 'countdown' || whack.phase === 'playing' || whack.phase === 'result'
      ? whack.phase
      : null;
  const whackGameActive = whackPanelPhase !== null;
  const prevWhackPhaseRef = useRef(whack.phase);

  // 小猫联动番茄打地鼠：进行中切 game 形态，结算有得分 / 新纪录切 victory，退出后回落
  // 只在 phase 变化时触发；得分变化不重复切形态，避免打断用户摸头等互动
  useEffect(() => {
    const phase = whack.phase;
    const prev = prevWhackPhaseRef.current;
    prevWhackPhaseRef.current = phase;
    if (phase === 'burst' || phase === 'countdown' || phase === 'playing') {
      catWhackStart();
    } else if (phase === 'result') {
      catWhackResult(whack.score > 0 || whack.newBest);
    } else if (prev !== 'idle' && phase === 'idle') {
      catWhackEnd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whack.phase]);

  function clearCatTimer() {
    if (catTimerRef.current !== undefined) {
      window.clearTimeout(catTimerRef.current);
      catTimerRef.current = undefined;
    }
  }

  /** 重置 / 跳过休息：收起专注标志；若 cheer/party 庆祝定时器还在路上，让它自然播完 */
  function stopCatSession() {
    const celebrating = catTimerRef.current !== undefined && isCatCelebrating();
    if (!celebrating) clearCatTimer();
    catFocusStop(celebrating);
  }

  /** 专注完成后先亮 cheer；里程碑到点在 cheer 后切 party，再回落 */
  function scheduleCatCelebration(milestone: boolean) {
    clearCatTimer();
    catTimerRef.current = window.setTimeout(() => {
      catTimerRef.current = undefined;
      if (!milestone) {
        catCheerEnd();
        return;
      }
      catPartyStart();
      catTimerRef.current = window.setTimeout(() => {
        catTimerRef.current = undefined;
        catPartyEnd();
      }, CAT_PARTY_MS);
    }, CAT_CHEER_MS);
  }

  /** 清掉持久化计时与系统专注通知（暂停另存 paused 会话，只有彻底结束/重置才走这里） */
  function clearStoredRound() {
    sessionRef.current = null;
    clearFocusSession();
    void syncFocusTimerEndNotification(null);
  }

  /** 开始 / 继续一轮计时时：写入本地会话，并登记独立的系统到点通知 */
  function persistRunningRound(modeArg: FocusMode, seconds: number, totalSec: number) {
    const existingId = sessionRef.current && sessionRef.current.mode === modeArg ? sessionRef.current.id : undefined;
    const session = createRunningSession({
      id: existingId,
      mode: modeArg,
      seconds,
      totalSeconds: totalSec,
      plannedMinutes: focusMinutes,
    });
    sessionRef.current = session;
    writeFocusSession(session);
    const payload = focusTimerEndNotification(session);
    if (payload && readNotifyPrefs().enabled) void syncFocusTimerEndNotification(payload);
    else void syncFocusTimerEndNotification(null);
  }

  /** 计时结束时用最新一轮的时长 / 模式 / today；放在 ref 里给 interval 读取 */
  const completeRef = useRef<() => void>(() => {});
  completeRef.current = () => {
    const finished = sessionRef.current;
    clearStoredRound();
    setRunning(false);
    setImmersive(false);
    if (mode === 'focus') {
      // 只有第一次标记成功的 sessionId 才入账，防止重启恢复和 tick 重复计数
      const firstRecord = finished ? markFocusSessionDone(finished.id) : true;
      if (firstRecord) {
        const outcome = completeFocusSession(
          focusSessionCreditDay(finished, today),
          finished ? finished.plannedMinutes : focusMinutes,
        );
        playFocusChime();
        scheduleCatCelebration(outcome.cat.milestone);
      }
      setMode('rest');
      setRemaining(restMinutes * 60);
      setNotice('专注完成');
      setHistory(readFocusHistory());
    } else {
      playFocusChime();
      catRestEnd();
      setMode('focus');
      setRemaining(focusMinutes * 60);
      setNotice('休息结束');
    }
  };

  // 冷启动 / WebView 重载恢复本地会话：进行中的按 endAt 接着走，已到点的补记且只记一次
  useEffect(() => {
    if (restoredSessionRef.current) return;
    restoredSessionRef.current = true;
    const stored = readFocusSession();
    if (!stored) {
      void syncFocusTimerEndNotification(null);
      return;
    }
    sessionRef.current = stored;
    if (stored.status === 'paused') {
      endAtRef.current = null;
      setMode(stored.mode);
      setRemaining(stored.remainingSeconds);
      setRunning(false);
      setImmersive(false);
      setNotice(stored.mode === 'focus' ? '已恢复上次计时' : '已恢复上次休息');
      void syncFocusTimerEndNotification(null);
      return;
    }
    const left = remainingSecondsFor(stored, Date.now());
    if (left > 0 && stored.endAt !== null) {
      endAtRef.current = stored.endAt;
      setMode(stored.mode);
      setRemaining(left);
      setNow(new Date());
      setRunning(true);
      setImmersive(false);
      const payload = focusTimerEndNotification(stored);
      if (payload && readNotifyPrefs().enabled) void syncFocusTimerEndNotification(payload);
      else void syncFocusTimerEndNotification(null);
      return;
    }
    // 进程不在时已到点：补记番茄（去重），切到休息 / 下一轮就绪态
    clearStoredRound();
    if (stored.mode === 'focus' && markFocusSessionDone(stored.id)) {
      const outcome = completeFocusSession(focusSessionCreditDay(stored, today), stored.plannedMinutes);
      setHistory(readFocusHistory());
      playFocusChime();
      scheduleCatCelebration(outcome.cat.milestone);
    } else if (stored.mode === 'rest') {
      playFocusChime();
      catRestEnd();
    }
    setMode(stored.mode === 'focus' ? 'rest' : 'focus');
    setRemaining(stored.mode === 'focus' ? restMinutes * 60 : focusMinutes * 60);
    setNotice(stored.mode === 'focus' ? '专注完成' : '休息结束');
  }, []);

  // 计时运行期间保持音频上下文不被系统挂起；暂停/结束/卸载时释放（引用计数，不误停打地鼠）
  useEffect(() => {
    if (!running) return;
    acquireAudioKeepAlive('focus-timer');
    return () => releaseAudioKeepAlive('focus-timer');
  }, [running]);

  // 通知总开关变化时同步专注到点通知：关闭则撤销，重新打开则补登记当前运行会话
  useEffect(() => {
    if (!running) return;
    const session = sessionRef.current;
    const payload = session ? focusTimerEndNotification(session) : null;
    if (payload && notifyEnabled) void syncFocusTimerEndNotification(payload);
    else void syncFocusTimerEndNotification(null);
  }, [notifyEnabled, running, mode]);

  useEffect(() => {
    setHistory(readFocusHistory());
    setPickedDate(null);
  }, [today]);

  // 在设置页改完小游戏难度，回到专注页时读取最新配置
  useEffect(() => {
    if (active) setWhackSettings(readWhackSettings());
  }, [active]);

  // 只在专注页可见或计时进行中才走定时器；暂停且不可见时不用每秒刷新
  useEffect(() => {
    if (!active && !running) return;
    const tick = () => {
      setNow(new Date());
      const endAtNow = endAtRef.current;
      if (endAtNow === null) return;
      const left = Math.max(0, Math.ceil((endAtNow - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        endAtRef.current = null;
        completeRef.current();
        return;
      }
      if (mode === 'focus') {
        catFocusProgress(Math.max(0, (totalSeconds - left) * 1000));
      } else {
        catRestProgress(Math.max(0, (totalSeconds - left) * 1000));
      }
    };
    tick();
    const id = window.setInterval(tick, running ? 250 : 1000);
    return () => window.clearInterval(id);
  }, [active, running, mode, totalSeconds]);

  // 小猫长按菜单「开始专注」：直接开一轮专注；暂停中的专注则接着剩余时间继续
  useEffect(() => {
    if (startSignal === lastStartSignalRef.current) return;
    if (!active) return;
    lastStartSignalRef.current = startSignal;
    if (running) return;
    clearCatTimer();
    const resume =
      mode === 'focus' && remaining > 0 && remaining < totalSeconds
        ? remaining
        : focusMinutes * 60;
    const elapsed = mode === 'focus' ? Math.max(0, (totalSeconds - resume) * 1000) : 0;
    unlockAudio();
    setMode('focus');
    setRemaining(resume);
    endAtRef.current = Date.now() + resume * 1000;
    persistRunningRound('focus', resume, focusMinutes * 60);
    setNow(new Date());
    setRunning(true);
    setImmersive(true);
    setNotice('');
    catFocusStart(elapsed);
  }, [startSignal, active, running, mode, remaining, totalSeconds, focusMinutes]);

  // 小猫长按菜单「放松一下」选中打地鼠：跳到专注页后直接开一局（跳过随机诱饵）
  useEffect(() => {
    if (whackStartSignal === lastWhackStartSignalRef.current) return;
    if (!active) return;
    lastWhackStartSignalRef.current = whackStartSignal;
    if (running) {
      // 计时/沉浸中选打地鼠：先暂停计时并退出沉浸，下一拍立刻开局，避免点了没反应
      pauseTimer();
      pendingWhackStartRef.current = true;
      return;
    }
    if (immersiveOn) {
      setImmersive(false);
      pendingWhackStartRef.current = true;
      return;
    }
    const latestSettings = readWhackSettings();
    setWhackSettings(latestSettings);
    whack.startDirect(latestSettings);
  }, [whackStartSignal, active, running, immersiveOn, whack.startDirect]);

  // 暂停计时 / 退出沉浸的那一拍结束后，把刚才的直进游戏请求真正开起来
  useEffect(() => {
    if (!pendingWhackStartRef.current || !active || !whackEnabled) return;
    pendingWhackStartRef.current = false;
    const latestSettings = readWhackSettings();
    setWhackSettings(latestSettings);
    whack.startDirect(latestSettings);
  }, [active, whackEnabled, whack.startDirect]);

  // 离开专注页且计时未运行（暂停 / 刚跳到专注页又退出）时收起专注相关表情；
  // 刚完成的 cheer / party 庆祝保留到计时器收尾，不因切页被掐断
  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (wasActive && !active && !running) {
      if (!isCatCelebrating()) clearCatTimer();
      catFocusLeave();
    }
  }, [active, running, mode]);

  // 卸载时清掉里程碑庆祝定时器，并收起打地鼠陪伴形态（防专注页条件渲染时卡住）
  useEffect(
    () => () => {
      clearCatTimer();
      catWhackEnd();
    },
    [],
  );

  useEffect(() => {
    const keep = active && running && keepScreenOn;
    setNativeKeepScreenOn(keep);
    return () => {
      if (keep) setNativeKeepScreenOn(false);
    };
  }, [active, running, keepScreenOn]);

  // 沉浸时把导航、日历框都藏起来，只留壁纸和很淡的计时 / 暂停键
  useEffect(() => {
    if (!immersiveOn) return;
    document.documentElement.dataset.focusImmersive = 'on';
    return () => {
      delete document.documentElement.dataset.focusImmersive;
    };
  }, [immersiveOn]);

  // 离开专注页（如通知跳转）时就退出沉浸，回来不再自动藏界面
  useEffect(() => {
    if (!active) setImmersive(false);
  }, [active]);

  // 返回键 / 侧滑：沉浸中先退出沉浸，计时继续，不直接跳回日程
  useEffect(() => {
    if (!immersiveOn) return;
    return registerBackCloser(() => setImmersive(false));
  }, [immersiveOn]);

  // 返回键 / 侧滑：小游戏中先退出小游戏
  useEffect(() => {
    if (whack.phase === 'idle') return;
    return registerBackCloser(() => whack.exit());
  }, [whack.phase, whack.exit]);

  // 页面任意点击都提前解锁音频，避免第一次番茄音效等待 resume 而延迟
  useEffect(() => {
    if (!whackSoundOn) return;
    unlockAudio();
    const unlock = () => unlockAudio();
    window.addEventListener('click', unlock, { capture: true, passive: true });
    return () => window.removeEventListener('click', unlock, true);
  }, [whackSoundOn]);

  function toggleWhackSound() {
    const next = !whackSoundOn;
    setWhackSoundOn(next);
    if (next) unlockAudio();
    writeWhackSound(next);
  }

  /** 游戏格和番茄诱饵在按下瞬间就响应，不等抬手后的 click，减少音画延迟 */
  function handleGridPointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    index: number,
    isGameCell: boolean,
    isLure: boolean,
  ) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (isGameCell) {
      skipGridClickRef.current = true;
      whack.strike(index);
      return;
    }
    if (isLure && whack.phase === 'idle') {
      skipGridClickRef.current = true;
      whack.startFromLure();
      return;
    }
    skipGridClickRef.current = false;
  }

  function consumeGridClick(): boolean {
    if (!skipGridClickRef.current) return false;
    skipGridClickRef.current = false;
    return true;
  }

  function choosePreset(item: FocusDurations) {
    applyDurations({ focusMinutes: item.focusMinutes, restMinutes: item.restMinutes });
  }

  function applyDurations(next: FocusDurations) {
    if (running) return;
    stopCatSession();
    clearStoredRound();
    endAtRef.current = null;
    setMode('focus');
    setDurations(next);
    setRemaining(next.focusMinutes * 60);
    setNotice('');
    writeFocusDurations(next);
  }

  function adjustFocus(delta: number) {
    applyDurations({ ...durations, focusMinutes: stepFocusMinutes(focusMinutes, delta) });
  }

  function adjustRest(delta: number) {
    applyDurations({ ...durations, restMinutes: stepRestMinutes(restMinutes, delta) });
  }

  function pauseTimer() {
    const left =
      endAtRef.current === null
        ? remaining
        : Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000));
    endAtRef.current = null;
    const paused = createPausedSession(sessionRef.current, {
      mode,
      remainingSeconds: left,
      totalSeconds,
      plannedMinutes: focusMinutes,
    });
    sessionRef.current = paused;
    writeFocusSession(paused);
    void syncFocusTimerEndNotification(null);
    setRemaining(left);
    setRunning(false);
    setImmersive(false);
    setNotice('');
    if (mode === 'focus') catFocusPause();
    else catRestPause();
  }

  function toggleRunning() {
    if (running) {
      pauseTimer();
      return;
    }
    if (whack.phase !== 'idle') whack.exit();
    const seconds = remaining > 0 ? remaining : totalSeconds;
    unlockAudio();
    endAtRef.current = Date.now() + seconds * 1000;
    persistRunningRound(mode, seconds, totalSeconds);
    setNow(new Date());
    setRunning(true);
    setImmersive(true);
    setNotice('');
    if (mode === 'focus') {
      clearCatTimer();
      catFocusStart(Math.max(0, (totalSeconds - seconds) * 1000));
    } else {
      // 开始休息切到热茶 / 吃番茄轮换；若刚完成的庆祝还在路上，让庆祝播完再回落
      catRestStart(Math.max(0, (totalSeconds - seconds) * 1000));
    }
  }

  function resetTimer() {
    stopCatSession();
    clearStoredRound();
    endAtRef.current = null;
    setRunning(false);
    setRemaining(totalSeconds);
    setImmersive(false);
    setNotice('');
  }

  function skipRest() {
    if (mode !== 'rest') return;
    stopCatSession();
    clearStoredRound();
    endAtRef.current = null;
    setRunning(false);
    setMode('focus');
    setRemaining(focusMinutes * 60);
    setNotice('');
  }

  if (immersiveOn) {
    return (
      <div className="focus-immersive" role="group" aria-label="沉浸专注">
        <div className="focus-immersive-center">
          <div className="focus-immersive-faint">
            <div className="focus-immersive-clock" aria-label={`当前时间 ${clockText(now)}`}>
              {clockText(now)}
            </div>
            <div className="focus-immersive-timer" aria-label={`剩余 ${formatTimer(remaining)}`}>
              {formatTimer(remaining)}
            </div>
          </div>
          <QuoteBlock variant="immersive" />
        </div>
        <button
          type="button"
          className="focus-immersive-pause"
          onClick={pauseTimer}
          aria-label={`暂停并退出沉浸专注，剩余 ${formatTimer(remaining)}`}
        >
          <svg
            className="focus-immersive-frame"
            viewBox="0 0 56 56"
            aria-hidden="true"
            focusable="false"
          >
            <path className="focus-frame-base" d={IMMERSIVE_FRAME_PATH} pathLength={1} />
            <path
              className="focus-frame-progress"
              d={IMMERSIVE_FRAME_PATH}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1 - ratio}
            />
          </svg>
          <PauseIcon className="focus-immersive-pause-icon" />
        </button>
      </div>
    );
  }

  return (
    <>
      <header className="head focus-head">
        <div className="head-top">
          <span className="kicker">专注 · Focus</span>
          <div className="head-tools">
            <ThemeToggle />
          </div>
        </div>
        <div className="head-rule" />
      </header>

      <div className="focus-stage">
        <section className="focus-calendar" aria-label="专注番茄钟">
        <div className="focus-rings" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>

        <div className="focus-top">
          <div className="focus-date">
            {month} 月 {day} 日 <em>{weekday}</em>
          </div>
          <div className="focus-clock" aria-label={`当前时间 ${clockText(now)}`}>
            {clockText(now)}
          </div>
        </div>

        <div className="focus-mode-row">
          <span className={`focus-mode-badge${mode === 'rest' ? ' is-rest' : ''}`}>
            {mode === 'focus' ? '专注' : '休息'}
          </span>
          <span className="focus-status">{statusText}</span>
        </div>

        <div className="focus-timer" aria-label={`剩余 ${formatTimer(remaining)}`}>
          {formatTimer(remaining)}
        </div>

        <div
          className={`focus-progress${mode === 'rest' ? ' is-rest' : ''}`}
          role="progressbar"
          aria-label="本轮进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(ratio * 100)}
        >
          <span style={{ width: `${ratio * 100}%` }} />
        </div>

        <div className="focus-presets">
          <span className="focus-label">时长</span>
          <div className="chips" role="group" aria-label="专注与休息时长">
            {FOCUS_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="chip chip-compact"
                aria-pressed={item.id === presetId}
                aria-label={`专注 ${item.focusMinutes} 分钟，休息 ${item.restMinutes} 分钟`}
                disabled={running}
                onClick={() => choosePreset(item)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="focus-adjust" role="group" aria-label="自定义时长">
          <div className="focus-step">
            <span className="focus-step-label">专注</span>
            <button
              type="button"
              className="focus-step-btn"
              aria-label="减少专注时长"
              disabled={running || focusMinutes <= FOCUS_MINUTES_MIN}
              onClick={() => adjustFocus(-1)}
            >
              −
            </button>
            <span className="focus-step-value">
              {focusMinutes}
              <small>分</small>
            </span>
            <button
              type="button"
              className="focus-step-btn"
              aria-label="增加专注时长"
              disabled={running || focusMinutes >= FOCUS_MINUTES_MAX}
              onClick={() => adjustFocus(1)}
            >
              +
            </button>
          </div>
          <div className="focus-step">
            <span className="focus-step-label">休息</span>
            <button
              type="button"
              className="focus-step-btn"
              aria-label="减少休息时长"
              disabled={running || restMinutes <= REST_MINUTES_MIN}
              onClick={() => adjustRest(-1)}
            >
              −
            </button>
            <span className="focus-step-value">
              {restMinutes}
              <small>分</small>
            </span>
            <button
              type="button"
              className="focus-step-btn"
              aria-label="增加休息时长"
              disabled={running || restMinutes >= REST_MINUTES_MAX}
              onClick={() => adjustRest(1)}
            >
              +
            </button>
          </div>
        </div>

        <div className="focus-actions">
          <button type="button" className="btn-primary focus-start" onClick={toggleRunning}>
            {primaryLabel}
          </button>
          <button type="button" className="btn-ghost focus-aux" onClick={resetTimer}>
            重置
          </button>
          {mode === 'rest' ? (
            <button type="button" className="btn-ghost focus-aux" onClick={skipRest}>
              跳过休息
            </button>
          ) : null}
        </div>

        <div className="focus-stats">
          今日完成 <b>{todayStats.sessions}</b> 个番茄 · 共 <b>{todayStats.minutes}</b> 分钟
        </div>
        <div className="focus-keep-row">
          <span className="focus-keep-label">专注时常亮屏幕</span>
          <button
            type="button"
            role="switch"
            aria-checked={keepScreenOn}
            className={`focus-keep-switch${keepScreenOn ? ' is-on' : ''}`}
            onClick={() => {
              const next = !keepScreenOn;
              setKeepScreenOn(next);
              writeFocusKeepScreenOn(next);
            }}
          >
            {keepScreenOn ? '已开启' : '已关闭'}
          </button>
        </div>
        </section>

        <section
          className="focus-stat-card"
          aria-label={whackGameActive ? '番茄打地鼠小游戏' : '最近 5 周专注统计'}
        >
          <div className="focus-stat-head">
            {whackGameActive ? (
              <>
                <span className="focus-stat-title">番茄打地鼠</span>
                <span className="focus-stat-total">越打越快</span>
              </>
            ) : (
              <>
                <span className="focus-stat-title">最近 5 周</span>
                <span className="focus-stat-total">
                  共 <b>{gridTotals.minutes}</b> 分钟
                </span>
              </>
            )}
          </div>

          <div className="focus-grid-weekdays" aria-hidden="true">
            {WEEKDAYS.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>

          <div
            className={`focus-grid${whackGameActive ? ' is-whack' : ''}${
              whack.phase === 'burst' ? ' is-bursting' : ''
            }`}
          >
            {cells.map((cell, index) => {
              if (whackGameActive) {
                const isTomato = whack.phase === 'playing' && whack.activeHoles.includes(index);
                const isHit = whack.phase === 'playing' && whack.hitHoles.includes(index);
                const isWrong = whack.phase === 'playing' && whack.wrongHoles.includes(index);
                return (
                  <button
                    key={cell.date}
                    type="button"
                    className={`focus-cell whack-cell${isTomato ? ' is-tomato' : ''}${
                      isHit ? ' is-hit' : ''
                    }${isWrong ? ' is-wrong' : ''}`}
                    aria-label={isTomato ? '番茄，点击得分' : '空格子，点错扣一次机会'}
                    onPointerDown={(event) => handleGridPointerDown(event, index, true, false)}
                    onClick={() => {
                      if (consumeGridClick()) return;
                      whack.strike(index);
                    }}
                  >
                    {isTomato ? <TomatoMark /> : null}
                    {isHit ? <TomatoMark bursting /> : null}
                  </button>
                );
              }

              const dayStats = history[cell.date];
              const minutes = dayStats?.minutes ?? 0;
              const sessions = dayStats?.sessions ?? 0;
              const level = focusLevelOf(minutes);
              const selected = pickedDate === cell.date;
              const lure = whack.lureDate === cell.date;
              const bursting = whack.phase === 'burst' && lure;
              const className = `focus-cell lv-${level}${cell.future ? ' is-future' : ''}${
                cell.date === today ? ' is-today' : ''
              }${selected ? ' is-picked' : ''}${lure ? ' is-lure' : ''}${
                bursting ? ' is-bursting' : ''
              }`;
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={className}
                  aria-label={
                    lure
                      ? '番茄，点击进入打番茄小游戏'
                      : `${formatFull(cell.date)}，专注 ${minutes} 分钟，${sessions} 个番茄`
                  }
                  title={
                    lure
                      ? '点击番茄，开始小游戏'
                      : `${formatFull(cell.date)} · 专注 ${minutes} 分钟 · ${sessions} 个番茄`
                  }
                  aria-pressed={lure ? undefined : selected}
                  onPointerDown={(event) => handleGridPointerDown(event, index, false, lure)}
                  onClick={() => {
                    if (consumeGridClick()) return;
                    if (lure) {
                      if (whack.phase === 'idle') whack.startFromLure();
                      return;
                    }
                    if (whack.phase !== 'idle') return;
                    setPickedDate((current) => (current === cell.date ? null : cell.date));
                  }}
                >
                  {lure ? <TomatoMark bursting={bursting} /> : null}
                </button>
              );
            })}
          </div>

          {!whackGameActive ? (
            <div className="focus-grid-legend" aria-hidden="true">
              <span>少</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <i key={level} className={`focus-cell lv-${level}`} />
              ))}
              <span>多</span>
            </div>
          ) : null}

          {whackPanelPhase ? (
            <WhackPanel
              phase={whackPanelPhase}
              countdownLeft={whack.countdownLeft}
              elapsedSeconds={whack.elapsedSeconds}
              lives={whack.lives}
              maxLives={whack.maxLives}
              speed={whack.speed}
              score={whack.score}
              best={whack.best}
              newBest={whack.newBest}
              soundOn={whackSoundOn}
              onToggleSound={toggleWhackSound}
              onReplay={whack.replay}
              onExit={whack.exit}
            />
          ) : (
            <div className="focus-day-detail">
              <div className="focus-day-head">
                <span className="focus-day-title">
                  {formatMD(detailDate)} <em>{WEEKDAY_CN[weekdayIdx(detailDate)]}</em>
                </span>
                {detailDate === today ? <span className="focus-day-today">今天</span> : null}
              </div>
              <div className="focus-day-stats">
                <div className="focus-day-stat">
                  <b>{detailStats.minutes}</b>
                  <span>专注分钟</span>
                </div>
                <div className="focus-day-stat">
                  <b>{detailStats.sessions}</b>
                  <span>番茄个数</span>
                </div>
                <div className="focus-day-stat">
                  <b>{detailAvg === null ? '—' : detailAvg}</b>
                  <span>平均每轮(分钟)</span>
                </div>
              </div>
              {detailStats.minutes <= 0 ? (
                <p className="focus-day-empty">这一天还没有专注记录。</p>
              ) : null}
            </div>
          )}

          {!whackGameActive ? (
            <div className="focus-stat-foot">
              <span>
                {formatMD(grid.start)} – {formatMD(grid.end)}
              </span>
              <span>连续 {streak} 天</span>
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
