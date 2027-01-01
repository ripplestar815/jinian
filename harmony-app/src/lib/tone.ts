/** 用 Web Audio 现场合成方格音色：不依赖音频文件，也不需要额外权限。 */

type AudioContextCtor = typeof AudioContext;

interface Partial {
  ratio: number;
  type: OscillatorType;
  gain: number;
  decayScale: number;
}

const PARTIALS: readonly Partial[] = [
  { ratio: 1, type: 'sine', gain: 1, decayScale: 1 },
  { ratio: 2, type: 'sine', gain: 0.26, decayScale: 0.62 },
  { ratio: 4, type: 'sine', gain: 0.09, decayScale: 0.4 },
];

let sharedCtx: AudioContext | null = null;
let masterOut: GainNode | null = null;
let resumePromise: Promise<void> | null = null;
let primed = false;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function ensureOutput(): { ctx: AudioContext; out: GainNode } | null {
  if (sharedCtx && masterOut && sharedCtx.state !== 'closed') {
    return { ctx: sharedCtx, out: masterOut };
  }
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      ctx = new Ctor();
    }
    const master = ctx.createGain();
    master.gain.value = 0.85;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    master.connect(limiter);
    limiter.connect(ctx.destination);

    sharedCtx = ctx;
    masterOut = master;
    return { ctx, out: master };
  } catch {
    sharedCtx = null;
    masterOut = null;
    return null;
  }
}

function resumeAudio(ctx: AudioContext): Promise<void> {
  if (ctx.state === 'running') return Promise.resolve();
  if (!resumePromise) {
    let pending: Promise<void>;
    pending = ctx
      .resume()
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        if (resumePromise === pending) resumePromise = null;
      });
    resumePromise = pending;
    // 个别环境下无手势的 resume 会一直悬着，超时清掉，避免后续点击也卡住
    window.setTimeout(() => {
      if (resumePromise === pending && ctx.state !== 'running') resumePromise = null;
    }, 500);
  }
  return resumePromise;
}

/** 音频环境是否已经解锁并可用（用于决定能否在按下瞬间直接发声） */
export function isAudioRunning(): boolean {
  return sharedCtx !== null && sharedCtx.state === 'running';
}

/** 在第一次触摸 / 点击时提前建好音频环境，避免第一下没声音 */
export function unlockAudio(): void {
  const io = ensureOutput();
  if (!io) return;
  const { ctx } = io;
  if (!primed) {
    primed = true;
    try {
      // 用一小段静音把音频输出短暂撑住，等后续音符排进来再续上，避免首音被吞
      const frames = Math.ceil(ctx.sampleRate * 0.12);
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      primed = false;
    }
  }
  void resumeAudio(ctx);
}

function scheduleNote(
  ctx: AudioContext,
  out: GainNode,
  frequency: number,
  pan: number,
  duration: number,
  peak: number,
): void {
  const now = ctx.currentTime;

  const voice = ctx.createGain();
  voice.gain.setValueAtTime(0.0001, now);
  voice.gain.linearRampToValueAtTime(peak, now + 0.005);
  voice.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3600, now);
  filter.Q.value = 0.4;
  voice.connect(filter);

  let tail: AudioNode = filter;
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.min(0.25, Math.max(-0.25, pan));
    filter.connect(panner);
    tail = panner;
  }
  tail.connect(out);

  for (const partial of PARTIALS) {
    const osc = ctx.createOscillator();
    osc.type = partial.type;
    osc.frequency.setValueAtTime(frequency * partial.ratio, now);
    if (partial.ratio > 1) {
      osc.detune.setValueAtTime(partial.ratio === 2 ? 3 : -4, now);
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(partial.gain, now);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + duration * partial.decayScale + 0.02,
    );
    osc.connect(gain);
    gain.connect(voice);
    osc.start(now);
    osc.stop(now + duration + 0.06);
    osc.onended = () => {
      try {
        gain.disconnect();
      } catch {
        /* 已断开 */
      }
    };
  }

  const cleanupMs = Math.ceil((duration + 0.12) * 1000);
  window.setTimeout(() => {
    try {
      voice.disconnect();
      filter.disconnect();
      if (tail !== filter) tail.disconnect();
    } catch {
      /* 已断开 */
    }
  }, cleanupMs);
}

function playTone(frequency: number, pan: number, duration: number, peak: number): void {
  if (!Number.isFinite(frequency) || frequency <= 0) return;
  const io = ensureOutput();
  if (!io) return;
  const { ctx, out } = io;
  if (ctx.state === 'running') {
    scheduleNote(ctx, out, frequency, pan, duration, peak);
    return;
  }
  // 首次点击时音频环境可能还在解锁：等真正运行后再排音，避免前几声被吞掉
  void resumeAudio(ctx).then(() => {
    if (ctx.state === 'running') scheduleNote(ctx, out, frequency, pan, duration, peak);
  });
}

/** 弹一个完整短音；音色与完成条数无关，只由所在格子的音高和左右位置决定 */
export function playHeatmapNote(frequency: number, pan = 0): void {
  playTone(frequency, pan, 0.76, 0.18);
}

/** 滑动经过格子时的短音：衰减更短，连续划过时形成连贯的音阶而不是糊成一片 */
export function playGlissNote(frequency: number, pan = 0): void {
  playTone(frequency, pan, 0.36, 0.15);
}

/** 专注结束的三连轻铃（C5–E5–G5） */
export function playFocusChime(): void {
  const notes: Array<{ frequency: number; delay: number; duration: number; pan: number }> = [
    { frequency: 523.25, delay: 0, duration: 0.8, pan: -0.12 },
    { frequency: 659.25, delay: 150, duration: 0.95, pan: 0 },
    { frequency: 783.99, delay: 300, duration: 1.25, pan: 0.12 },
  ];
  for (const note of notes) {
    window.setTimeout(() => playTone(note.frequency, note.pan, note.duration, 0.16), note.delay);
  }
}

let keepAlive: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

/** 按顺序弹一小段乐谱音符，用于小游戏结束音 */
export function playMelodyPhrase(
  frequencies: readonly number[],
  gapMs = 150,
  pan = 0,
): void {
  frequencies.forEach((frequency, index) => {
    if (index === 0) {
      playHeatmapNote(frequency, pan);
      return;
    }
    window.setTimeout(() => playHeatmapNote(frequency, pan), index * gapMs);
  });
}

const keepAliveTokens = new Set<string>();

/** 对局/专注期间保持一个极低音量的循环源，避免系统把空闲的音频上下文挂起（引用计数防互相误停） */
function ensureKeepAliveRunning(): void {
  const io = ensureOutput();
  if (!io) return;
  const { ctx, out } = io;
  if (keepAlive) return;
  try {
    const frames = Math.max(1, Math.ceil(ctx.sampleRate * 0.5));
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0.00001;
    source.connect(gain);
    gain.connect(out);
    source.start();
    keepAlive = { source, gain };
  } catch {
    keepAlive = null;
    return;
  }
  void resumeAudio(ctx);
}

function stopKeepAliveNode(): void {
  if (!keepAlive) return;
  const { source, gain } = keepAlive;
  keepAlive = null;
  try {
    source.stop();
  } catch {
    /* 已停止 */
  }
  try {
    source.disconnect();
    gain.disconnect();
  } catch {
    /* 已断开 */
  }
}

/** 按持有者申请保活：不同模块可同时持有，只有全部释放才真正停掉循环源 */
export function acquireAudioKeepAlive(owner: string): void {
  keepAliveTokens.add(owner);
  ensureKeepAliveRunning();
}

export function releaseAudioKeepAlive(owner: string): void {
  keepAliveTokens.delete(owner);
  if (keepAliveTokens.size === 0) stopKeepAliveNode();
}

export function startAudioKeepAlive(): void {
  acquireAudioKeepAlive('shared');
}

export function stopAudioKeepAlive(): void {
  releaseAudioKeepAlive('shared');
}
