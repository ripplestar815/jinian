import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import type { ScheduleTab, View } from './components/BottomNav';
import { NavRail } from './components/NavRail';
import { TodayOverview } from './components/TodayOverview';
import { SchedulePane } from './components/SchedulePane';
import { ScheduleView } from './components/ScheduleView';
import { FocusView } from './components/FocusView';
import { CatCompanion } from './components/CatCompanion';
import { AnniversaryView } from './components/AnniversaryView';
import { RecordsView } from './components/RecordsView';
import { RecordSectionView } from './components/RecordSectionView';
import { MomentsView } from './components/MomentsView';
import { SettingsView } from './components/SettingsView';
import { ScheduleSheet } from './components/ScheduleSheet';
import { AnniversarySheet } from './components/AnniversarySheet';
import { MomentSheet } from './components/MomentSheet';
import { RecordSectionSheet } from './components/RecordSectionSheet';
import { RecordEntrySheet } from './components/RecordEntrySheet';
import { TrashSheet } from './components/TrashSheet';
import { RestoreSheet } from './components/RestoreSheet';
import { RestoreMultiSheet } from './components/RestoreMultiSheet';
import { useAppData, useToday } from './hooks/useStore';
import {
  dailyDoneDays,
  isArchivedOn,
  isOverdueOn,
  isPendingOn,
} from './lib/completion';
import { addDays, endDateOf, isActiveOn, startOfWeek, toISO } from './lib/date';
import { canQuickPostpone, canQuickToggle, postponeScheduleToDate, tomorrowStartOf } from './lib/schedule-quick';
import { isNativePlatform } from './lib/platform/env';
import {
  bindNativeAnniversaryForm,
  getNativeWidgetForms,
  openNativeAnniversaryWidgetManager,
  requestNativeNotificationPermission,
  saveTextFile,
  sendNativeTestReminder,
  supportsNativeAnniversaryWidget,
  supportsNativeAnniversaryWidgetPin,
  supportsNativeWidget,
  syncNativeAnniversaryWidget,
  syncNativeReminders,
  syncNativeWidgetSnapshot,
  takeNativeLaunchIntent,
} from './lib/platform/native';
import type { LaunchIntentPayload, NativeWidgetForm } from './lib/platform/native';
import {
  buildBackupReminderSlot,
  reminderPlanForSync,
  reminderPlanSignature,
} from './lib/reminders';
import {
  ensureBackupTrackingSince,
  markBackupExportComplete,
  readBackupReminderStatus,
} from './lib/backup-reminder';
import { pickLockedMelody, readUnlockedMelodies } from './lib/melody';
import type { MelodyHintRequest, MelodyPlayRequest } from './lib/melody';
import { CAT_CHEER_MS, catCheerStart, catCompanionSnapshot, catScheduleCheerEnd } from './lib/cat-companion';
import {
  markNotifyPermissionAsked,
  readNotifyPrefs,
  useNotifyPrefs,
} from './lib/notify-prefs';
import { EXIT_HINT, EXIT_WINDOW_MS, planBack, runBackCloser } from './lib/back';
import {
  analyzeChunkSelection,
  applyRestore,
  collectLocal,
  formatSize,
  importBackupSequence,
  parseBackup,
  planRestore,
  splitBackup,
  summarizeBackupPayload,
  summarizeBackupText,
} from './lib/backup';
import type { BackupFileSummary, BackupPayload, ChunkAnalysis, RestorePlan } from './lib/backup';
import {
  readBackupExtras,
  readBackupSettings,
  restoreBackupState,
} from './lib/backup-state';
import { readStickerBackupState, restoreStickerBackupState } from './lib/sticker-store';
import { readPhotoLayoutBackup, restorePhotoLayoutBackup } from './lib/photo-layout-store';
import { openSettingsGroupAndScroll } from './lib/settings-groups';
import { useLayoutMode } from './lib/layout';
import {
  dailyCompletionCounts,
  heatmapGridOf,
  streakOf,
  totalOf,
} from './lib/stats';
import { getDeviceId, getDeviceName } from './lib/device';
import { useTheme } from './lib/theme';
import { buildWidgetSnapshot } from './lib/widget-snapshot';
import { createWidgetSnapshotSync } from './lib/widget-sync';
import {
  byCurrentPriority,
  sortCompleted,
  sortMoments,
  sortPast,
} from './lib/sort';
import { sortAnniversaries } from './lib/anniversary';
import {
  anniversaryWidgetSignature,
  buildAnniversaryWidgetSnapshot,
  collectAnniversaryCovers,
} from './lib/anniversary-widget';
import type { Anniversary, Moment, RecordEntry, RecordSection, Schedule } from './types';
import { useOverscroll } from './hooks/useOverscroll';

type SheetState =
  | { kind: 'schedule'; initial: Schedule | null; prefill?: string; edit?: boolean }
  | { kind: 'anniversary'; initial: Anniversary | null }
  | { kind: 'moment'; initial: Moment | null }
  | { kind: 'record-section'; initial: RecordSection | null }
  | { kind: 'record-entry'; section: RecordSection; initial: RecordEntry | null }
  | { kind: 'trash' }
  | {
      kind: 'restore-multi';
      files: File[];
      summaries: BackupFileSummary[];
      chunkAnalysis: ChunkAnalysis;
    }
  | {
      kind: 'restore';
      payload: BackupPayload;
      plan: RestorePlan;
      source: { deviceName: string; exportedAt: string };
      chunkAnalysis: ChunkAnalysis;
    };

interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ReminderSyncState {
  published: number;
  confirmed: number;
  allowed: boolean;
  agentBlocked: boolean;
  local: number;
  error: string | null;
}

export default function App() {
  const today = useToday();
  const { mode: themeMode, preference: themePreference } = useTheme();
  const {
    schedules,
    moments,
    recordSections,
    recordEntries,
    anniversaries,
    trashEntries,
    ready,
    loadError,
    reloadAll,
    saveSchedule,
    removeSchedule,
    clearCompleted,
    saveMoment,
    removeMoment,
    saveSection,
    removeSectionWithEntries,
    saveEntry,
    removeEntry,
    saveAnniversary,
    removeAnniversary,
  } = useAppData();

  const [view, setView] = useState<View>('schedule');
  /** 小猫菜单「开始专注」递增：让已经挂载的 FocusView 直接开始一轮专注 */
  const [focusStartNonce, setFocusStartNonce] = useState(0);
  /** 小猫菜单「放松一下」选中打地鼠时递增：跳到专注页后直接进入小游戏 */
  const [whackStartNonce, setWhackStartNonce] = useState(0);
  const layout = useLayoutMode();
  const expanded = layout === 'expanded';
  /** 平板横屏右侧栏选中的日程；手机与平板竖屏仍走弹层 */
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  /** 竖屏/手机上临时展开概览 */
  const [overviewOpen, setOverviewOpen] = useState(false);
  /** 从设置里的乐谱列表跳到概览逐行演奏 */
  const [melodyPlay, setMelodyPlay] = useState<MelodyPlayRequest | null>(null);
  /** 从小猫菜单跳到概览，直接弹出一首待解锁乐谱的暗号提示 */
  const [melodyHint, setMelodyHint] = useState<MelodyHintRequest | null>(null);
  const viewRef = useRef<View>(view);
  const catCheerTimerRef = useRef<number | null>(null);
  /** 点通知进来时这条日程该落在日程页的哪个子标签：今天有就今天，否则去待办 */
  const launchTabRef = useRef<(id: string) => ScheduleTab>(() => 'today');
  launchTabRef.current = (id: string): ScheduleTab => {
    const target = schedules.find((s) => s.id === id);
    if (!target) return 'today';
    return isPendingOn(target, today) ? 'today' : 'open';
  };
  /** 点纪念日卡片进来时按 id 找对应那条；放 ref 里避免闭包拿旧列表 */
  const anniversariesRef = useRef<Anniversary[]>([]);
  anniversariesRef.current = anniversaries;
  /** 冷启动时 IndexedDB 还没读完，先把要打开的纪念日 id 存下来，数据就绪后再弹详情 */
  const pendingAnnivIdRef = useRef<string | null>(null);
  /** 冷启动时 IndexedDB 还没读完，先把要定位的日程 id 存下来，数据就绪后再切页高亮 */
  const pendingScheduleIdRef = useRef<string | null>(null);
  /** 数据是否已首读完成；放 ref 里给只注册一次的启动回调判断 */
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const [sectionId, setSectionId] = useState<string | null>(null);
  const [scheduleTab, setScheduleTab] = useState<ScheduleTab>('today');
  const scheduleTabRef = useRef<ScheduleTab>(scheduleTab);
  const scheduleScrolls = useRef<Record<ScheduleTab, number>>({ today: 0, open: 0 });
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const trashCount = trashEntries.length;
  /** 回收站里的日程也参与「最近 5 周」统计（30 天内还在） */
  const trashSchedules = useMemo(
    () =>
      trashEntries
        .filter((entry) => entry.kind === 'schedule')
        .map((entry) => entry.record as Schedule),
    [trashEntries],
  );
  /** 点概览的三个数字后，滚到对应分区并闪一下 */
  const [jump, setJump] = useState<{
    target: 'pending' | 'completed' | 'expired';
    nonce: number;
  } | null>(null);
  /** 从通知点进来时高亮的那条日程；几秒后自动清空 */
  const [flashId, setFlashId] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const restoreBusyRef = useRef(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreProgress, setRestoreProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [restoreRefreshFailed, setRestoreRefreshFailed] = useState(false);
  const [restoreRefreshBusy, setRestoreRefreshBusy] = useState(false);
  const restoreFailureBaseRef = useRef('');
  const [reminderSync, setReminderSync] = useState<ReminderSyncState | null>(null);
  /** 权限刚开启时递增，驱动提醒计划立即补同步 */
  const [reminderNonce, setReminderNonce] = useState(0);
  /** 备份时间记录变化后递增，刷新设置页提示与备份提醒计划 */
  const [backupClockNonce, setBackupClockNonce] = useState(0);
  /** 通知总开关 + 默认提醒时间（只用于新建日程） */
  const notifyPrefs = useNotifyPrefs();
  const hasBackupData =
    schedules.length +
      anniversaries.length +
      moments.length +
      recordSections.length +
      recordEntries.length >
    0;
  const backupReminder = useMemo(
    () => readBackupReminderStatus(today),
    [today, backupClockNonce],
  );

  useEffect(() => {
    if (!ready || !hasBackupData) return;
    if (ensureBackupTrackingSince()) setBackupClockNonce((n) => n + 1);
  }, [ready, hasBackupData]);
  /** 已添加到桌面的卡片（设置页里给纪念日卡片换绑用） */
  const [widgetForms, setWidgetForms] = useState<NativeWidgetForm[]>([]);
  const refreshWidgetForms = useCallback(async () => {
    if (!isNativePlatform() || !supportsNativeAnniversaryWidget()) {
      setWidgetForms([]);
      return;
    }
    try {
      setWidgetForms(await getNativeWidgetForms());
    } catch {
      /* 读取失败不影响设置页其他内容 */
    }
  }, []);

  /** 上次成功下发给原生侧的提醒计划签名（含 today），无实质变化不重排原生闹钟 */
  const prevReminderSigRef = useRef<string | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  /** 越界缓冲：到顶 / 到底继续滑能拖出一小段，松手回弹（走事件委托，见 hook 注释） */
  useOverscroll();
  const scrolls = useRef<Record<View, number>>({
    schedule: 0,
    focus: 0,
    moments: 0,
    anniversary: 0,
    records: 0,
    settings: 0,
  });
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void, duration = 4000) => {
      window.clearTimeout(toastTimer.current);
      setToast({ id: Date.now(), message, actionLabel, onAction });
      toastTimer.current = window.setTimeout(() => setToast(null), duration);
    },
    [],
  );

  useEffect(() => {
    if (view === 'settings') void refreshWidgetForms();
  }, [view, refreshWidgetForms]);

  const bindAnniversaryCard = useCallback(
    async (formId: string, itemId: string) => {
      try {
        await bindNativeAnniversaryForm(formId, itemId);
        await refreshWidgetForms();
        showToast('卡片已更新');
      } catch (e) {
        showToast(e instanceof Error ? e.message : '更新卡片失败，请重试');
      }
    },
    [refreshWidgetForms, showToast],
  );

  const markRestoreBusy = useCallback((value: boolean) => {
    restoreBusyRef.current = value;
    setRestoreBusy(value);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  /** 申请系统通知权限；授权成功后立即重置签名并触发补同步 */
  const requestNotificationPermission = useCallback(async (): Promise<boolean> => {
    if (!isNativePlatform()) return false;
    try {
      const granted = await requestNativeNotificationPermission();
      if (granted) {
        prevReminderSigRef.current = null;
        setReminderNonce((n) => n + 1);
      }
      return granted;
    } catch {
      return false;
    }
  }, []);

  /**
   * 隐私同意后（App 才会挂载）自动申请一次通知授权，为「新建日程默认开启提醒」打底。
   * 只自动问一次：拒绝后不再每次启动都弹，用户可在设置里手动开启。
   */
  useEffect(() => {
    if (!ready || !isNativePlatform() || !notifyPrefs.enabled) return;
    if (readNotifyPrefs().asked) return;
    markNotifyPermissionAsked();
    void requestNotificationPermission();
  }, [ready, notifyPrefs.enabled, requestNotificationPermission]);

  /** 设置页的总开关：关闭时清空系统提醒；重新打开时补申请权限并立即重排 */
  const changeNotifyEnabled = useCallback(
    (next: boolean) => {
      notifyPrefs.setEnabled(next);
      prevReminderSigRef.current = null;
      setReminderNonce((n) => n + 1);
      if (next && isNativePlatform()) {
        markNotifyPermissionAsked();
        void requestNotificationPermission();
      }
    },
    [notifyPrefs, requestNotificationPermission],
  );

  const changeNotifyTime = useCallback(
    (time: string) => {
      notifyPrefs.setTime(time);
    },
    [notifyPrefs],
  );

  /** 设置页的「发测试提醒」：1 分钟后真的弹一条，确认通知链路通 */
  const sendTestReminder = useCallback(async () => {
    if (!isNativePlatform()) throw new Error('网页版没有系统通知，装到手机上再试');
    await sendNativeTestReminder();
    showToast('测试提醒已排队，约 1 分钟后弹出', undefined, undefined, 6000);
  }, [showToast]);

  // 提醒计划计算与签名防抖：仅当提醒条目实质变化、自然日切换或刚获得通知权限时才下发原生重排
  // 通知总开关关闭时下发空计划，由原生侧清空已登记的提醒
  const backupReminderSlot = useMemo(() => {
    if (!isNativePlatform() || !notifyPrefs.enabled || !ready || !hasBackupData) return null;
    return buildBackupReminderSlot({
      lastExportAt: backupReminder.lastExportAt,
      trackingSince: backupReminder.trackingSince,
      time: notifyPrefs.time,
      hasData: hasBackupData,
      today,
    });
  }, [ready, notifyPrefs.enabled, notifyPrefs.time, backupReminder, hasBackupData, today]);

  const reminderPlan = useMemo(() => {
    if (!isNativePlatform()) return null;
    return reminderPlanForSync(
      ready ? schedules : null,
      notifyPrefs.enabled,
      today,
      ready ? anniversaries : [],
      backupReminderSlot,
    );
  }, [ready, schedules, anniversaries, today, notifyPrefs.enabled, backupReminderSlot]);

  useEffect(() => {
    if (!reminderPlan) return;
    const signature = reminderPlanSignature(reminderPlan, today);
    if (prevReminderSigRef.current === signature) return;
    setReminderSync(null);

    const timer = window.setTimeout(() => {
      void syncNativeReminders(reminderPlan)
        .then((result) => {
          prevReminderSigRef.current = signature;
          setReminderSync({
            published: result.published,
            confirmed: result.confirmed,
            allowed: result.allowed,
            agentBlocked: result.agentBlocked === true,
            local: result.local ?? 0,
            error: result.error ? result.error : null,
          });
        })
        .catch((e: unknown) =>
          setReminderSync({
            published: 0,
            confirmed: 0,
            allowed: false,
            agentBlocked: false,
            local: 0,
            error: e instanceof Error ? e.message : '提醒同步失败',
          }),
        );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [reminderPlan, today, reminderNonce]);

  // 桌面卡片只读快照：隐私同意并读库成功后生成；数据或隐藏开关变化时立即推给原生，
  // 发送中只保留最新一份，切后台 / 隐藏前再把最新快照立刻落盘一次
  const widgetSyncRef = useRef<ReturnType<typeof createWidgetSnapshotSync> | null>(null);
  const widgetSnapshot = useMemo(() => {
    if (!ready || !isNativePlatform()) return null;
    return buildWidgetSnapshot(schedules, today, {
      theme: themeMode,
      themePreference,
    });
  }, [ready, schedules, today, themeMode, themePreference]);

  useEffect(() => {
    if (!widgetSnapshot || !supportsNativeWidget()) return;
    if (!widgetSyncRef.current) {
      widgetSyncRef.current = createWidgetSnapshotSync(syncNativeWidgetSnapshot);
    }
    widgetSyncRef.current.push(widgetSnapshot);
  }, [widgetSnapshot]);

  useEffect(() => {
    const flush = () => widgetSyncRef.current?.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else widgetSyncRef.current?.retry();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('blur', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('blur', flush);
    };
  }, []);

  // Service Worker 发现新版本时提示刷新；首装没有 controller，不会弹
  useEffect(() => {
    const onUpdate = () =>
      showToast('新版本已就绪', '刷新', () => window.location.reload(), 8000);
    window.addEventListener('quick-do:update-ready', onUpdate);
    return () => window.removeEventListener('quick-do:update-ready', onUpdate);
  }, [showToast]);

  /** 全量恢复 / 回收站操作后单次读库，活动列表、回收站计数与待过期清理一起刷新 */
  const syncAllFromStorage = useCallback(() => reloadAll(), [reloadAll]);

  // 记录当前页，供返回时保存滚动位置
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    scheduleTabRef.current = scheduleTab;
  }, [scheduleTab]);

  const sectionRef = useRef<string | null>(sectionId);
  useEffect(() => {
    sectionRef.current = sectionId;
  }, [sectionId]);

  // 弹层是否打开也记在 ref 里：返回是原生同步回调，读不到当次 render 的 state
  const sheetRef = useRef<SheetState | null>(null);
  useEffect(() => {
    sheetRef.current = sheet;
  }, [sheet]);

  /** 上次「再返回一次退出」的提示时间；0 表示当前没在等确认 */
  const backArmedAt = useRef(0);

  /** 打开记录分区 */
  const openSection = useCallback((section: RecordSection) => {
    setSectionId(section.id);
    setSheet(null);
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  const closeSection = useCallback(() => {
    setSectionId(null);
  }, []);

  const changeView = useCallback(
    (next: View) => {
      if (next === view) {
        // 已经在「记录」里：再点一次就是回到分区列表
        if (next === 'records' && sectionId) closeSection();
        return;
      }
      if (mainRef.current) {
        if (view === 'schedule') {
          scheduleScrolls.current[scheduleTab] = mainRef.current.scrollTop;
        } else if (!(view === 'records' && sectionId)) {
          // 分区详情里的滚动位置不覆盖分区列表的
          scrolls.current[view] = mainRef.current.scrollTop;
        }
      }
      setSectionId(null);
      setSelectedScheduleId(null);
      setView(next);
    },
    [view, scheduleTab, sectionId, closeSection],
  );

  const changeScheduleTab = useCallback(
    (next: ScheduleTab) => {
      if (next === scheduleTab) return;
      if (view === 'schedule' && mainRef.current) {
        scheduleScrolls.current[scheduleTab] = mainRef.current.scrollTop;
      }
      setSelectedScheduleId(null);
      setScheduleTab(next);
    },
    [view, scheduleTab],
  );

  // 离开日程/概览（例如回设置）就结束逐行演奏与待解谱提示
  useEffect(() => {
    if (view !== 'schedule') {
      setMelodyPlay(null);
      setMelodyHint(null);
    }
  }, [view]);

  useEffect(
    () => () => {
      if (catCheerTimerRef.current !== null) window.clearTimeout(catCheerTimerRef.current);
    },
    [],
  );

  /** 完成一条日程 / 打卡：让小猫 cheer 一下作为反馈（专注 / 休息 / 游戏 / 演奏中不插播，也不动专注庆祝的定时器） */
  function triggerCatCheer() {
    const current = catCompanionSnapshot();
    // 普通欢呼还没播完又完成一条：不重新 catCheerStart（会因正在欢呼被拒），只把 1.4 秒计时顺延
    const plainCheer = current.state === 'cheer' && current.form === 'cheer';
    if (!plainCheer && !catCheerStart()) return;
    if (catCheerTimerRef.current !== null) window.clearTimeout(catCheerTimerRef.current);
    catCheerTimerRef.current = window.setTimeout(() => {
      catCheerTimerRef.current = null;
      catScheduleCheerEnd();
    }, CAT_CHEER_MS);
  }

  const clearMelodyHint = useCallback(() => setMelodyHint(null), []);

  const playMelodyFromSettings = useCallback(
    (songId: string) => {
      setSheet(null);
      setSectionId(null);
      setSelectedScheduleId(null);
      setOverviewOpen(true);
      setScheduleTab('today');
      setMelodyPlay({ id: songId, nonce: Date.now() });
      changeView('schedule');
      if (mainRef.current) mainRef.current.scrollTop = 0;
    },
    [changeView],
  );

  /** 小猫双击 / 长按菜单：跳到专注页（不自动开始计时） */
  const openFocusFromCat = useCallback(() => {
    changeView('focus');
  }, [changeView]);

  /** 小猫长按菜单「开始专注」：跳转并让 FocusView 直接开始一轮专注 */
  const startFocusFromCat = useCallback(() => {
    setFocusStartNonce((n) => n + 1);
    changeView('focus');
  }, [changeView]);

  /** 小猫长按菜单选中打地鼠：跳到专注页并直接开一局小游戏 */
  const playWhackFromCat = useCallback(() => {
    setWhackStartNonce((n) => n + 1);
    changeView('focus');
  }, [changeView]);

  /** 小猫长按菜单「放松一下」：随机传送到待解锁乐谱提示处，或直接开一局番茄打地鼠 */
  const relaxFromCat = useCallback(() => {
    if (Math.random() >= 0.5) {
      playWhackFromCat();
      return;
    }
    const song = pickLockedMelody(readUnlockedMelodies(), Math.random());
    if (!song) {
      showToast('乐谱都解锁啦，先来一局番茄打地鼠吧');
      playWhackFromCat();
      return;
    }
    setSheet(null);
    setSectionId(null);
    setSelectedScheduleId(null);
    setOverviewOpen(true);
    setScheduleTab('today');
    setMelodyPlay(null);
    setMelodyHint({ songId: song.id, nonce: Date.now() });
    changeView('schedule');
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [changeView, playWhackFromCat, showToast]);

  /**
   * 通知点进来：切到「今天」高亮对应那条。
   * 冷启动从原生一次取（take），热启动由原生侧调 window.__qdLaunch 推过来。
   */
  useEffect(() => {
    const openFromLaunch = (payload: LaunchIntentPayload) => {
      // 新载荷覆盖之前还没消费的冷启动目标，避免旧日程 pending effect 反向覆盖新页面
      pendingAnnivIdRef.current = null;
      pendingScheduleIdRef.current = null;
      if (payload.openFocus) {
        setSheet(null);
        setSectionId(null);
        setSelectedScheduleId(null);
        setOverviewOpen(false);
        scrolls.current.focus = 0;
        if (viewRef.current !== 'focus') setView('focus');
        if (mainRef.current) mainRef.current.scrollTop = 0;
        return;
      }
      if (payload.openSettings) {
        setSheet(null);
        setSectionId(null);
        setSelectedScheduleId(null);
        setOverviewOpen(false);
        scrolls.current.settings = 0;
        if (viewRef.current !== 'settings') setView('settings');
        if (mainRef.current) mainRef.current.scrollTop = 0;
        openSettingsGroupAndScroll('remind', 'settings-backup', 120);
        return;
      }
      if (payload.openAnniversary) {
        setSheet(null);
        setSectionId(null);
        setSelectedScheduleId(null);
        setOverviewOpen(false);
        if (viewRef.current !== 'anniversary') setView('anniversary');
        if (mainRef.current) mainRef.current.scrollTop = 0;
        const id = payload.anniversaryId ?? '';
        const target = anniversariesRef.current.find((item) => item.id === id);
        if (target) openSheet({ kind: 'anniversary', initial: target });
        else if (!readyRef.current) pendingAnnivIdRef.current = id;
        return;
      }
      if (payload.openToday) {
        setSheet(null);
        setSectionId(null);
        setSelectedScheduleId(null);
        setOverviewOpen(false);
        scheduleScrolls.current.today = 0;
        if (viewRef.current !== 'schedule') setView('schedule');
        setScheduleTab('today');
        if (mainRef.current) mainRef.current.scrollTop = 0;
        return;
      }
      if (!payload.scheduleId) return;
      const id = payload.scheduleId;
      if (!readyRef.current) {
        // 数据还没读完：先存下 id，等首读完成后再判断落到哪个子标签并高亮
        pendingScheduleIdRef.current = id;
        return;
      }
      setSheet(null);
      setSectionId(null);
      setOverviewOpen(false);
      const targetTab: ScheduleTab = launchTabRef.current(id);
      scheduleScrolls.current[targetTab] = 0;
      if (viewRef.current !== 'schedule') {
        setView('schedule');
      }
      setScheduleTab(targetTab);
      if (mainRef.current) mainRef.current.scrollTop = 0;
      setFlashId(id);
    };
    const onLaunch = (payloadJson: string) => {
      try {
        openFromLaunch(JSON.parse(payloadJson) as LaunchIntentPayload);
      } catch {
        /* 坏数据直接忽略 */
      }
    };
    window.__qdLaunch = onLaunch;
    void takeNativeLaunchIntent()
      .then((payload) => {
        if (payload) openFromLaunch(payload);
      })
      .catch(() => {});
    return () => {
      delete window.__qdLaunch;
    };
  }, []);

  // 冷启动点纪念日卡片 / 纪念日提醒：原生 payload 可能先于 IndexedDB 首读到达，
  // 等数据就绪后按 id 再补开一次详情（openSheet 定义在后面，这里直接用 state setter）
  useEffect(() => {
    const id = pendingAnnivIdRef.current;
    if (id === null || !ready) return;
    pendingAnnivIdRef.current = null;
    const target = anniversaries.find((item) => item.id === id);
    if (target) {
      setToast(null);
      setSheet({ kind: 'anniversary', initial: target });
    }
  }, [ready, anniversaries]);

  // 冷启动点日程提醒：原生 payload 可能先于 IndexedDB 首读到达，
  // 等数据就绪后再按 id 判断目标子标签并高亮，避免非「今天」的日程落错页或高亮被提前清掉
  useEffect(() => {
    const id = pendingScheduleIdRef.current;
    if (id === null || !ready) return;
    pendingScheduleIdRef.current = null;
    setSheet(null);
    setSectionId(null);
    setOverviewOpen(false);
    const targetTab: ScheduleTab = launchTabRef.current(id);
    scheduleScrolls.current[targetTab] = 0;
    if (viewRef.current !== 'schedule') setView('schedule');
    setScheduleTab(targetTab);
    if (mainRef.current) mainRef.current.scrollTop = 0;
    setFlashId(id);
  }, [ready, schedules, today]);

  // 高亮闪一下就好，别一直亮着
  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  // 平板横屏：点通知进来直接选中右侧预览
  useEffect(() => {
    if (expanded && flashId) setSelectedScheduleId(flashId);
  }, [expanded, flashId]);

  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    el.scrollTop = view === 'schedule' ? scheduleScrolls.current[scheduleTab] : scrolls.current[view];
  }, [view, scheduleTab]);

  // 进入分区从顶部读，退回列表回到原来位置
  useLayoutEffect(() => {
    if (view !== 'records') return;
    const el = mainRef.current;
    if (el) el.scrollTop = sectionId ? 0 : scrolls.current.records;
  }, [view, sectionId]);

  // 视图派生列表：收拢日程分类与各模块排序，减少散落依赖
  const scheduleLists = useMemo(() => {
    const todayItems: Schedule[] = [];
    const upcoming: Schedule[] = [];
    const expired: Schedule[] = [];
    const completed: Schedule[] = [];
    let completedToday = 0;

    for (const s of schedules) {
      if (isPendingOn(s, today)) todayItems.push(s);

      if (isArchivedOn(s, today)) {
        completed.push(s);
      } else if (isOverdueOn(s, today)) {
        expired.push(s);
      } else {
        upcoming.push(s);
      }

      if (isActiveOn(s.startDate, s.durationDays, today)) {
        if (s.completionMode === 'daily') {
          if (dailyDoneDays(s).includes(today)) completedToday += 1;
        } else if (s.completedAt !== null && toISO(new Date(s.completedAt)) === today) {
          completedToday += 1;
        }
      }
    }

    todayItems.sort(byCurrentPriority(today));
    upcoming.sort(byCurrentPriority(today));
    expired.sort(sortPast);
    completed.sort(sortCompleted);

    return { todayItems, upcoming, expired, completed, completedToday };
  }, [schedules, today]);

  const selectedSchedule = useMemo(
    () =>
      selectedScheduleId
        ? schedules.find((schedule) => schedule.id === selectedScheduleId) ?? null
        : null,
    [schedules, selectedScheduleId],
  );

  // 日程被删除 / 不在当前数据里时，右侧栏回到概览
  useEffect(() => {
    if (selectedScheduleId && !selectedSchedule) setSelectedScheduleId(null);
  }, [selectedScheduleId, selectedSchedule]);

  useEffect(() => {
    if (expanded) setOverviewOpen(false);
  }, [expanded]);

  /** 最近 5 周完成方格阵：活跃日程 + 回收站里 30 天内的日程 */
  const overview = useMemo(() => {
    const all = [...schedules, ...trashSchedules];
    const monday = startOfWeek(today);
    const windowCounts = dailyCompletionCounts(all, addDays(monday, -28), addDays(monday, 6));
    // 连续天数可能比 5 周长，单独用近一年的数据算，避免被窗口截断
    const fullCounts = dailyCompletionCounts(all, addDays(today, -366), today);
    return {
      grid: heatmapGridOf(today, windowCounts),
      total: totalOf(windowCounts),
      streak: streakOf(fullCounts, today),
    };
  }, [schedules, trashSchedules, today]);

  const sortedMoments = useMemo(() => [...moments].sort(sortMoments), [moments]);

  const sortedAnniversaries = useMemo(
    () => sortAnniversaries(anniversaries, today),
    [anniversaries, today],
  );

  // 纪念日卡片：条目、绑定顺序和封面推给原生；天数由原生每天 00:05 自己重算
  const anniversaryWidgetSigRef = useRef('');
  const anniversaryWidget = useMemo(() => {
    if (!ready || !isNativePlatform()) return null;
    return {
      snapshot: buildAnniversaryWidgetSnapshot(sortedAnniversaries, today),
      covers: collectAnniversaryCovers(sortedAnniversaries),
    };
  }, [ready, sortedAnniversaries, today]);

  useEffect(() => {
    if (!anniversaryWidget || !supportsNativeAnniversaryWidget()) return;
    const signature = anniversaryWidgetSignature(
      anniversaryWidget.snapshot,
      anniversaryWidget.covers,
    );
    if (signature === anniversaryWidgetSigRef.current) return;
    anniversaryWidgetSigRef.current = signature;
    void syncNativeAnniversaryWidget(anniversaryWidget.snapshot, anniversaryWidget.covers).catch(
      () => {
        anniversaryWidgetSigRef.current = '';
      },
    );
  }, [anniversaryWidget]);

  const currentSection = useMemo(
    () => (sectionId ? recordSections.find((section) => section.id === sectionId) ?? null : null),
    [recordSections, sectionId],
  );

  const sectionEntries = useMemo(
    () =>
      currentSection
        ? recordEntries.filter((entry) => entry.sectionId === currentSection.id)
        : [],
    [recordEntries, currentSection],
  );

  const openSheet = useCallback((state: SheetState) => {
    setToast(null);
    setSheet(state);
  }, []);

  /** 点一行日程：平板横屏在右侧看详情，其余情况仍打开弹层 */
  const openSchedule = useCallback(
    (schedule: Schedule) => {
      if (expanded) {
        setMelodyPlay(null);
        setSelectedScheduleId(schedule.id);
      } else openSheet({ kind: 'schedule', initial: schedule });
    },
    [expanded, openSheet],
  );

  /** 概览三个数字：切到日程页对应子标签，并滚到对应分区 */
  const jumpTo = useCallback(
    (target: 'pending' | 'completed' | 'expired') => {
      setSelectedScheduleId(null);
      setOverviewOpen(false);
      setScheduleTab(target === 'pending' ? 'today' : 'open');
      changeView('schedule');
      setJump({ target, nonce: Date.now() });
    },
    [changeView],
  );

  const renderOverview = (inline: boolean) => (
    <TodayOverview
      today={today}
      pending={scheduleLists.todayItems.length}
      completedToday={scheduleLists.completedToday}
      expired={scheduleLists.expired.length}
      schedules={schedules}
      grid={overview.grid}
      total={overview.total}
      streak={overview.streak}
      melodyPlay={melodyPlay}
      onExitMelodyPlay={() => setMelodyPlay(null)}
      melodyHint={melodyHint}
      onClearMelodyHint={clearMelodyHint}
      onJump={jumpTo}
      onOpenSchedule={openSchedule}
      inline={inline}
    />
  );

  useEffect(() => {
    if (!jump || !ready) return;
    const selector =
      jump.target === 'pending'
        ? '[data-jump="today-pending"]'
        : jump.target === 'completed'
          ? '[data-jump="schedule-completed"]'
          : '[data-band="expired"]';
    const timer = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) {
        mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.classList.add('jump-flash');
        window.setTimeout(() => el.classList.remove('jump-flash'), 1500);
      }
      setJump(null);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [jump, view, scheduleTab, ready]);

  /** 关面板；恢复写入期间先拦住，避免后台继续写入而用户不知情 */
  const closeSheet = useCallback(() => {
    if (restoreBusyRef.current) return;
    setSheet(null);
  }, []);

  /** 回到「日程 · 今天」：其他页面 / 分区详情 / 待办子标签都走这里，一次到位 */
  const goToday = useCallback(() => {
    if (mainRef.current) {
      if (viewRef.current === 'schedule') {
        scheduleScrolls.current[scheduleTabRef.current] = mainRef.current.scrollTop;
      } else if (!(viewRef.current === 'records' && sectionRef.current)) {
        scrolls.current[viewRef.current] = mainRef.current.scrollTop;
      }
    }
    setSheet(null);
    setSectionId(null);
    setOverviewOpen(false);
    setView('schedule');
    setScheduleTab('today');
  }, []);

  /**
   * 侧滑 / 返回键：原生不自己退历史，一律把决定权交给这里。
   * 返回 'exit' 才真的退出 App，'handled' 表示页面已经处理掉了。
   */
  useEffect(() => {
    const onBack = (): string => {
      if (restoreBusyRef.current) return 'handled';
      // 先关 portal 浮层（封面裁剪等），别把整个纪念日面板关掉丢草稿
      if (runBackCloser()) return 'handled';
      const plan = planBack(
        {
          sheetOpen: sheetRef.current !== null,
          view: viewRef.current,
          sectionId: sectionRef.current,
          scheduleTab: scheduleTabRef.current,
        },
        backArmedAt.current,
        Date.now(),
      );
      backArmedAt.current = plan.armedAt;
      if (plan.action === 'close-sheet') setSheet(null);
      else if (plan.action === 'go-today') goToday();
      else if (plan.action === 'arm-exit') showToast(EXIT_HINT, undefined, undefined, EXIT_WINDOW_MS);
      return plan.decision;
    };
    window.__qdBack = onBack;
    return () => {
      delete window.__qdBack;
    };
  }, [goToday, showToast]);

  const openNew = useCallback(() => {
    if (view === 'anniversary') openSheet({ kind: 'anniversary', initial: null });
    else if (view === 'moments') openSheet({ kind: 'moment', initial: null });
    else if (view === 'records') {
      if (currentSection) openSheet({ kind: 'record-entry', section: currentSection, initial: null });
      else openSheet({ kind: 'record-section', initial: null });
    } else openSheet({ kind: 'schedule', initial: null });
  }, [view, currentSection, openSheet]);

  const handleScheduleSaved = async (schedule: Schedule, isNew: boolean) => {
    await saveSchedule(schedule);
    closeSheet();
    const visibleHere =
      view === 'schedule' && scheduleTab === 'today'
        ? isActiveOn(schedule.startDate, schedule.durationDays, today)
        : endDateOf(schedule.startDate, schedule.durationDays) >= today;
    if (isNew && !visibleHere) {
      showToast('已保存', '查看', () => openSheet({ kind: 'schedule', initial: schedule }));
    } else {
      showToast('已保存');
    }
  };

  const handleAnniversarySaved = async (anniversary: Anniversary) => {
    await saveAnniversary(anniversary);
    closeSheet();
    showToast('已保存');
  };

  const handleScheduleDelete = async (id: string) => {
    await removeSchedule(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void reloadAll({ quiet: true });
  };

  const handleAnniversaryDelete = async (id: string) => {
    await removeAnniversary(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void reloadAll({ quiet: true });
  };

  /** 详情页直接置顶 / 取消置顶：保存后把新记录回填给面板，按钮文案跟着变 */
  const handleAnniversaryTogglePin = async (anniversary: Anniversary) => {
    const next: Anniversary = { ...anniversary, pinned: !anniversary.pinned, updatedAt: Date.now() };
    await saveAnniversary(next);
    setSheet((prev) =>
      prev?.kind === 'anniversary' && prev.initial?.id === next.id
        ? { ...prev, initial: next }
        : prev,
    );
    showToast(next.pinned ? '已置顶' : '已取消置顶');
  };

  /** 纪念日详情一键添加桌面卡片：先确保新卡片绑定的那条已经同步给原生 */
  const handleAnniversaryAddToWidget = async (anniversary: Anniversary) => {
    if (anniversaryWidget) {
      await syncNativeAnniversaryWidget(
        anniversaryWidget.snapshot,
        anniversaryWidget.covers,
      ).catch(() => {});
    }
    await openNativeAnniversaryWidgetManager(anniversary.id);
    // Android 上 requestPinAppWidget 弹出的是添加确认框；小米/红米等系统还需手动开启「桌面快捷方式」权限
    showToast(
      '已请求添加到桌面；若无弹窗，请在系统权限管理开启「桌面快捷方式」',
      undefined,
      undefined,
      6000,
    );
  };

  const handleMomentSaved = async (moment: Moment) => {
    await saveMoment(moment);
    closeSheet();
    showToast('已保存');
  };

  const handleMomentDelete = async (id: string) => {
    await removeMoment(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void reloadAll({ quiet: true });
  };

  const handleRecordSectionSaved = async (section: RecordSection, isNew: boolean) => {
    await saveSection(section);
    closeSheet();
    showToast(isNew ? '分区已创建，点进去记第一笔' : '已保存');
  };

  /** 删分区：单事务连带把分区和它的记录一起进回收站，然后面板 + 分区页一起退出 */
  const handleRecordSectionDelete = async (id: string) => {
    await removeSectionWithEntries(id);
    setSheet(null);
    setSectionId(null);
    void reloadAll({ quiet: true });
    showToast('分区已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
  };

  const handleRecordEntrySaved = async (entry: RecordEntry) => {
    await saveEntry(entry);
    closeSheet();
    showToast('已保存');
  };

  const handleRecordEntryDelete = async (id: string) => {
    await removeEntry(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void reloadAll({ quiet: true });
  };

  /** 按年份把备份切成若干份：优先复用 splitBackup 预序列化的 jsonText，避免大图二次 stringify */
  async function exportBackup() {
    try {
      const local = await collectLocal();
      const stickers = await readStickerBackupState();
      const photoLayout = await readPhotoLayoutBackup();
      const chunks = splitBackup({
        ...local,
        deviceId: await getDeviceId(),
        deviceName: getDeviceName(),
        settings: readBackupSettings(),
        extras: { ...readBackupExtras(), stickers, photoLayout, photoLayoutBoardV2: true },
      });
      const totalSize = chunks.reduce((sum, chunk) => sum + chunk.size, 0);

      // WebView 里 <a download> 不生效，必须交给原生文件选择器
      if (isNativePlatform()) {
        let saved = 0;
        try {
          for (const chunk of chunks) {
            const text = chunk.jsonText ?? JSON.stringify(chunk.payload);
            await saveTextFile(chunk.name, text);
            saved += 1;
          }
        } catch (e) {
          if (saved > 0) {
            showToast(`已保存 ${saved}/${chunks.length} 个文件，其余未保存`);
            return;
          }
          throw e;
        }
        markBackupExportComplete();
        setBackupClockNonce((n) => n + 1);
        showToast(
          chunks.length > 1
            ? `已保存 ${chunks.length} 个备份文件（共约${formatSize(totalSize)}）`
            : '备份已保存',
          undefined,
          undefined,
          6000,
        );
        return;
      }

      for (const [index, chunk] of chunks.entries()) {
        const text = chunk.jsonText ?? JSON.stringify(chunk.payload);
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = chunk.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        // 多个文件连着触发下载时，给浏览器一点间隙
        if (index < chunks.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 200));
        }
      }
      markBackupExportComplete();
      setBackupClockNonce((n) => n + 1);
      showToast(
        chunks.length > 1
          ? `已导出 ${chunks.length} 个备份文件（共约${formatSize(totalSize)}）`
          : '备份已导出',
        undefined,
        undefined,
        6000,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导出失败，请重试');
    }
  }

  /** 选到备份文件：单文件预演并缓存增量变更集，多文件（分批备份）逐份预检后走批量合并 */
  async function handleRestoreFiles(files: File[]) {
    if (files.length === 0) return;
    if (files.length === 1) {
      try {
        const text = await files[0].text();
        const payload = parseBackup(text);
        const plan = await planRestore(payload);
        const chunkAnalysis = analyzeChunkSelection([
          summarizeBackupPayload(files[0].name, payload),
        ]);
        setRestoreError(null);
        setRestoreProgress(null);
        setRestoreRefreshFailed(false);
        openSheet({
          kind: 'restore',
          payload,
          plan,
          source: { deviceName: payload.deviceName, exportedAt: payload.exportedAt },
          chunkAnalysis,
        });
      } catch (e) {
        showToast(e instanceof Error ? e.message : '读取备份失败', undefined, undefined, 6000);
      }
      return;
    }
    setRestoreError(null);
    setRestoreProgress(null);
    setRestoreRefreshFailed(false);
    // 逐份读取并解析，只保留设备/时间/分片摘要，避免一次把整批图片留在内存
    const summaries: BackupFileSummary[] = [];
    for (const file of files) {
      try {
        const text = await file.text();
        summaries.push(summarizeBackupText(file.name, text));
      } catch (e) {
        summaries.push({
          name: file.name,
          deviceId: '',
          deviceName: '',
          exportedAt: '',
          chunk: null,
          error: e instanceof Error ? e.message : '读取失败',
        });
      }
    }
    const chunkAnalysis = analyzeChunkSelection(summaries);
    openSheet({ kind: 'restore-multi', files, summaries, chunkAnalysis });
  }

  /** 单文件恢复确认：直接复用预演阶段缓存的 plan，消除二次全库扫盘 */
  async function handleRestoreConfirm() {
    if (sheet?.kind !== 'restore' || restoreBusyRef.current) return;
    markRestoreBusy(true);
    setRestoreError(null);
    setRestoreRefreshFailed(false);
    try {
      const preview = await applyRestore(sheet.payload, sheet.plan);
      const stateWarnings = restoreBackupState(sheet.payload.settings, sheet.payload.extras);
      if (sheet.payload.extras?.stickers !== undefined) {
        try {
          await restoreStickerBackupState(sheet.payload.extras.stickers);
        } catch {
          stateWarnings.push('随感贴纸恢复失败');
        }
      }
      if (sheet.payload.extras?.photoLayout !== undefined) {
        try {
          await restorePhotoLayoutBackup(
            sheet.payload.extras.photoLayout,
            sheet.payload.extras.photoLayoutBoardV2 === true,
          );
        } catch {
          stateWarnings.push('随感照片摆位恢复失败');
        }
      }
      const refreshed = await syncAllFromStorage();
      const total = preview.total;
      const changed = total.inserted + total.updated + total.removed;
      const hasState =
        sheet.payload.settings !== undefined || sheet.payload.extras !== undefined;
      const resultText =
        changed > 0
          ? `新增 ${total.inserted} · 更新 ${total.updated} · 删除 ${total.removed}`
          : hasState
            ? '设置与偏好已恢复'
            : '没有需要新增或更新的内容';
      const warningText = stateWarnings.length ? `（${stateWarnings.join('；')}）` : '';
      if (!refreshed.ok) {
        const base = `已写入本机：${resultText}${warningText}`;
        restoreFailureBaseRef.current = base;
        setRestoreError(
          `${base}，但刷新列表失败：${refreshed.error ?? '读取本地数据失败'}；可点“重新读取列表”重试。`,
        );
        setRestoreRefreshFailed(true);
        return;
      }
      markRestoreBusy(false);
      closeSheet();
      showToast(
        changed > 0 ? `已导入：${resultText}${warningText}` : `${resultText}${warningText}`,
        undefined,
        undefined,
        6000,
      );
    } catch (e) {
      setRestoreError(e instanceof Error && e.message ? e.message : '恢复失败，请重试');
    } finally {
      markRestoreBusy(false);
    }
  }

  /** 分批备份：逐个文件解析并合并，每个文件一个事务，最后汇总条数 */
  async function handleRestoreMultiConfirm() {
    if (sheet?.kind !== 'restore-multi' || restoreBusyRef.current) return;
    const files = sheet.files;
    markRestoreBusy(true);
    setRestoreError(null);
    setRestoreRefreshFailed(false);
    setRestoreProgress({ done: 0, total: files.length });
    let processed = 0;
    let currentFile = files[0]?.name ?? '';
    try {
      async function* payloads() {
        for (const file of files) {
          currentFile = file.name;
          const text = await file.text();
          yield parseBackup(text);
        }
      }
      const summary = await importBackupSequence(payloads(), (done) => {
        processed = done;
        setRestoreProgress({ done, total: files.length });
      });
      const stateWarnings = restoreBackupState(summary.settings, summary.extras);
      if (summary.extras?.stickers !== undefined) {
        try {
          await restoreStickerBackupState(summary.extras.stickers);
        } catch {
          stateWarnings.push('随感贴纸恢复失败');
        }
      }
      if (summary.extras?.photoLayout !== undefined) {
        try {
          await restorePhotoLayoutBackup(
            summary.extras.photoLayout,
            summary.extras.photoLayoutBoardV2 === true,
          );
        } catch {
          stateWarnings.push('随感照片摆位恢复失败');
        }
      }
      const refreshed = await syncAllFromStorage();
      const total = summary.preview.total;
      const changed = total.inserted + total.updated + total.removed;
      const hasState = summary.settings !== undefined || summary.extras !== undefined;
      const resultText =
        changed > 0
          ? `新增 ${total.inserted} · 更新 ${total.updated} · 删除 ${total.removed}`
          : hasState
            ? '设置与偏好已恢复'
            : '没有需要新增或更新的内容';
      const warningText = stateWarnings.length ? `（${stateWarnings.join('；')}）` : '';
      if (!refreshed.ok) {
        setRestoreProgress(null);
        const base = `已导入 ${summary.files} 个文件：${resultText}${warningText}`;
        restoreFailureBaseRef.current = base;
        setRestoreError(
          `${base}，但刷新列表失败：${refreshed.error ?? '读取本地数据失败'}；数据已写入，可点“重新读取列表”重试。`,
        );
        setRestoreRefreshFailed(true);
        return;
      }
      setRestoreProgress(null);
      markRestoreBusy(false);
      closeSheet();
      showToast(
        `已导入 ${summary.files} 个文件：${resultText}${warningText}`,
        undefined,
        undefined,
        7000,
      );
    } catch (e) {
      setRestoreProgress(null);
      const reason = e instanceof Error && e.message ? e.message : '恢复失败，请重试';
      const failedFile = currentFile || '所选文件';
      const base =
        processed > 0
          ? `已处理 ${processed}/${files.length}，${failedFile} 导入失败：${reason}；前 ${processed} 个文件的内容已保留`
          : `已处理 0/${files.length}，${failedFile} 导入失败：${reason}；本批未写入任何内容`;
      if (processed > 0) {
        const refreshed = await syncAllFromStorage();
        if (refreshed.ok) {
          setRestoreError(`${base}，页面已刷新。`);
        } else {
          restoreFailureBaseRef.current = base;
          setRestoreError(
            `${base}，但刷新列表失败：${refreshed.error ?? '读取本地数据失败'}；已写入的数据仍在数据库里，可点“重新读取列表”重试。`,
          );
          setRestoreRefreshFailed(true);
        }
      } else {
        setRestoreError(`${base}。`);
      }
    } finally {
      markRestoreBusy(false);
    }
  }

  /** 恢复写入成功但列表刷新失败时的重试入口 */
  async function handleRestoreRefreshRetry() {
    if (restoreRefreshBusy) return;
    setRestoreRefreshBusy(true);
    try {
      const refreshed = await syncAllFromStorage();
      if (refreshed.ok) {
        setRestoreRefreshFailed(false);
        setRestoreError(
          restoreFailureBaseRef.current
            ? `${restoreFailureBaseRef.current}，列表已刷新。`
            : '列表已刷新。',
        );
      } else {
        setRestoreError(
          `${restoreFailureBaseRef.current || '导入结果已保留'}，但刷新列表失败：${refreshed.error ?? '读取本地数据失败'}；请稍后重试。`,
        );
      }
    } finally {
      setRestoreRefreshBusy(false);
    }
  }

  /** 勾选完成 / 取消完成；勾错时给一次撤销机会 */
  async function toggleDone(schedule: Schedule, done: boolean, allowUndo = true): Promise<boolean> {
    const next: Schedule = {
      ...schedule,
      completedAt: done ? Date.now() : null,
      updatedAt: Date.now(),
    };
    try {
      await saveSchedule(next);
    } catch {
      showToast('操作失败，请重试');
      return false;
    }
    if (done && !schedule.completedAt) triggerCatCheer();
    if (allowUndo) {
      showToast(done ? '已完成' : '已恢复', '撤销', () => {
        void toggleDone(next, !done, false);
      });
    }
    return true;
  }

  /** 每天打卡：勾/取消某一天 */
  async function toggleDay(schedule: Schedule, date: string, allowUndo = true): Promise<boolean> {
    const days = dailyDoneDays(schedule);
    const has = days.includes(date);
    const next: Schedule = {
      ...schedule,
      completedDays: has ? days.filter((day) => day !== date) : [...days, date].sort(),
      updatedAt: Date.now(),
    };
    try {
      await saveSchedule(next);
    } catch {
      showToast('操作失败，请重试');
      return false;
    }
    if (!has) triggerCatCheer();
    if (allowUndo) {
      showToast(has ? '已取消打卡' : '已打卡', '撤销', () => {
        void toggleDay(next, date, false);
      });
    }
    return true;
  }

  /** 详情快捷动作：今日打卡 / 标记完成（或取消），完全复用现有撤销 Toast 与完成逻辑，不与专注联动 */
  async function toggleScheduleQuick(schedule: Schedule, closeDetail: boolean) {
    if (!canQuickToggle(schedule, today)) {
      showToast('今天不在打卡范围内');
      return;
    }
    let ok = false;
    if (schedule.completionMode === 'daily') {
      ok = await toggleDay(schedule, today);
    } else {
      ok = await toggleDone(schedule, schedule.completedAt === null);
    }
    if (closeDetail && ok) closeSheet();
  }

  /** 详情快捷动作与左滑「明天」：开始日推到明天、持续天数不变，给撤销 Toast */
  async function postponeScheduleToTomorrow(schedule: Schedule, closeDetail: boolean) {
    if (!canQuickPostpone(schedule, today)) {
      showToast('已完成或已打卡的日程不能推到明天');
      return;
    }
    const next = postponeScheduleToDate(schedule, tomorrowStartOf(today));
    try {
      await saveSchedule(next);
    } catch {
      showToast('操作失败，请重试');
      return;
    }
    showToast('已推到明天', '撤销', () => {
      void saveSchedule(schedule).catch(() => showToast('撤销失败，请重试'));
    });
    if (closeDetail) closeSheet();
  }

  /** 列表左滑删除：进回收站，并提供真正的「撤销」一键恢复 */
  async function swipeDeleteSchedule(schedule: Schedule) {
    try {
      await removeSchedule(schedule.id);
    } catch {
      showToast('删除失败，请重试');
      return;
    }
    await reloadAll({ quiet: true });
    showToast(
      '已移入回收站',
      '撤销',
      () => {
        void saveSchedule({ ...schedule, deletedAt: null, updatedAt: Date.now() })
          .then(() => reloadAll({ quiet: true }))
          .catch(() =>
            showToast('恢复失败，请到回收站找回', '回收站', () => openSheet({ kind: 'trash' })),
          );
      },
      6000,
    );
  }

  /** 「编辑这一天」删除随感：软删后静默刷新回收站派生状态（回收站计数 / 概览统计） */
  async function deleteMomentFromDayEdit(id: string) {
    await removeMoment(id);
    await reloadAll({ quiet: true });
  }

  async function handleClearCompleted(ids: readonly string[]) {
    try {
      const result = await clearCompleted(ids, today);
      await reloadAll({ quiet: true });
      if (result.cleared === 0) {
        showToast('这些记录状态已变化，本次未清空任何记录');
        return;
      }
      const skipped = result.skipped > 0
        ? `，跳过 ${result.skipped} 条状态已变化的记录`
        : '';
      showToast(
        `已将 ${result.cleared} 条移入回收站${skipped}`,
        '回收站',
        () => openSheet({ kind: 'trash' }),
      );
    } catch {
      showToast('清空失败，本次未删除任何记录，请重试');
    }
  }

  return (
    <div
      className="app"
      data-layout={layout}
      data-pane={expanded && view === 'schedule' ? 'split' : 'single'}
      data-view={view}
    >
      {expanded ? <NavRail view={view} onChange={changeView} onNew={openNew} /> : null}
      <main className="main" ref={mainRef}>
        <div className="view" key={view} data-load-error={loadError ? '1' : undefined}>
          {loadError ? (
            <div className="err load-error" role="alert">
              {loadError}
              <button type="button" className="zone-action" onClick={() => void syncAllFromStorage()}>
                重新读取
              </button>
            </div>
          ) : null}
          {view === 'schedule' ? (
            <ScheduleView
              today={today}
              todayItems={scheduleLists.todayItems}
              upcoming={scheduleLists.upcoming}
              expired={scheduleLists.expired}
              completed={scheduleLists.completed}
              completedToday={scheduleLists.completedToday}
              tab={scheduleTab}
              onTab={changeScheduleTab}
              loading={!ready}
              onOpen={openSchedule}
              onToggleOpen={(s) => {
                if (s.completionMode === 'daily') void toggleDay(s, today);
                else void toggleDone(s, true);
              }}
              onToggleCompleted={(s) => void toggleDone(s, false)}
              onPostponeTomorrow={(s) => void postponeScheduleToTomorrow(s, false)}
              onDeleteSchedule={(s) => swipeDeleteSchedule(s)}
              onClearCompleted={(ids) => handleClearCompleted(ids)}
              onNew={openNew}
              flashId={flashId}
              overviewOpen={!expanded && overviewOpen}
              showOverviewToggle={!expanded}
              onToggleOverview={() => setOverviewOpen((open) => !open)}
              overviewContent={renderOverview(true)}
            />
          ) : null}
          {view === 'anniversary' ? (
            <AnniversaryView
              anniversaries={sortedAnniversaries}
              today={today}
              loading={!ready}
              onOpen={(item) => openSheet({ kind: 'anniversary', initial: item })}
              onNew={openNew}
            />
          ) : null}
          {view === 'moments' ? (
            <MomentsView
              moments={sortedMoments}
              loading={!ready}
              wide={layout !== 'compact'}
              onOpen={(m) => openSheet({ kind: 'moment', initial: m })}
              onNew={openNew}
              onSaveMoment={saveMoment}
              onDeleteMoment={deleteMomentFromDayEdit}
              onMomentsEdited={({ deletedCount }) => {
                if (deletedCount > 0) {
                  showToast(
                    '已保存这一天，删除的随感在回收站',
                    '回收站',
                    () => openSheet({ kind: 'trash' }),
                    6000,
                  );
                } else {
                  showToast('已保存这一天');
                }
              }}
              onManageStickers={() => {
                changeView('settings');
                openSettingsGroupAndScroll('stickers', 'settings-stickers', 160);
              }}
            />
          ) : null}
          {view === 'records' ? (
            currentSection ? (
              <RecordSectionView
                section={currentSection}
                entries={sectionEntries}
                loading={!ready}
                today={today}
                onBack={closeSection}
                onNewEntry={() =>
                  openSheet({ kind: 'record-entry', section: currentSection, initial: null })
                }
                onOpenEntry={(entry) =>
                  openSheet({
                    kind: 'record-entry',
                    section: currentSection,
                    initial: entry,
                  })
                }
                onEditSection={() => openSheet({ kind: 'record-section', initial: currentSection })}
              />
            ) : (
              <RecordsView
                sections={recordSections}
                entries={recordEntries}
                loading={!ready}
                today={today}
                onOpenSection={openSection}
                onNewSection={() => openSheet({ kind: 'record-section', initial: null })}
              />
            )
          ) : null}
          {view === 'settings' ? (
            <SettingsView
              counts={{
                schedules: schedules.length,
                anniversaries: anniversaries.length,
                moments: moments.length,
                sections: recordSections.length,
                entries: recordEntries.length,
              }}
              trashCount={trashCount}
              backupReminder={backupReminder}
              onExport={exportBackup}
              onRestoreFiles={handleRestoreFiles}
              onOpenTrash={() => openSheet({ kind: 'trash' })}
              reminderNative={isNativePlatform()}
              reminders={reminderSync}
              reminderPaused={!!loadError && notifyPrefs.enabled}
              notifyEnabled={notifyPrefs.enabled}
              notifyTime={notifyPrefs.time}
              plannedReminders={reminderPlan ? reminderPlan.length : null}
              widgetSupported={isNativePlatform()}
              anniversaryCards={widgetForms.filter((form) => form.kind === 'anniversary')}
              anniversaryItems={sortedAnniversaries.map((item) => ({
                id: item.id,
                title: item.title.trim() || '未命名纪念日',
              }))}
              onBindAnniversaryCard={(formId, itemId) => void bindAnniversaryCard(formId, itemId)}
              dualWallpaper={layout !== 'compact'}
              onChangeNotifyEnabled={changeNotifyEnabled}
              onChangeNotifyTime={changeNotifyTime}
              onRequestNotification={requestNotificationPermission}
              onTestReminder={sendTestReminder}
              onPlayMelody={playMelodyFromSettings}
            />
          ) : null}
        </div>
        <div className={view === 'focus' ? 'focus-slot' : 'focus-slot is-stashed'}>
          <FocusView
            active={view === 'focus'}
            today={today}
            startSignal={focusStartNonce}
            whackStartSignal={whackStartNonce}
          />
        </div>
      </main>

      {expanded && !loadError && view === 'schedule' ? (
        <aside
          className="side-pane"
          key={selectedSchedule?.id ?? 'overview'}
          aria-label={selectedSchedule ? '日程详情' : '概览'}
        >
          {selectedSchedule ? (
            <SchedulePane
              schedule={selectedSchedule}
              today={today}
              reminderNative={isNativePlatform()}
              onEdit={() =>
                openSheet({ kind: 'schedule', initial: selectedSchedule, edit: true })
              }
              onQuickToggle={(s) => toggleScheduleQuick(s, false)}
              onQuickPostpone={(s) => postponeScheduleToTomorrow(s, false)}
            />
          ) : (
            renderOverview(false)
          )}
        </aside>
      ) : null}

      {!expanded ? <BottomNav view={view} onChange={changeView} onNew={openNew} /> : null}

      <CatCompanion
        layout={layout}
        nightMode={themeMode === 'dark'}
        onOpenFocus={openFocusFromCat}
        onStartFocus={startFocusFromCat}
        onRelax={relaxFromCat}
        onNotice={showToast}
      />

      {sheet?.kind === 'schedule' ? (
        <ScheduleSheet
          key={`${sheet.initial?.id ?? 'create'}:${sheet.edit ? 'edit' : 'view'}`}
          initial={sheet.initial}
          today={today}
          prefill={sheet.prefill}
          startInEdit={sheet.edit}
          onClose={closeSheet}
          onSaved={handleScheduleSaved}
          onDelete={handleScheduleDelete}
          onRequestPermission={requestNotificationPermission}
          onQuickToggle={(s) => toggleScheduleQuick(s, true)}
          onQuickPostpone={(s) => postponeScheduleToTomorrow(s, true)}
        />
      ) : null}

      {sheet?.kind === 'anniversary' ? (
        <AnniversarySheet
          key={sheet.initial?.id ?? 'create'}
          initial={sheet.initial}
          today={today}
          onClose={closeSheet}
          onSaved={handleAnniversarySaved}
          onDelete={handleAnniversaryDelete}
          onTogglePin={handleAnniversaryTogglePin}
          onAddToWidget={handleAnniversaryAddToWidget}
          canAddToWidget={supportsNativeAnniversaryWidgetPin()}
          onRequestPermission={requestNotificationPermission}
        />
      ) : null}

      {sheet?.kind === 'moment' ? (
        <MomentSheet
          key={sheet.initial?.id ?? 'create'}
          initial={sheet.initial}
          onClose={closeSheet}
          onSaved={handleMomentSaved}
          onDelete={handleMomentDelete}
        />
      ) : null}

      {sheet?.kind === 'trash' ? (
        <TrashSheet onClose={closeSheet} onChanged={() => void reloadAll({ quiet: true })} />
      ) : null}

      {sheet?.kind === 'record-section' ? (
        <RecordSectionSheet
          key={sheet.initial?.id ?? 'create-section'}
          initial={sheet.initial}
          onClose={closeSheet}
          onSaved={handleRecordSectionSaved}
          onDelete={handleRecordSectionDelete}
        />
      ) : null}

      {sheet?.kind === 'record-entry' ? (
        <RecordEntrySheet
          key={sheet.initial?.id ?? `new-${sheet.section.id}`}
          section={sheet.section}
          initial={sheet.initial}
          today={today}
          onClose={closeSheet}
          onSaved={handleRecordEntrySaved}
          onDelete={handleRecordEntryDelete}
        />
      ) : null}

      {sheet?.kind === 'restore' ? (
        <RestoreSheet
          preview={sheet.plan.preview}
          source={sheet.source}
          chunkAnalysis={sheet.chunkAnalysis}
          busy={restoreBusy}
          refreshBusy={restoreRefreshBusy}
          needsRefreshRetry={restoreRefreshFailed}
          error={restoreError}
          onClose={closeSheet}
          onConfirm={() => void handleRestoreConfirm()}
          onRetryRefresh={() => void handleRestoreRefreshRetry()}
        />
      ) : null}

      {sheet?.kind === 'restore-multi' ? (
        <RestoreMultiSheet
          files={sheet.files}
          summaries={sheet.summaries}
          chunkAnalysis={sheet.chunkAnalysis}
          busy={restoreBusy}
          refreshBusy={restoreRefreshBusy}
          needsRefreshRetry={restoreRefreshFailed}
          progress={restoreProgress}
          error={restoreError}
          onClose={closeSheet}
          onConfirm={() => void handleRestoreMultiConfirm()}
          onRetryRefresh={() => void handleRestoreRefreshRetry()}
        />
      ) : null}

      {toast ? (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction ? (
            <button
              type="button"
              onClick={() => {
                const action = toast.onAction;
                setToast(null);
                action?.();
              }}
            >
              {toast.actionLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
