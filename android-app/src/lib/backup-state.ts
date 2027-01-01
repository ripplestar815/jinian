import type { BackupExtras, BackupSettings } from './backup.ts';
import {
  DEFAULT_BG_BLUR,
  DEFAULT_BG_VEIL,
  readBackground,
  restoreBackground,
} from './background.ts';
import type { BackgroundSettings } from './background.ts';
import { readCatCompanion, restoreCatCompanion } from './cat-companion.ts';
import {
  clampFocusDurations,
  parseFocusHistory,
  readFocusDurations,
  readFocusHistory,
  writeFocusDurations,
  writeFocusHistory,
} from './focus.ts';
import { readHeatmapSound, writeHeatmapSound } from './heatmap-prefs.ts';
import {
  parseCustomMelodies,
  readCustomMelodies,
  readUnlockedMelodies,
  writeCustomMelodies,
  writeUnlockedMelodies,
} from './melody.ts';
import { readNotifyPrefs, setNotifyEnabled, setNotifyTime } from './notify-prefs.ts';
import { readPreference, setThemePreference } from './theme.ts';
import type { ThemePreference } from './theme.ts';
import {
  readWhackBest,
  readWhackSettings,
  readWhackSound,
  writeWhackBest,
  writeWhackSettings,
  writeWhackSound,
} from './whack.ts';

export const BACKUP_APPLIED_EVENT = 'quick-do:backup-applied';

const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

/** 导出本机设置：主题与静态背景图（动态壁纸存在沙箱视频里，不包含） */
export function readBackupSettings(): BackupSettings {
  const background = readBackground();
  return {
    theme: readPreference(),
    background: {
      image: background.image,
      wide: background.wide,
      blur: background.blur,
      veil: background.veil,
    },
  };
}

/** 导出本机进度与偏好：专注、乐谱、打地鼠、小猫、通知、格子音效 */
export function readBackupExtras(): BackupExtras {
  const notify = readNotifyPrefs();
  return {
    focusHistory: readFocusHistory(),
    focusDurations: readFocusDurations(),
    melodyUnlocked: readUnlockedMelodies(),
    customMelodies: readCustomMelodies(),
    whackBest: readWhackBest(),
    whackSettings: readWhackSettings(),
    whackSound: readWhackSound(),
    catCompanion: readCatCompanion(),
    notifyEnabled: notify.enabled,
    notifyTime: notify.time,
    heatmapSound: readHeatmapSound(),
  };
}

/**
 * 把备份里的主题、背景与进度偏好写回本机。
 * 旧备份缺少的字段保持本机现状；旧备份明确带了 theme / background 时按备份恢复。
 * 返回未能恢复的警告（例如背景图超出本机存储配额），调用方负责提示。
 */
export function restoreBackupState(
  settings?: BackupSettings,
  extras?: BackupExtras,
): string[] {
  const warnings: string[] = [];
  const attempt = (label: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      warnings.push(e instanceof Error && e.message ? e.message : `${label}恢复失败`);
    }
  };

  if (settings?.theme && THEME_PREFERENCES.includes(settings.theme as ThemePreference)) {
    attempt('主题', () => setThemePreference(settings.theme as ThemePreference));
  }

  if (settings?.background !== undefined) {
    const background = settings.background;
    const next: BackgroundSettings =
      background === null
        ? { image: null, wide: null, blur: DEFAULT_BG_BLUR, veil: DEFAULT_BG_VEIL }
        : {
            image: background.image,
            wide: background.wide ?? null,
            blur: background.blur,
            veil: background.veil,
          };
    attempt('背景图', () => restoreBackground(next));
  }

  if (extras) {
    attempt('专注记录', () => {
      if (extras.focusHistory !== undefined) {
        writeFocusHistory(parseFocusHistory(JSON.stringify(extras.focusHistory)));
      }
      if (extras.focusDurations !== undefined) {
        writeFocusDurations(clampFocusDurations(extras.focusDurations));
      }
    });
    attempt('乐谱', () => {
      if (extras.melodyUnlocked !== undefined) {
        writeUnlockedMelodies(extras.melodyUnlocked);
      }
      if (extras.customMelodies !== undefined) {
        writeCustomMelodies(parseCustomMelodies(JSON.stringify(extras.customMelodies)));
      }
    });
    attempt('打地鼠记录', () => {
      if (extras.whackBest !== undefined) writeWhackBest(extras.whackBest);
      if (extras.whackSettings !== undefined) writeWhackSettings(extras.whackSettings);
      if (extras.whackSound !== undefined) writeWhackSound(extras.whackSound);
    });
    if (extras.catCompanion !== undefined) {
      // 备份只带了部分字段时（例如鸿蒙备份没有 lastFocusAt）与当前本机偏好合并，缺的字段保持本机现状
      attempt('小猫挂件', () =>
        restoreCatCompanion({ ...readCatCompanion(), ...extras.catCompanion }),
      );
    }
    attempt('提醒偏好', () => {
      if (extras.notifyEnabled !== undefined) setNotifyEnabled(extras.notifyEnabled);
      if (extras.notifyTime !== undefined) setNotifyTime(extras.notifyTime);
    });
    if (extras.heatmapSound !== undefined) {
      attempt('格子音效', () => writeHeatmapSound(Boolean(extras.heatmapSound)));
    }
  }

  if (typeof window !== 'undefined' && (settings !== undefined || extras !== undefined)) {
    window.dispatchEvent(new Event(BACKUP_APPLIED_EVENT));
  }
  return warnings;
}
