import { useCallback, useEffect, useRef, useState } from 'react';
import {
  WHACK_BURST_MS,
  WHACK_COUNTDOWN_SECONDS,
  WHACK_HIT_BURST_MS,
  WHACK_MISS_FLASH_MS,
  nextWhackLives,
  pickWhackHole,
  pickWhackLure,
  readWhackBest,
  shouldShowWhackLure,
  whackDifficulty,
  whackLives,
  writeWhackBest,
} from '../lib/whack';
import {
  MELODY_SONGS,
  lineFrequencies,
  melodyFrequencies,
} from '../lib/melody';
import {
  playGlissNote,
  playHeatmapNote,
  playMelodyPhrase,
  startAudioKeepAlive,
  stopAudioKeepAlive,
  unlockAudio,
} from '../lib/tone';
import type { WhackCell, WhackHistory, WhackPhase, WhackSettings } from '../lib/whack';

const WRONG_NOTE = lineFrequencies([0])[0] ?? 261.63;
const END_PHRASE = lineFrequencies([4, 2, 0]);

function panForHole(hole: number): number {
  return ((hole % 7) - 3) * 0.045;
}

interface Options {
  cells: readonly WhackCell[];
  history: WhackHistory;
  /** 专注概览是否真正可见：在专注页、未沉浸、未计时 */
  enabled: boolean;
  soundOn: boolean;
  settings: WhackSettings;
}

export interface WhackGame {
  phase: WhackPhase;
  lureDate: string | null;
  activeHoles: number[];
  hitHoles: number[];
  wrongHoles: number[];
  countdownLeft: number;
  elapsedSeconds: number;
  lives: number;
  maxLives: number;
  score: number;
  best: number;
  newBest: boolean;
  speed: number;
  startFromLure: () => void;
  /** 跳过诱饵点击直接进入倒计时（小猫长按菜单「放松一下」选中打地鼠时用）；可同步传入刚读取的设置 */
  startDirect: (nextSettings?: WhackSettings) => void;
  strike: (hole: number) => void;
  replay: () => void;
  exit: () => void;
}

interface CellPulse {
  id: number;
  hole: number;
  kind: 'hit' | 'miss';
}

/** 专注概览里的番茄打地鼠：彩蛋、倒计时、越点越快、点错扣机会 */
export function useWhackGame({ cells, history, enabled, soundOn, settings }: Options): WhackGame {
  const [phase, setPhase] = useState<WhackPhase>('idle');
  const [lureDate, setLureDate] = useState<string | null>(null);
  const [activeHoles, setActiveHolesState] = useState<number[]>([]);
  const [pulses, setPulses] = useState<CellPulse[]>([]);
  const [countdownLeft, setCountdownLeft] = useState(WHACK_COUNTDOWN_SECONDS);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [lives, setLives] = useState(() => whackLives(settings));
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => readWhackBest());
  const [newBest, setNewBest] = useState(false);
  const settingsRef = useRef(settings);

  const phaseRef = useRef<WhackPhase>('idle');
  const soundOnRef = useRef(soundOn);
  const activeHolesRef = useRef<number[]>([]);
  const holeTimersRef = useRef<Map<number, number>>(new Map());
  const pulseTimersRef = useRef<number[]>([]);
  const pulseIdRef = useRef(0);
  const scoreRef = useRef(0);
  const bestRef = useRef(best);
  const livesRef = useRef(whackLives(settings));
  const lastHoleRef = useRef<number | null>(null);
  const wasOverviewRef = useRef(false);
  const roundMelodyRef = useRef<number[]>([]);
  const melodyCursorRef = useRef(0);

  phaseRef.current = phase;
  soundOnRef.current = soundOn;
  settingsRef.current = settings;
  const cellCount = cells.length;

  const startRoundMelody = useCallback(() => {
    const index = Math.min(
      MELODY_SONGS.length - 1,
      Math.floor(Math.random() * MELODY_SONGS.length),
    );
    const song = MELODY_SONGS[Math.max(0, index)];
    roundMelodyRef.current = song ? melodyFrequencies(song) : [];
    melodyCursorRef.current = 0;
  }, []);

  const playNextMelodyNote = useCallback((pan: number) => {
    const notes = roundMelodyRef.current;
    if (notes.length === 0) return;
    const frequency = notes[melodyCursorRef.current % notes.length];
    melodyCursorRef.current += 1;
    playHeatmapNote(frequency, pan);
  }, []);

  const clearHoles = useCallback(() => {
    holeTimersRef.current.forEach((id) => window.clearTimeout(id));
    holeTimersRef.current.clear();
    activeHolesRef.current = [];
    setActiveHolesState([]);
  }, []);

  const clearPulses = useCallback(() => {
    pulseTimersRef.current.forEach((id) => window.clearTimeout(id));
    pulseTimersRef.current = [];
    setPulses([]);
  }, []);

  const resetRound = useCallback(() => {
    clearHoles();
    clearPulses();
    scoreRef.current = 0;
    setScore(0);
    const maxLives = whackLives(settingsRef.current);
    livesRef.current = maxLives;
    setLives(maxLives);
    setNewBest(false);
    setCountdownLeft(WHACK_COUNTDOWN_SECONDS);
    setElapsedSeconds(0);
    lastHoleRef.current = null;
    startRoundMelody();
  }, [clearHoles, clearPulses, startRoundMelody]);

  const exit = useCallback(() => {
    resetRound();
    setLureDate(null);
    phaseRef.current = 'idle';
    setPhase('idle');
  }, [resetRound]);

  const failRound = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    phaseRef.current = 'result';
    clearHoles();
    clearPulses();
    if (soundOnRef.current) playMelodyPhrase(END_PHRASE, 150);
    setPhase('result');
    const finalScore = scoreRef.current;
    if (finalScore > bestRef.current) {
      bestRef.current = finalScore;
      setBest(finalScore);
      writeWhackBest(finalScore);
      setNewBest(true);
    } else {
      setNewBest(false);
    }
  }, [clearHoles, clearPulses]);

  const startFromLure = useCallback(() => {
    if (phaseRef.current !== 'idle') return;
    resetRound();
    if (soundOnRef.current) {
      unlockAudio();
      playNextMelodyNote(0);
    }
    phaseRef.current = 'burst';
    setPhase('burst');
  }, [resetRound, playNextMelodyNote]);

  const startDirect = useCallback((nextSettings?: WhackSettings) => {
    if (
      phaseRef.current === 'burst' ||
      phaseRef.current === 'countdown' ||
      phaseRef.current === 'playing'
    ) {
      return;
    }
    if (nextSettings) settingsRef.current = nextSettings;
    setLureDate(null);
    resetRound();
    if (soundOnRef.current) {
      unlockAudio();
      playNextMelodyNote(0);
    }
    phaseRef.current = 'countdown';
    setPhase('countdown');
  }, [resetRound, playNextMelodyNote]);

  const addPulse = useCallback((hole: number, kind: CellPulse['kind']) => {
    const id = pulseIdRef.current + 1;
    pulseIdRef.current = id;
    setPulses((current) => [...current, { id, hole, kind }]);
    const timerId = window.setTimeout(
      () => {
        setPulses((current) => current.filter((item) => item.id !== id));
      },
      kind === 'hit' ? WHACK_HIT_BURST_MS : WHACK_MISS_FLASH_MS,
    );
    pulseTimersRef.current.push(timerId);
  }, []);

  const strike = useCallback(
    (hole: number) => {
      if (phaseRef.current !== 'playing') return;
      if (activeHolesRef.current.includes(hole)) {
        if (soundOnRef.current) playNextMelodyNote(panForHole(hole));
        const hideTimer = holeTimersRef.current.get(hole);
        if (hideTimer !== undefined) {
          window.clearTimeout(hideTimer);
          holeTimersRef.current.delete(hole);
        }
        const next = activeHolesRef.current.filter((item) => item !== hole);
        activeHolesRef.current = next;
        setActiveHolesState(next);
        scoreRef.current += 1;
        setScore(scoreRef.current);
        addPulse(hole, 'hit');
        return;
      }
      const nextLives = nextWhackLives(livesRef.current);
      livesRef.current = nextLives;
      setLives(nextLives);
      if (nextLives <= 0) {
        failRound();
        return;
      }
      if (soundOnRef.current) playGlissNote(WRONG_NOTE, 0);
      addPulse(hole, 'miss');
    },
    [addPulse, failRound, playNextMelodyNote],
  );

  const replay = useCallback(() => {
    if (phaseRef.current !== 'result') return;
    if (soundOnRef.current) unlockAudio();
    resetRound();
    phaseRef.current = 'countdown';
    setPhase('countdown');
  }, [resetRound]);

  // 每次打开专注概览按概率判定一次是否出现番茄
  useEffect(() => {
    if (!enabled) {
      wasOverviewRef.current = false;
      setLureDate(null);
      return;
    }
    if (wasOverviewRef.current) return;
    wasOverviewRef.current = true;
    if (phaseRef.current !== 'idle') return;
    if (!shouldShowWhackLure(Math.random(), settingsRef.current.lureChance)) return;
    const date = pickWhackLure(cells, history);
    if (!date) return;
    setLureDate(date);
  }, [enabled, cells, history]);

  // 离开专注概览或开始专注时结束小游戏
  useEffect(() => {
    if (enabled) return;
    exit();
  }, [enabled, exit]);

  // 对局期间保持一个静音音频流，避免空闲时上下文被系统挂起导致漏音
  useEffect(() => {
    if (!soundOn || phase === 'idle' || phase === 'result') {
      stopAudioKeepAlive();
      return;
    }
    startAudioKeepAlive();
    return () => stopAudioKeepAlive();
  }, [soundOn, phase]);

  // 番茄爆开后清空方格，进入开场倒计时
  useEffect(() => {
    if (phase !== 'burst') return;
    const id = window.setTimeout(() => {
      setLureDate(null);
      phaseRef.current = 'countdown';
      setPhase('countdown');
    }, WHACK_BURST_MS);
    return () => window.clearTimeout(id);
  }, [phase]);

  // 3-2-1 倒计时
  useEffect(() => {
    if (phase !== 'countdown') return;
    const endAt = Date.now() + WHACK_COUNTDOWN_SECONDS * 1000;
    setCountdownLeft(WHACK_COUNTDOWN_SECONDS);
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setCountdownLeft(left);
      if (left <= 0) {
        window.clearInterval(id);
        phaseRef.current = 'playing';
        setPhase('playing');
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [phase]);

  // 已坚持时间
  useEffect(() => {
    if (phase !== 'playing') return;
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const id = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [phase]);

  // 非游戏阶段不留场上番茄
  useEffect(() => {
    if (phase === 'playing') return;
    clearHoles();
  }, [phase, clearHoles]);

  // 无限模式：分数越高冒得越快、间隔越短、同时在场的番茄越多；只在点错空格时扣机会
  useEffect(() => {
    if (phase !== 'playing') return;
    let cancelled = false;
    let timer: number | null = null;

    const tick = () => {
      if (cancelled || phaseRef.current !== 'playing') return;
      const difficulty = whackDifficulty(scoreRef.current, settingsRef.current);

      if (activeHolesRef.current.length < difficulty.maxActive) {
        const hole = pickWhackHole(cellCount, activeHolesRef.current, lastHoleRef.current);
        if (hole >= 0) {
          lastHoleRef.current = hole;
          activeHolesRef.current = [...activeHolesRef.current, hole];
          setActiveHolesState(activeHolesRef.current);
          const hideTimer = window.setTimeout(() => {
            holeTimersRef.current.delete(hole);
            const next = activeHolesRef.current.filter((item) => item !== hole);
            activeHolesRef.current = next;
            setActiveHolesState(next);
          }, difficulty.visibleMs);
          holeTimersRef.current.set(hole, hideTimer);
        }
      }

      timer = window.setTimeout(tick, difficulty.gapMs);
    };

    timer = window.setTimeout(tick, 220);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [phase, cellCount]);

  // 切后台时结束本局，回来后不继续后台计时
  useEffect(() => {
    if (phase === 'idle') return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') exit();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [phase, exit]);

  // 卸载时清掉所有挂起定时器
  useEffect(
    () => () => {
      holeTimersRef.current.forEach((id) => window.clearTimeout(id));
      holeTimersRef.current.clear();
      pulseTimersRef.current.forEach((id) => window.clearTimeout(id));
      pulseTimersRef.current = [];
    },
    [],
  );

  return {
    phase,
    lureDate,
    activeHoles,
    hitHoles: pulses.filter((item) => item.kind === 'hit').map((item) => item.hole),
    wrongHoles: pulses.filter((item) => item.kind === 'miss').map((item) => item.hole),
    countdownLeft,
    elapsedSeconds,
    lives,
    maxLives: whackLives(settings),
    score,
    best,
    newBest,
    speed: whackDifficulty(score, settings).speed,
    startFromLure,
    startDirect,
    strike,
    replay,
    exit,
  };
}
