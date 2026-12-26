/**
 * 小猫互动音效：使用本地 WAV 短音效文件（public/cat/sounds），
 * 通过 HTMLAudioElement 预加载并复用实例播放，不再使用 Web Audio 合成。
 *
 * 映射（按交互动作绑定）：
 * - playCatChirp() → pet.wav（轻点第 1 下摸头：软萌“啾/亲亲”声）
 * - playCatMeow()  → focus.wav（双击/再点进入专注 timer：清脆水声/气泡音）
 * - playCatPickup()→ pickup.wav（拖动拎起：单声“喵”，已裁剪并做结尾淡出）
 *
 * 约定：
 * - 首次用户手势调用 unlockCatAudio() 时预加载 3 个音频实例（preload=auto）；
 * - 每次播放前 pause + currentTime=0，快速重放；
 * - 同类音效 120ms 内不重复叠加，受本地 catSoundEnabled 开关控制；
 * - 没有 Audio 构造器、构造/播放失败或 play() Promise 被自动播放策略拒绝时静默降级，
 *   绝不影响点击、拖动与跳转交互。
 */

import { readCatCompanion } from './cat-companion.ts';

export type CatSoundKind = 'chirp' | 'meow' | 'pickup';
export type CatSoundResult = 'played' | 'disabled' | 'throttled' | 'unavailable';

export const CAT_SOUND_COOLDOWN_MS = 120;
/** 柔和克制的默认音量（0.4~0.6 区间） */
export const CAT_SOUND_VOLUME = 0.5;

/** 相对 public 根目录的音频路径：与文件名一一对应，便于测试与排查 */
export const CAT_SOUND_FILES: Record<CatSoundKind, string> = {
  chirp: 'cat/sounds/pet.wav',
  meow: 'cat/sounds/focus.wav',
  pickup: 'cat/sounds/pickup.wav',
};

const CAT_SOUND_KINDS: readonly CatSoundKind[] = ['chirp', 'meow', 'pickup'];

type ImportMetaWithEnv = ImportMeta & { env?: { BASE_URL?: string } };

/** 拼接 Vite base（默认 '/'，支持 './' 等相对 base）；纯 Node 测试下回退 '/' */
function resolveSoundUrl(relative: string): string {
  let base = '/';
  try {
    const env = (import.meta as ImportMetaWithEnv).env;
    if (env && typeof env.BASE_URL === 'string') base = env.BASE_URL;
  } catch {
    /* 无 import.meta.env 的运行环境 */
  }
  return `${base.endsWith('/') ? base : `${base}/`}${relative}`;
}

export const CAT_SOUND_URLS: Record<CatSoundKind, string> = {
  chirp: resolveSoundUrl(CAT_SOUND_FILES.chirp),
  meow: resolveSoundUrl(CAT_SOUND_FILES.meow),
  pickup: resolveSoundUrl(CAT_SOUND_FILES.pickup),
};

const lastPlayedAt: Record<CatSoundKind, number> = {
  chirp: Number.NEGATIVE_INFINITY,
  meow: Number.NEGATIVE_INFINITY,
  pickup: Number.NEGATIVE_INFINITY,
};

const audioPool = new Map<CatSoundKind, HTMLAudioElement>();

type AudioScope = typeof globalThis & {
  Audio?: new () => HTMLAudioElement;
};

function getAudioConstructor(): (new () => HTMLAudioElement) | null {
  if (typeof globalThis === 'undefined') return null;
  const ctor = (globalThis as AudioScope).Audio;
  return typeof ctor === 'function' ? ctor : null;
}

function ensureAudioElement(kind: CatSoundKind): HTMLAudioElement | null {
  const cached = audioPool.get(kind);
  if (cached) return cached;
  const Ctor = getAudioConstructor();
  if (!Ctor) return null;
  try {
    const audio = new Ctor();
    audio.preload = 'auto';
    audio.src = CAT_SOUND_URLS[kind];
    try {
      audio.volume = CAT_SOUND_VOLUME;
    } catch {
      /* 某些 WebView 对 volume 赋值有限制 */
    }
    try {
      audio.load();
    } catch {
      /* 不强制 load，play 时仍会按需加载 */
    }
    audioPool.set(kind, audio);
    return audio;
  } catch {
    return null;
  }
}

/** 在首次点击 / 键盘手势里调用：预加载 3 个本地音效（静音开关关闭时不创建） */
export function unlockCatAudio(): void {
  try {
    if (!readCatCompanion().catSoundEnabled) return;
    for (const kind of CAT_SOUND_KINDS) ensureAudioElement(kind);
  } catch {
    /* 安全降级 */
  }
}

function playCatSound(kind: CatSoundKind): CatSoundResult {
  try {
    if (!readCatCompanion().catSoundEnabled) return 'disabled';

    const now = Date.now();
    if (Number.isFinite(lastPlayedAt[kind]) && now - lastPlayedAt[kind] < CAT_SOUND_COOLDOWN_MS) {
      return 'throttled';
    }

    const audio = ensureAudioElement(kind);
    if (!audio) return 'unavailable';

    try {
      audio.pause();
    } catch {
      /* 尚未开始播放 */
    }
    try {
      audio.currentTime = 0;
    } catch {
      /* 某些环境媒体尚未就绪，直接尝试 play */
    }
    try {
      audio.volume = CAT_SOUND_VOLUME;
    } catch {
      /* 忽略音量限制 */
    }

    const result = audio.play();
    // Android WebView 自动播放限制 / 无音频设备时 play() 可能返回 rejected Promise
    if (result && typeof result.catch === 'function') result.catch(() => {});
    lastPlayedAt[kind] = now;
    return 'played';
  } catch {
    return 'unavailable';
  }
}

/** 轻点第 1 下摸头：播放 pet.wav（软萌“啾/亲亲”声） */
export function playCatChirp(): CatSoundResult {
  return playCatSound('chirp');
}

/** 双击/再点进入专注（timer）、菜单开始专注：播放 focus.wav（清脆水声/气泡音） */
export function playCatMeow(): CatSoundResult {
  return playCatSound('meow');
}

/** 开始拖动拎起：播放 pickup.wav（单声“喵”，已裁剪前半段并做 25ms 淡出） */
export function playCatPickup(): CatSoundResult {
  return playCatSound('pickup');
}

/** 清空冷却计时与预加载实例（测试或页面重载时使用） */
export function resetCatSoundState(): void {
  lastPlayedAt.chirp = Number.NEGATIVE_INFINITY;
  lastPlayedAt.meow = Number.NEGATIVE_INFINITY;
  lastPlayedAt.pickup = Number.NEGATIVE_INFINITY;
  for (const audio of audioPool.values()) {
    try {
      audio.pause();
    } catch {
      /* 忽略 */
    }
  }
  audioPool.clear();
}
