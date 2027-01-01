import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import {
  MAX_BG_BLUR,
  MAX_BG_VEIL,
  useBackground,
} from '../lib/background';
import { BackgroundCropper } from './BackgroundCropper';
import type { CropTarget } from './BackgroundCropper';
import { PrivacyPolicyText } from './PrivacyPolicyText';
import { useTheme } from '../lib/theme';
import type { ThemePreference } from '../lib/theme';
import { DB_VERSION } from '../lib/db';
import { notificationSettingsPath } from '../lib/device';
import {
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  useFontScale,
} from '../lib/font-scale';
import { CAT_PARTY_MILESTONE, useCatCompanion } from '../lib/cat-companion';
import { MomentsIcon } from './Icons';
import { ThemeToggle } from './ThemeToggle';
import { StickerSettings } from './StickerSettings';
import { platform } from '../lib/platform/env';
import {
  loadNativeMovingPhotos,
  openNativeNotificationSettings,
  pickNativeMovingPhoto,
} from '../lib/platform/native';
import type { DynamicWallpaperSet, DynamicWallpaperSlot } from '../lib/platform/native';
import { TimePicker } from './TimePicker';
import { CardBindPicker } from './CardBindPicker';
import { ThumbSlider } from './ThumbSlider';
import {
  MAX_DYNAMIC_BLUR,
  MAX_DYNAMIC_VEIL,
  applyDynamicTuning,
  applyDynamicWallpaper,
  isDynamicWallpaperActive,
  readDynamicTuning,
  removeDynamicWallpaper,
  supportsDynamicWallpaper,
  writeDynamicTuning,
} from '../lib/dynamic-bg';
import {
  MELODY_SONGS,
  createCustomMelodyId,
  lineFrequencies,
  lineHint,
  melodyHint,
  readCustomMelodies,
  readUnlockedMelodies,
  writeCustomMelodies,
} from '../lib/melody';
import { BACKUP_APPLIED_EVENT } from '../lib/backup-state';
import { describeLastBackupExport } from '../lib/backup-reminder';
import type { BackupReminderStatus } from '../lib/backup-reminder';
import { toISO } from '../lib/date';
import type { MelodySong } from '../lib/melody';
import { playHeatmapNote, unlockAudio } from '../lib/tone';
import {
  WHACK_LEVELS,
  WHACK_LURE_OPTIONS,
  readWhackSettings,
  writeWhackSettings,
} from '../lib/whack';
import type { WhackSettings } from '../lib/whack';
import {
  SETTINGS_TAB_JUMP_EVENT,
  SETTINGS_TABS,
  clearPendingSettingsTabJump,
  nextSettingsTabKey,
  parseSettingsTabJump,
  readPendingSettingsTabJump,
  readSavedSettingsTab,
  resolveInitialSettingsTab,
  writeSavedSettingsTab,
} from '../lib/settings-groups';
import type { SettingsGroupKey } from '../lib/settings-groups';

interface ReminderSyncView {
  published: number;
  confirmed: number;
  allowed: boolean;
  agentBlocked: boolean;
  local: number;
  error: string | null;
}

interface Props {
  counts: {
    schedules: number;
    anniversaries: number;
    moments: number;
    sections: number;
    entries: number;
  };
  trashCount: number;
  /** 上次完整导出时间与 30 天备份提醒状态 */
  backupReminder: BackupReminderStatus;
  onExport: () => void;
  onRestoreFiles: (files: File[]) => void | Promise<void>;
  onOpenTrash: () => void;
  /** 当前环境是否支持系统提醒（只有 App 里有） */
  reminderNative: boolean;
  reminders: ReminderSyncView | null;
  reminderPaused: boolean;
  /** 通知总开关（关闭后不登记任何提醒） */
  notifyEnabled: boolean;
  /** 默认提醒时间，只用于新建日程 */
  notifyTime: string;
  /** 本次计算出的提醒计划条数；读库失败或网页版为 null */
  plannedReminders: number | null;
  /** 当前环境是否支持桌面卡片（只有 App 里有） */
  widgetSupported: boolean;
  /** 已添加到桌面的纪念日卡片 */
  anniversaryCards: Array<{ formId: string; dimension: string; itemId: string }>;
  /** 可绑定的纪念日（已排序，置顶在最前） */
  anniversaryItems: Array<{ id: string; title: string }>;
  onBindAnniversaryCard: (formId: string, itemId: string) => void;
  /** 平板：横屏和竖屏各裁一张背景；手机仍是一张 */
  dualWallpaper: boolean;
  onChangeNotifyEnabled: (next: boolean) => void;
  onChangeNotifyTime: (time: string) => void;
  onRequestNotification: () => Promise<boolean>;
  onTestReminder: () => Promise<void>;
  /** 从乐谱列表点一首，跳到概览逐行演奏 */
  onPlayMelody: (songId: string) => void;
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

const MIDDLE_NOTES = [0, 1, 2, 3, 4, 5, 6];
const HIGH_NOTES = [7, 8, 9, 10];
const RECORDER_MAX_LINES = 8;
const RECORDER_MAX_NOTES_PER_LINE = 16;

export function SettingsView({
  counts,
  trashCount,
  backupReminder,
  onExport,
  onRestoreFiles,
  onOpenTrash,
  reminderNative,
  reminders,
  reminderPaused,
  notifyEnabled,
  notifyTime,
  plannedReminders,
  widgetSupported,
  anniversaryCards,
  anniversaryItems,
  onBindAnniversaryCard,
  dualWallpaper,
  onChangeNotifyEnabled,
  onChangeNotifyTime,
  onRequestNotification,
  onTestReminder,
  onPlayMelody,
}: Props) {
  const { preference, setPreference } = useTheme();
  const { scale: fontScale, setScale: setFontScale } = useFontScale();
  const catCompanion = useCatCompanion();
  const { image, wide, blur, veil, chooseImage, chooseTall, chooseWide, removeImage, setBlur, setVeil } =
    useBackground();
  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const restoreRef = useRef<HTMLInputElement | null>(null);
  /** 这次要换的是横屏还是竖屏背景 */
  const [bgTarget, setBgTarget] = useState<CropTarget>('tall');
  const bgTargetRef = useRef<CropTarget>('tall');
  /** 选完图先进裁剪界面（object URL），确认后才写进背景 */
  const [bgCropSrc, setBgCropSrc] = useState<string | null>(null);
  const [bgError, setBgError] = useState<string | null>(null);
  const [dynamicOn, setDynamicOn] = useState(() => isDynamicWallpaperActive());
  /** 背景区里的两个子页：静态图片 / 动态照片 */
  const [bgTab, setBgTab] = useState<'image' | 'dynamic'>(() =>
    isDynamicWallpaperActive() ? 'dynamic' : 'image',
  );
  const [dynamicSet, setDynamicSet] = useState<DynamicWallpaperSet | null>(null);
  const [dynamicTuning, setDynamicTuning] = useState(() => readDynamicTuning());
  const [dynamicBusy, setDynamicBusy] = useState(false);
  const [dynamicError, setDynamicError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderOk, setReminderOk] = useState<string | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const tabsStripRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<SettingsGroupKey, HTMLButtonElement | null>>>({});
  /** 标签切换：默认停在「提醒与备份」，记忆上次选中标签；外部深链优先切到目标标签 */
  const [activeTab, setActiveTab] = useState<SettingsGroupKey>(() => {
    const jump = readPendingSettingsTabJump();
    return resolveInitialSettingsTab(readSavedSettingsTab(), jump?.group);
  });
  const [pendingScroll, setPendingScroll] = useState<{ id: string; delayMs: number } | null>(() => {
    const jump = readPendingSettingsTabJump();
    return jump && jump.targetId ? { id: jump.targetId, delayMs: jump.delayMs } : null;
  });

  const selectTab = useCallback((key: SettingsGroupKey) => {
    setActiveTab(key);
    writeSavedSettingsTab(key);
    // 手动切换标签回到当前标签内容顶部（原 .main 滚动容器）
    const scroller = tabsStripRef.current?.closest('.main');
    if (scroller) (scroller as HTMLElement).scrollTop = 0;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onJump = (event: Event) => {
      const jump = parseSettingsTabJump((event as CustomEvent<unknown>).detail);
      if (!jump) return;
      setActiveTab(jump.group);
      writeSavedSettingsTab(jump.group);
      if (jump.targetId) {
        setPendingScroll({ id: jump.targetId, delayMs: jump.delayMs });
      } else {
        const scroller = tabsStripRef.current?.closest('.main');
        if (scroller) (scroller as HTMLElement).scrollTop = 0;
      }
      clearPendingSettingsTabJump();
    };
    window.addEventListener(SETTINGS_TAB_JUMP_EVENT, onJump);
    return () => {
      window.removeEventListener(SETTINGS_TAB_JUMP_EVENT, onJump);
      clearPendingSettingsTabJump();
    };
  }, []);

  // 等目标标签面板挂载后再滚动定位，CSS scroll-margin-top 会给吸顶标签栏让位
  useEffect(() => {
    if (!pendingScroll) return undefined;
    const { id, delayMs } = pendingScroll;
    const runScroll = () => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ block: 'start' });
    };
    const raf = window.requestAnimationFrame(runScroll);
    const timer = window.setTimeout(() => {
      runScroll();
      clearPendingSettingsTabJump();
      setPendingScroll(null);
    }, Math.max(120, delayMs + 80));
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [activeTab, pendingScroll]);

  // 窄屏下确保选中的标签在横向滚动条里可见（只调横向 scrollLeft，不动纵向位置）
  useEffect(() => {
    const keepVisible = () => {
      const strip = tabsStripRef.current;
      const btn = tabButtonRefs.current[activeTab];
      if (!strip || !btn) return;
      const btnLeft = btn.offsetLeft;
      const btnRight = btnLeft + btn.offsetWidth;
      if (btnLeft < strip.scrollLeft) strip.scrollLeft = Math.max(0, btnLeft - 6);
      else if (btnRight > strip.scrollLeft + strip.clientWidth) {
        strip.scrollLeft = btnRight - strip.clientWidth + 6;
      }
    };
    keepVisible();
    window.addEventListener('resize', keepVisible);
    if (document.fonts?.ready) {
      document.fonts.ready.then(keepVisible).catch(() => {});
    }
    return () => window.removeEventListener('resize', keepVisible);
  }, [activeTab]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, key: SettingsGroupKey) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = nextSettingsTabKey(key, event.key === 'ArrowRight' ? 1 : -1);
    selectTab(next);
    tabButtonRefs.current[next]?.focus();
  }
  const [melodyOpen, setMelodyOpen] = useState(false);
  const [unlockedMelodies, setUnlockedMelodies] = useState<string[]>(readUnlockedMelodies);
  const [whackSettings, setWhackSettings] = useState<WhackSettings>(() => readWhackSettings());
  const [customMelodies, setCustomMelodies] = useState<MelodySong[]>(() => readCustomMelodies());
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftLines, setDraftLines] = useState<number[][]>([[]]);
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const [deleteMelodyId, setDeleteMelodyId] = useState<string | null>(null);
  const recorderTimersRef = useRef<number[]>([]);
  const unlockedSongs = MELODY_SONGS.filter((song) => unlockedMelodies.includes(song.id));
  const whackLevel = WHACK_LEVELS.find((level) => level.id === whackSettings.level) ?? WHACK_LEVELS[1];
  const hasBackupData =
    counts.schedules + counts.anniversaries + counts.moments + counts.sections + counts.entries > 0;
  const lastExportLabel = describeLastBackupExport(backupReminder, toISO(new Date()));

  function changeWhackSettings(next: WhackSettings) {
    setWhackSettings(writeWhackSettings(next));
  }

  function appendDraftNote(degree: number) {
    setRecorderError(null);
    unlockAudio();
    playHeatmapNote(lineFrequencies([degree])[0], 0);
    const currentLine = draftLines[draftLines.length - 1] ?? [];
    if (currentLine.length >= RECORDER_MAX_NOTES_PER_LINE) {
      setRecorderError(`一行最多记 ${RECORDER_MAX_NOTES_PER_LINE} 个音，先换行再继续`);
      return;
    }
    setDraftLines((current) => {
      const lines = current.length > 0 ? current.map((line) => [...line]) : [[]];
      if (lines[lines.length - 1].length >= RECORDER_MAX_NOTES_PER_LINE) return current;
      lines[lines.length - 1].push(degree);
      return lines;
    });
  }

  function startNewDraftLine() {
    if (draftLines.length >= RECORDER_MAX_LINES) {
      setRecorderError(`最多记 ${RECORDER_MAX_LINES} 行`);
      return;
    }
    if ((draftLines[draftLines.length - 1]?.length ?? 0) === 0) {
      setRecorderError('先往当前行记几个音，再换行');
      return;
    }
    setRecorderError(null);
    setDraftLines((current) => [...current, []]);
  }

  function backspaceDraftNote() {
    setRecorderError(null);
    setDraftLines((current) => {
      const lines = current.map((line) => [...line]);
      while (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
      if (lines[lines.length - 1].length === 0) return [[]];
      lines[lines.length - 1].pop();
      if (lines[lines.length - 1].length === 0 && lines.length > 1) lines.pop();
      return lines.length > 0 ? lines : [[]];
    });
  }

  function clearDraftNotes() {
    setDraftLines([[]]);
    setRecorderError(null);
  }

  function previewDraft() {
    const lines = draftLines.filter((line) => line.length > 0);
    if (lines.length === 0) {
      setRecorderError('先点几个音符再试听');
      return;
    }
    setRecorderError(null);
    recorderTimersRef.current.forEach((id) => window.clearTimeout(id));
    recorderTimersRef.current = [];
    unlockAudio();
    let delay = 0;
    for (const line of lines) {
      for (const frequency of lineFrequencies(line)) {
        const at = delay;
        const timer = window.setTimeout(
          () => playHeatmapNote(frequency, at % 2 === 0 ? -0.08 : 0.08),
          at,
        );
        recorderTimersRef.current.push(timer);
        delay += 170;
      }
      delay += 140;
    }
  }

  function saveDraftMelody() {
    const lines = draftLines.filter((line) => line.length > 0);
    if (lines.length === 0) {
      setRecorderError('至少记录一个音符再保存');
      return;
    }
    if (customMelodies.length >= 40) {
      setRecorderError('乐谱集最多保存 40 首自建乐谱');
      return;
    }
    const title = draftTitle.trim().slice(0, 24) || '我的乐谱';
    const song: MelodySong = { id: createCustomMelodyId(), title, lines };
    const next = [...customMelodies, song];
    writeCustomMelodies(next);
    setCustomMelodies(next);
    setDraftTitle('');
    setDraftLines([[]]);
    setRecorderError(null);
    setRecorderOpen(false);
    setMelodyOpen(true);
  }

  function removeCustomMelody(id: string) {
    const next = customMelodies.filter((song) => song.id !== id);
    writeCustomMelodies(next);
    setCustomMelodies(next);
    setDeleteMelodyId(null);
  }

  // 裁剪用的 object URL 在离开页面时要释放
  const cropSrcRef = useRef<string | null>(null);
  useEffect(() => {
    cropSrcRef.current = bgCropSrc;
  }, [bgCropSrc]);
  useEffect(
    () => () => {
      if (cropSrcRef.current) URL.revokeObjectURL(cropSrcRef.current);
      recorderTimersRef.current.forEach((id) => window.clearTimeout(id));
      recorderTimersRef.current = [];
    },
    [],
  );

  // 从备份恢复后刷新设置页里的乐谱与打地鼠配置
  useEffect(() => {
    const sync = () => {
      setUnlockedMelodies(readUnlockedMelodies());
      setCustomMelodies(readCustomMelodies());
      setWhackSettings(readWhackSettings());
    };
    window.addEventListener(BACKUP_APPLIED_EVENT, sync);
    return () => window.removeEventListener(BACKUP_APPLIED_EVENT, sync);
  }, []);

  // 启动时的动态壁纸恢复是异步的，设置页可能先挂载；跟着状态事件同步
  useEffect(() => {
    let alive = true;
    const sync = () => {
      setDynamicOn(isDynamicWallpaperActive());
      if (!supportsDynamicWallpaper()) return;
      loadNativeMovingPhotos()
        .then((set) => {
          if (alive) setDynamicSet(set);
        })
        .catch(() => {});
    };
    sync();
    window.addEventListener('quick-do:dynamic-bg', sync);
    return () => {
      alive = false;
      window.removeEventListener('quick-do:dynamic-bg', sync);
    };
  }, []);
  /** 连点版本号 7 次才露出调试用的「发测试提醒」，正常界面/截图里看不到 */
  const versionTaps = useRef(0);
  const [debugMode, setDebugMode] = useState(false);

  function handleVersionTap() {
    if (debugMode) return;
    versionTaps.current += 1;
    if (versionTaps.current >= 7) {
      versionTaps.current = 0;
      setDebugMode(true);
    }
  }

  async function handleRequestNotification() {
    setReminderBusy(true);
    setReminderError(null);
    setReminderOk(null);
    try {
      const allowed = await onRequestNotification();
      if (allowed) setReminderOk('通知权限已开启');
      else setReminderError(`系统里没打开通知权限，去「${notificationSettingsPath()}」手动打开`);
    } catch (e) {
      setReminderError(e instanceof Error ? e.message : '申请通知权限失败');
    } finally {
      setReminderBusy(false);
    }
  }

  async function handleTestReminder() {
    setReminderBusy(true);
    setReminderError(null);
    setReminderOk(null);
    try {
      await onTestReminder();
      setReminderOk('测试提醒已排队，约 1 分钟后弹出（可先熄屏试试）');
    } catch (e) {
      setReminderError(e instanceof Error ? e.message : '测试提醒发送失败');
    } finally {
      setReminderBusy(false);
    }
  }

  /** 跳到系统里本应用的通知设置，手动开通知 / 检查后台与闹钟权限 */
  async function handleOpenNotificationSettings() {
    setReminderError(null);
    setReminderOk(null);
    try {
      await openNativeNotificationSettings();
    } catch (e) {
      setReminderError(e instanceof Error ? e.message : '打开系统设置失败');
    }
  }

  async function handleRestoreFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setRestoreError(null);
    try {
      await onRestoreFiles(files);
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : '读取备份文件失败');
    }
  }

  /** 选完图先进裁剪界面，确认后才写进背景 */
  function handleBackgroundFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBgError(null);
    if (file.type && !file.type.startsWith('image/')) {
      setBgError('请选择图片文件');
      return;
    }
    closeCrop();
    setBgCropSrc(URL.createObjectURL(file));
  }

  /** 先记住这次点的是横屏还是竖屏，再打开系统选图 */
  function pickBackground(target: CropTarget) {
    bgTargetRef.current = target;
    setBgTarget(target);
    bgFileRef.current?.click();
  }

  function closeCrop() {
    setBgCropSrc((current) => {
      if (current) URL.revokeObjectURL(current);
      return null;
    });
  }

  /** 裁剪界面确认：写存储可能因为配额失败，会从裁剪界面降档重试一次 */
  async function saveCrop(dataUrl: string) {
    if (!dualWallpaper) chooseImage(dataUrl);
    else if (bgTargetRef.current === 'wide') chooseWide(dataUrl);
    else chooseTall(dataUrl);
    closeCrop();
  }

  function resetBackground() {
    try {
      removeImage();
      setBgError(null);
    } catch (e) {
      setBgError(e instanceof Error ? e.message : '恢复默认背景失败');
    }
  }

  async function handlePickDynamic(slot: DynamicWallpaperSlot) {
    if (dynamicBusy) return;
    setDynamicBusy(true);
    setDynamicError(null);
    try {
      const set = await pickNativeMovingPhoto(slot);
      if (!set) return;
      await applyDynamicWallpaper(set);
      setDynamicSet(set);
      setDynamicOn(true);
    } catch (e) {
      setDynamicOn(isDynamicWallpaperActive());
      setDynamicError(e instanceof Error ? e.message : '读取动态照片失败，请重试');
    } finally {
      setDynamicBusy(false);
    }
  }

  async function handleRemoveDynamic() {
    if (dynamicBusy) return;
    setDynamicBusy(true);
    setDynamicError(null);
    try {
      await removeDynamicWallpaper(true);
      setDynamicSet(null);
      setDynamicOn(false);
    } catch (e) {
      setDynamicError(e instanceof Error ? e.message : '移除动态壁纸失败');
    } finally {
      setDynamicBusy(false);
    }
  }

  function updateDynamicTuning(patch: Partial<typeof dynamicTuning>) {
    setDynamicTuning((current) => ({
      blur: Math.min(
        MAX_DYNAMIC_BLUR,
        Math.max(0, Math.round(patch.blur ?? current.blur)),
      ),
      veil: Math.min(
        MAX_DYNAMIC_VEIL,
        Math.max(0, Math.round(patch.veil ?? current.veil)),
      ),
    }));
  }

  useEffect(() => {
    writeDynamicTuning(dynamicTuning);
    applyDynamicTuning(dynamicTuning);
  }, [dynamicTuning]);

  function changeDynamicBlur(value: number) {
    updateDynamicTuning({ blur: value });
  }

  function changeDynamicVeil(value: number) {
    updateDynamicTuning({ veil: value });
  }

  return (
    <>
      <header className="head">
        <div className="head-top">
          <span className="kicker">设置 · Settings</span>
          <div className="head-tools">
            <ThemeToggle />
          </div>
        </div>
        <h1 className="head-title">设置</h1>
        <div className="head-rule" />
      </header>

      <div
        ref={tabsStripRef}
        className="settings-tabs"
        role="tablist"
        aria-label="设置分类"
      >
        {SETTINGS_TABS.map((tab) => (
          <button
            key={tab.key}
            ref={(el) => {
              tabButtonRefs.current[tab.key] = el;
            }}
            type="button"
            id={`settings-tab-${tab.key}`}
            role="tab"
            aria-selected={activeTab === tab.key}
            aria-controls={`settings-panel-${tab.key}`}
            tabIndex={activeTab === tab.key ? 0 : -1}
            className={`settings-tab${activeTab === tab.key ? ' active' : ''}`}
            onClick={() => selectTab(tab.key)}
            onKeyDown={(event) => handleTabKeyDown(event, tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'remind' ? (
        <div
          className="settings-tabpanel"
          id="settings-panel-remind"
          role="tabpanel"
          aria-labelledby="settings-tab-remind"
        >
          <section className="zone">
            <div className="zone-head">
              <span className="zone-name">提醒</span>
              <span className="zone-note">{reminderNative ? '系统通知' : '仅 App 内'}</span>
            </div>
            <div className="settings-block">
              {reminderNative ? (
                <>
                  <div className="settings-row">
                    <span>通知</span>
                    <span className="settings-value">{notifyEnabled ? '开启' : '关闭'}</span>
                  </div>
                  <div className="settings-chips" role="group" aria-label="通知总开关">
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={notifyEnabled}
                      onClick={() => onChangeNotifyEnabled(true)}
                    >
                      开启
                    </button>
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={!notifyEnabled}
                      onClick={() => onChangeNotifyEnabled(false)}
                    >
                      关闭
                    </button>
                  </div>
                  {notifyEnabled ? (
                    <>
                      <div className="settings-row">
                        <span>默认提醒时间</span>
                        <span className="settings-value">{notifyTime}</span>
                      </div>
                      <div className="inline-date">
                        <TimePicker value={notifyTime} onChange={onChangeNotifyTime} />
                      </div>
                      <p className="settings-hint">
                        只影响新建日程和备份提醒；已有日程保留各自时间。
                      </p>
                    </>
                  ) : (
                    <p className="settings-hint">
                      所有系统提醒已关闭，新建日程也不会默认开启提醒。
                    </p>
                  )}
                  <div className="settings-row">
                    <span>已登记提醒</span>
                    <span className="settings-value">
                      {reminderPaused
                        ? '数据读取失败，已暂停同步'
                        : reminders === null
                          ? '同步中…'
                          : reminders.error && reminders.confirmed === 0 && !reminders.agentBlocked
                            ? '同步失败'
                            : `已登记 ${reminders.confirmed} 条${reminders.agentBlocked ? '（系统定时）' : ''}`}
                    </span>
                  </div>
                  {notifyEnabled &&
                  reminders &&
                  plannedReminders !== null &&
                  reminders.confirmed < plannedReminders ? (
                    <p className="settings-hint">
                      本次计划 {plannedReminders} 条，已确认 {reminders.confirmed} 条，未确认的不会生效。
                      {reminders.agentBlocked
                        ? '系统定时通知仅覆盖未来 24 小时，更远的会在下次打开时补排。'
                        : '请检查通知权限或系统提醒名额。'}
                    </p>
                  ) : null}
                  <div className="settings-row">
                    <span>通知权限</span>
                    <span className="settings-value">
                      {reminders === null ? '—' : reminders.allowed ? '已开启' : '未开启'}
                    </span>
                  </div>
                  <div className="settings-actions">
                    {notifyEnabled && reminders && !reminders.allowed ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={reminderBusy}
                        onClick={() => void handleRequestNotification()}
                      >
                        开启通知
                      </button>
                    ) : null}
                    {platform !== 'web' && reminders && !reminders.allowed ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={reminderBusy}
                        onClick={() => void handleOpenNotificationSettings()}
                      >
                        去系统设置检查通知权限
                      </button>
                    ) : null}
                    {debugMode ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={reminderBusy}
                        onClick={() => void handleTestReminder()}
                      >
                        {reminderBusy ? '处理中…' : '发测试提醒'}
                      </button>
                    ) : null}
                  </div>
                  {reminderError ? (
                    <p className="err" role="alert">
                      {reminderError}
                    </p>
                  ) : null}
                  {reminders?.agentBlocked ? (
                    <p className="settings-hint">
                      后台代理提醒未开通，现用<strong>系统定时通知</strong>：仅覆盖未来 24 小时，打开 App 时会自动补排。
                    </p>
                  ) : null}
                  {reminders?.error && !reminders.agentBlocked ? (
                    <p className="err" role="alert">
                      提醒登记失败：{reminders.error}
                    </p>
                  ) : null}
                  {reminderOk ? <p className="settings-hint">{reminderOk}</p> : null}
                  <p className="settings-hint">日程变动、跨日或回到前台时自动重排。</p>
                </>
              ) : (
                <p className="settings-hint">
                  网页版没有系统通知。
                </p>
              )}
            </div>
          </section>

          <section className="zone" id="settings-backup">
            <div className="zone-head">
              <span className="zone-name">数据</span>
              <span className="zone-note">只保存在本机</span>
            </div>
            <div className="settings-block">
              <div className="settings-row">
                <span>日程</span>
                <span className="settings-value">{counts.schedules} 条</span>
              </div>
              <div className="settings-row">
                <span>纪念日</span>
                <span className="settings-value">{counts.anniversaries} 条</span>
              </div>
              <div className="settings-row">
                <span>随感</span>
                <span className="settings-value">{counts.moments} 张</span>
              </div>
              <div className="settings-row">
                <span>记录分区</span>
                <span className="settings-value">{counts.sections} 个</span>
              </div>
              <div className="settings-row">
                <span>记录</span>
                <span className="settings-value">{counts.entries} 条</span>
              </div>
              <div className="settings-row">
                <span>上次完整导出</span>
                <span className="settings-value">{lastExportLabel}</span>
              </div>
              <button type="button" className="btn-ghost" onClick={onExport}>
                导出备份
              </button>
              {backupReminder.overdue && hasBackupData ? (
                <p className="settings-hint backup-nudge" role="status">
                  {backupReminder.neverExported
                    ? '还没有备份，数据只在本机，建议导出一份。'
                    : `距上次完整导出已 ${backupReminder.daysSince} 天，建议再备份一次。`}
                </p>
              ) : null}
              <div className="settings-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => restoreRef.current?.click()}
                >
                  从备份恢复
                </button>
                <button type="button" className="btn-ghost" onClick={onOpenTrash}>
                  回收站（{trashCount}）
                </button>
              </div>
              <input
                ref={restoreRef}
                type="file"
                accept="application/json,.json"
                multiple
                hidden
                onChange={handleRestoreFiles}
              />
              {restoreError ? (
                <p className="err" role="alert">
                  {restoreError}
                </p>
              ) : null}
              <p className="settings-hint">
                备份包含日程、纪念日、随感、记录、贴纸和主要偏好设置；按年份分文件，恢复时一次勾选全部。超过 30 天未导出会提醒
                {reminderNative ? '；开启通知后还会收到系统提醒' : ''}。
              </p>
            </div>
          </section>

          <section className="zone">
            <div className="zone-head">
              <span className="zone-name">关于</span>
              <span className="zone-note">记念</span>
            </div>
            <div className="settings-block">
              <div
                className="settings-row settings-row-tap"
                role="button"
                tabIndex={0}
                aria-label="版本号"
                onClick={handleVersionTap}
              >
                <span>版本</span>
                <span className="settings-value">{__APP_VERSION__} · 单机版</span>
              </div>
              <div className="settings-row">
                <span>存储</span>
                <span className="settings-value">IndexedDB · schema v{DB_VERSION}</span>
              </div>
              <div className="settings-row">
                <span>同步</span>
                <span className="settings-value">单机 · 不联网</span>
              </div>
              <div className="settings-row">
                <span>沉浸语录字体</span>
                <span className="settings-value">霞鹜文楷 Lite · OFL</span>
              </div>
              <button
                type="button"
                className="btn-ghost"
                aria-expanded={policyOpen}
                onClick={() => setPolicyOpen((open) => !open)}
              >
                {policyOpen ? '收起隐私政策' : '隐私政策'}
              </button>
              {policyOpen ? (
                <div className="policy-box">
                  <PrivacyPolicyText />
                </div>
              ) : null}
              <p className="settings-hint">
                数据只在本机，换机前请先导出备份。
              </p>
              {debugMode ? (
                <p className="settings-hint">调试入口已开启（重新打开应用后隐藏）。</p>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === 'personal' ? (
        <div
          className="settings-tabpanel"
          id="settings-panel-personal"
          role="tabpanel"
          aria-labelledby="settings-tab-personal"
        >
          <section className="zone">
            <div className="zone-head">
              <span className="zone-name">外观</span>
              <span className="zone-note">主题 · 背景</span>
            </div>
            <div className="settings-block">
              <div className="settings-chips" role="group" aria-label="主题">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="chip"
                    aria-pressed={preference === option.value}
                    onClick={() => setPreference(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="settings-hint">
                手动选择后不再跟随系统。
              </p>
              <div className="settings-font" role="group" aria-label="字体大小">
                <button
                  type="button"
                  className="font-step"
                  aria-label="缩小字体"
                  onClick={() => setFontScale(fontScale - FONT_SCALE_STEP)}
                >
                  A-
                </button>
                <ThumbSlider
                  ariaLabel="字体大小比例"
                  valueText={`${Math.round(fontScale * 100)}%`}
                  min={FONT_SCALE_MIN}
                  max={FONT_SCALE_MAX}
                  step={FONT_SCALE_STEP}
                  value={fontScale}
                  onChange={setFontScale}
                />
                <button
                  type="button"
                  className="font-step"
                  aria-label="放大字体"
                  onClick={() => setFontScale(fontScale + FONT_SCALE_STEP)}
                >
                  A+
                </button>
                <span className="font-pct">{Math.round(fontScale * 100)}%</span>
                <button type="button" className="btn-plain font-reset" onClick={() => setFontScale(1)}>
                  重置
                </button>
              </div>
              <p className="font-preview">示例：这句话会随字号一起放大或缩小。</p>
              <p className="settings-hint">拖动即时生效，重启后保持；底部导航与小图标不跟随。</p>
              <div className="settings-row">
                <span>小猫专注挂件</span>
                <span className="settings-value">
                  {catCompanion.enabled ? '显示' : '已隐藏'} · 已专注 {catCompanion.focusCount} 次
                  {catCompanion.unlockedAccessories.includes('party') ? ' · 派对配饰已解锁' : ''}
                </span>
              </div>
              <div className="settings-chips" role="group" aria-label="小猫专注挂件显示开关">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={catCompanion.enabled}
                  onClick={() => catCompanion.setEnabled(true)}
                >
                  显示
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-pressed={!catCompanion.enabled}
                  onClick={() => catCompanion.setEnabled(false)}
                >
                  隐藏
                </button>
              </div>
              <div className="settings-row">
                <span>小猫互动音效</span>
                <span className="settings-value">
                  {catCompanion.catSoundEnabled ? '开启' : '已关闭'}
                </span>
              </div>
              <div className="settings-chips" role="group" aria-label="小猫互动音效开关">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={catCompanion.catSoundEnabled}
                  onClick={() => catCompanion.setSoundEnabled(true)}
                >
                  开启
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-pressed={!catCompanion.catSoundEnabled}
                  onClick={() => catCompanion.setSoundEnabled(false)}
                >
                  关闭
                </button>
              </div>
              <p className="settings-hint">
                按住小猫拖到任意位置，松手自动吸附左 / 右 / 底边（底部会自动趴回底边），避开右上角深浅色开关；轻点摸摸、连点两下进专注，长按可开始专注、放松一下、开关音效或暂时隐藏。累计完成{' '}
                {CAT_PARTY_MILESTONE} 次专注解锁派对配饰。
              </p>
            </div>
            <div className="settings-subhead">
              <span>背景</span>
              <span className="settings-subhead-note">
                {dynamicOn ? '动态照片' : image || wide ? '自定义图片' : '默认点阵纸'}
              </span>
            </div>
            <div className="settings-block">
              {supportsDynamicWallpaper() ? (
                <div className="settings-chips" role="tablist" aria-label="背景类型">
                  <button
                    type="button"
                    className="chip"
                    role="tab"
                    aria-selected={bgTab === 'image'}
                    aria-pressed={bgTab === 'image'}
                    onClick={() => setBgTab('image')}
                  >
                    图片
                  </button>
                  <button
                    type="button"
                    className="chip"
                    role="tab"
                    aria-selected={bgTab === 'dynamic'}
                    aria-pressed={bgTab === 'dynamic'}
                    onClick={() => setBgTab('dynamic')}
                  >
                    动态照片
                  </button>
                </div>
              ) : null}

              {!supportsDynamicWallpaper() || bgTab === 'image' ? (
                <>
                  {dynamicOn ? (
                    <p className="settings-hint">
                      正在使用动态照片，会覆盖静态背景。
                    </p>
                  ) : null}
                  {dualWallpaper ? (
                    <>
                      <div className="bg-slots">
                        <section className="bg-slot">
                          <div className="bg-slot-head">
                            <span className="bg-slot-name">横屏</span>
                            <button
                              type="button"
                              className="chip"
                              onClick={() => pickBackground('wide')}
                            >
                              {wide ? '更换' : '选择图片'}
                            </button>
                          </div>
                          {wide ? (
                            <div className="bg-preview bg-preview-wide">
                              <img src={wide} alt="横屏背景预览" />
                              <span className="bg-preview-veil" aria-hidden="true" />
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="bg-slot-empty"
                              onClick={() => pickBackground('wide')}
                            >
                              未设置
                            </button>
                          )}
                          {!wide && image ? <p className="settings-hint">暂用竖屏那张</p> : null}
                        </section>

                        <section className="bg-slot">
                          <div className="bg-slot-head">
                            <span className="bg-slot-name">竖屏</span>
                            <button
                              type="button"
                              className="chip"
                              onClick={() => pickBackground('tall')}
                            >
                              {image ? '更换' : '选择图片'}
                            </button>
                          </div>
                          {image ? (
                            <div className="bg-preview bg-preview-tall">
                              <img src={image} alt="竖屏背景预览" />
                              <span className="bg-preview-veil" aria-hidden="true" />
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="bg-slot-empty"
                              onClick={() => pickBackground('tall')}
                            >
                              未设置
                            </button>
                          )}
                          {!image && wide ? <p className="settings-hint">暂用横屏那张</p> : null}
                        </section>
                      </div>

                      {image || wide ? (
                        <>
                          <div className="settings-slider">
                            <span>
                              虚化 <b>{blur}px</b>
                            </span>
                            <ThumbSlider
                              ariaLabel="虚化"
                              valueText={`${blur}px`}
                              min={0}
                              max={MAX_BG_BLUR}
                              step={1}
                              value={blur}
                              onChange={setBlur}
                            />
                          </div>
                          <div className="settings-slider">
                            <span>
                              遮罩 <b>{veil}%</b>
                            </span>
                            <ThumbSlider
                              ariaLabel="遮罩"
                              valueText={`${veil}%`}
                              min={0}
                              max={MAX_BG_VEIL}
                              step={2}
                              value={veil}
                              onChange={setVeil}
                            />
                          </div>
                          <div className="settings-actions">
                            <button type="button" className="chip bg-reset" onClick={resetBackground}>
                              恢复默认
                            </button>
                          </div>
                          <p className="settings-hint">横竖屏可各设一张，随备份保存。</p>
                        </>
                      ) : (
                        <p className="settings-hint">不选时使用默认点阵纸。</p>
                      )}
                    </>
                  ) : image ? (
                    <>
                      <div className="bg-preview">
                        <img src={image} alt="当前背景预览" />
                        <span className="bg-preview-veil" aria-hidden="true" />
                      </div>
                      <div className="settings-actions">
                        <button type="button" className="chip" onClick={() => pickBackground('tall')}>
                          更换图片
                        </button>
                        <button type="button" className="chip bg-reset" onClick={resetBackground}>
                          恢复默认
                        </button>
                      </div>
                      <div className="settings-slider">
                        <span>
                          虚化 <b>{blur}px</b>
                        </span>
                        <ThumbSlider
                          ariaLabel="虚化"
                          valueText={`${blur}px`}
                          min={0}
                          max={MAX_BG_BLUR}
                          step={1}
                          value={blur}
                          onChange={setBlur}
                        />
                      </div>
                      <div className="settings-slider">
                        <span>
                          遮罩 <b>{veil}%</b>
                        </span>
                        <ThumbSlider
                          ariaLabel="遮罩"
                          valueText={`${veil}%`}
                          min={0}
                          max={MAX_BG_VEIL}
                          step={2}
                          value={veil}
                          onChange={setVeil}
                        />
                      </div>
                      <p className="settings-hint">图片随备份保存；不选时使用默认点阵纸。</p>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="photo-pick bg-pick"
                        onClick={() => pickBackground('tall')}
                      >
                        <MomentsIcon className="photo-pick-icon" />
                        <span>从相册选择背景图</span>
                      </button>
                      <p className="settings-hint">不选时使用默认点阵纸。</p>
                    </>
                  )}
                  <input
                    ref={bgFileRef}
                    className="bg-file-input"
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={handleBackgroundFile}
                  />
                  {bgError ? (
                    <p className="err" role="alert">
                      {bgError}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <p className="settings-hint">
                    取动态照片中的视频静音循环，默认不虚化，耗电略高。
                  </p>
                  {dualWallpaper ? (
                    <div className="bg-slots">
                      {(['wide', 'tall'] as DynamicWallpaperSlot[]).map((slot) => {
                        const media = dynamicSet?.[slot] ?? null;
                        const name = slot === 'wide' ? '横屏' : '竖屏';
                        return (
                          <section className="bg-slot" key={slot}>
                            <div className="bg-slot-head">
                              <span className="bg-slot-name">{name}</span>
                              <button
                                type="button"
                                className="chip"
                                onClick={() => handlePickDynamic(slot)}
                                disabled={dynamicBusy}
                              >
                                {media ? '更换' : '选择动态照片'}
                              </button>
                            </div>
                            {media ? (
                              <div
                                className={`bg-preview ${slot === 'wide' ? 'bg-preview-wide' : 'bg-preview-tall'}`}
                              >
                                {media.coverUrl ? (
                                  <img src={media.coverUrl} alt={`${name}动态壁纸封面`} />
                                ) : (
                                  <video src={media.videoUrl} muted playsInline preload="metadata" />
                                )}
                                <span className="bg-preview-veil" aria-hidden="true" />
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="bg-slot-empty"
                                onClick={() => handlePickDynamic(slot)}
                                disabled={dynamicBusy}
                              >
                                未设置
                              </button>
                            )}
                            {!media && slot === 'wide' && dynamicSet?.tall ? (
                              <p className="settings-hint">暂用竖屏那段</p>
                            ) : null}
                          </section>
                        );
                      })}
                    </div>
                  ) : dynamicSet?.tall ? (
                    <>
                      <div className="bg-preview">
                        {dynamicSet.tall.coverUrl ? (
                          <img src={dynamicSet.tall.coverUrl} alt="当前动态壁纸封面" />
                        ) : (
                          <video src={dynamicSet.tall.videoUrl} muted playsInline preload="metadata" />
                        )}
                        <span className="bg-preview-veil" aria-hidden="true" />
                      </div>
                      <div className="settings-actions">
                        <button
                          type="button"
                          className="chip"
                          onClick={() => handlePickDynamic('tall')}
                          disabled={dynamicBusy}
                        >
                          更换动态照片
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="photo-pick bg-pick"
                      onClick={() => handlePickDynamic('tall')}
                      disabled={dynamicBusy}
                    >
                      <MomentsIcon className="photo-pick-icon" />
                      <span>{dynamicBusy ? '处理中…' : '选择动态照片'}</span>
                    </button>
                  )}
                  {dynamicOn ? (
                    <div className="settings-actions">
                      <button
                        type="button"
                        className="chip bg-reset"
                        onClick={handleRemoveDynamic}
                        disabled={dynamicBusy}
                      >
                        移除动态壁纸
                      </button>
                    </div>
                  ) : null}
                  {dynamicOn ? (
                    <>
                      <div className="settings-slider">
                        <span>
                          动态虚化 <b>{dynamicTuning.blur}px</b>
                        </span>
                        <ThumbSlider
                          ariaLabel="动态虚化"
                          valueText={`${dynamicTuning.blur}px`}
                          min={0}
                          max={MAX_DYNAMIC_BLUR}
                          step={1}
                          value={dynamicTuning.blur}
                          onChange={changeDynamicBlur}
                        />
                      </div>
                      <div className="settings-slider">
                        <span>
                          动态遮罩 <b>{dynamicTuning.veil}%</b>
                        </span>
                        <ThumbSlider
                          ariaLabel="动态遮罩"
                          valueText={`${dynamicTuning.veil}%`}
                          min={0}
                          max={MAX_DYNAMIC_VEIL}
                          step={2}
                          value={dynamicTuning.veil}
                          onChange={changeDynamicVeil}
                        />
                      </div>
                      <p className="settings-hint">
                        会覆盖静态背景；虚化越高越耗电。
                      </p>
                    </>
                  ) : null}
                  {dynamicError ? (
                    <p className="err" role="alert">
                      {dynamicError}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          </section>

          {widgetSupported ? (
            <section className="zone">
              <div className="zone-head">
                <span className="zone-name">卡片</span>
                <span className="zone-note">桌面 · 今日待办 · 纪念日</span>
              </div>
              <div className="settings-block">
                <p className="settings-hint">
                  桌面卡片只读显示今日待办：小卡前 2 条，宽卡前 4 条，点击进入今天页。
                </p>
              </div>
              <div className="settings-block">
                <div className="settings-row">
                  <span>纪念日卡片</span>
                  <span className="settings-value">
                    {anniversaryCards.length > 0 ? `${anniversaryCards.length} 张` : '未添加'}
                  </span>
                </div>
                {anniversaryCards.length > 0 && anniversaryItems.length > 0
                  ? anniversaryCards.map((card, index) => {
                      const bound = anniversaryItems.some((item) => item.id === card.itemId);
                      return (
                        <div className="settings-row" key={card.formId}>
                          <span>卡片 {index + 1}</span>
                          <CardBindPicker
                            value={bound ? card.itemId : ''}
                            options={anniversaryItems.map((item) => ({
                              id: item.id,
                              label: item.title,
                            }))}
                            placeholder="选择纪念日"
                            ariaLabel={`卡片 ${index + 1} 显示的纪念日`}
                            onChange={(itemId) => onBindAnniversaryCard(card.formId, itemId)}
                          />
                        </div>
                      );
                    })
                  : null}
                <p className="settings-hint">
                  {anniversaryCards.length > 0
                    ? anniversaryItems.length > 0
                      ? '每张卡片可单独绑定纪念日，点击直达详情。'
                      : '还没有纪念日，先在「纪念」页新建一条。'
                    : '添加桌面「纪念日」卡片后可在这里绑定。'}
                </p>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'stickers' ? (
        <div
          className="settings-tabpanel"
          id="settings-panel-stickers"
          role="tabpanel"
          aria-labelledby="settings-tab-stickers"
        >
          <StickerSettings />
        </div>
      ) : null}

      {activeTab === 'fun' ? (
        <div
          className="settings-tabpanel"
          id="settings-panel-fun"
          role="tabpanel"
          aria-labelledby="settings-tab-fun"
        >
          <section className="zone">
            <div className="zone-head">
              <span className="zone-name">小游戏</span>
              <span className="zone-note">乐谱 · 打番茄</span>
            </div>
            <div className="settings-block">
              <div className="settings-row">
                <span>乐谱集</span>
                <span className="settings-value">
                  解锁 {unlockedSongs.length}/{MELODY_SONGS.length} · 自建 {customMelodies.length}
                </span>
              </div>
              <div className="settings-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  aria-expanded={melodyOpen}
                  onClick={() => setMelodyOpen((open) => !open)}
                >
                  {melodyOpen ? '收起乐谱' : '查看乐谱'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-expanded={recorderOpen}
                  onClick={() => {
                    setRecorderOpen((open) => !open);
                    setRecorderError(null);
                  }}
                >
                  {recorderOpen ? '收起记录' : '记一段'}
                </button>
              </div>
              {recorderOpen ? (
                <div className="melody-recorder">
                  <label className="melody-recorder-field">
                    <span>乐谱名称</span>
                    <input
                      type="text"
                      className="text-input"
                      value={draftTitle}
                      maxLength={24}
                      placeholder="给这段乐谱起个名字"
                      onChange={(event) => setDraftTitle(event.target.value)}
                    />
                  </label>
                  <div className="melody-draft" aria-live="polite">
                    {draftLines.map((line, index) => (
                      <div
                        key={index}
                        className={`melody-draft-line${index === draftLines.length - 1 ? ' is-active' : ''}`}
                      >
                        <span className="melody-draft-no">第 {index + 1} 行</span>
                        <span className={`melody-notes${line.length === 0 ? ' is-empty' : ''}`}>
                          {line.length > 0 ? lineHint(line) : '点下面的音符开始'}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="recorder-octave">
                    <span className="recorder-octave-label">中音</span>
                    <div className="recorder-pads" role="group" aria-label="中音音符">
                      {MIDDLE_NOTES.map((degree) => (
                        <button
                          key={degree}
                          type="button"
                          className="recorder-pad"
                          aria-label={`中音 ${degree + 1}`}
                          onClick={() => appendDraftNote(degree)}
                        >
                          {degree + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="recorder-octave">
                    <span className="recorder-octave-label">高音</span>
                    <div className="recorder-pads" role="group" aria-label="高音音符">
                      {HIGH_NOTES.map((degree, index) => (
                        <button
                          key={degree}
                          type="button"
                          className="recorder-pad"
                          aria-label={`高音 ${index + 1}`}
                          onClick={() => appendDraftNote(degree)}
                        >
                          {index + 1}′
                        </button>
                      ))}
                    </div>
                  </div>
                  {recorderError ? (
                    <p className="err" role="alert">
                      {recorderError}
                    </p>
                  ) : null}
                  <div className="melody-recorder-actions">
                    <button type="button" className="btn-ghost" onClick={previewDraft}>
                      试听
                    </button>
                    <button type="button" className="btn-ghost" onClick={startNewDraftLine}>
                      换行
                    </button>
                    <button type="button" className="btn-ghost" onClick={backspaceDraftNote}>
                      退格
                    </button>
                    <button type="button" className="btn-ghost" onClick={clearDraftNotes}>
                      清空
                    </button>
                    <button type="button" className="btn-primary melody-save" onClick={saveDraftMelody}>
                      保存到乐谱集
                    </button>
                  </div>
                  <p className="settings-hint">
                    点音符试听，「换行」分段（最多 {RECORDER_MAX_LINES} 行），仅存本机。
                  </p>
                </div>
              ) : null}
              {melodyOpen ? (
                customMelodies.length === 0 && unlockedSongs.length === 0 ? (
                  <p className="settings-hint">
                    还没有乐谱，可「记一段」或去概览解锁。
                  </p>
                ) : (
                  <div className="melody-collection" role="list" aria-label="乐谱集">
                    {customMelodies.length > 0 ? (
                      <div className="melody-group">
                        <div className="melody-group-title">我的乐谱</div>
                        {customMelodies.map((song) => (
                          <div className="melody-list-row" key={song.id}>
                            <button
                              type="button"
                              className="melody-list-item"
                              onClick={() => onPlayMelody(song.id)}
                            >
                              <span className="melody-list-title">{song.title}</span>
                              <span className="melody-list-hint">{melodyHint(song)}</span>
                              <span className="melody-list-go">去演奏</span>
                            </button>
                            <button
                              type="button"
                              className={`melody-list-delete${
                                deleteMelodyId === song.id ? ' is-confirm' : ''
                              }`}
                              aria-label={
                                deleteMelodyId === song.id
                                  ? `确认删除乐谱 ${song.title}`
                                  : `删除乐谱 ${song.title}`
                              }
                              onClick={() => {
                                if (deleteMelodyId === song.id) removeCustomMelody(song.id);
                                else setDeleteMelodyId(song.id);
                              }}
                            >
                              {deleteMelodyId === song.id ? '确认' : '删'}
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {unlockedSongs.length > 0 ? (
                      <div className="melody-group">
                        <div className="melody-group-title">已解锁曲目</div>
                        {unlockedSongs.map((song) => (
                          <button
                            key={song.id}
                            type="button"
                            className="melody-list-item"
                            onClick={() => onPlayMelody(song.id)}
                          >
                            <span className="melody-list-title">{song.title}</span>
                            <span className="melody-list-hint">{melodyHint(song)}</span>
                            <span className="melody-list-go">去演奏</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )
              ) : (
                <p className="settings-hint">
                  点曲目可去概览演奏。
                </p>
              )}
            </div>
            <div className="settings-block">
              <div className="settings-row">
                <span>打番茄难度</span>
                <span className="settings-value">{whackLevel.label}</span>
              </div>
              <div className="settings-chips" role="group" aria-label="打番茄难度">
                {WHACK_LEVELS.map((level) => (
                  <button
                    key={level.id}
                    type="button"
                    className="chip chip-compact"
                    aria-pressed={whackSettings.level === level.id}
                    onClick={() => changeWhackSettings({ ...whackSettings, level: level.id })}
                  >
                    {level.label}
                  </button>
                ))}
              </div>
              <p className="settings-hint">{whackLevel.note}，越打越快。</p>
              <div className="settings-row">
                <span>番茄诱饵概率</span>
                <span className="settings-value">{Math.round(whackSettings.lureChance * 100)}%</span>
              </div>
              <div className="settings-chips" role="group" aria-label="番茄诱饵概率">
                {WHACK_LURE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="chip chip-compact"
                    aria-pressed={whackSettings.lureChance === option.value}
                    onClick={() => changeWhackSettings({ ...whackSettings, lureChance: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="settings-hint">
                专注方格偶现番茄，点它直接开玩。
              </p>
            </div>
          </section>
        </div>
      ) : null}

      {bgCropSrc ? (
        <BackgroundCropper
          src={bgCropSrc}
          target={bgTarget}
          onPick={saveCrop}
          onCancel={closeCrop}
        />
      ) : null}
    </>
  );
}
