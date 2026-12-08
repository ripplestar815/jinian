import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import type { View } from './components/BottomNav';
import { TodayView } from './components/TodayView';
import { AllView } from './components/AllView';
import { MemoView } from './components/MemoView';
import { RecordsView } from './components/RecordsView';
import { RecordSectionView } from './components/RecordSectionView';
import { MomentsView } from './components/MomentsView';
import { SettingsView } from './components/SettingsView';
import { ScheduleSheet } from './components/ScheduleSheet';
import { MemoSheet } from './components/MemoSheet';
import { MomentSheet } from './components/MomentSheet';
import { RecordSectionSheet } from './components/RecordSectionSheet';
import { RecordEntrySheet } from './components/RecordEntrySheet';
import { TrashSheet } from './components/TrashSheet';
import { RestoreSheet } from './components/RestoreSheet';
import { RestoreMultiSheet } from './components/RestoreMultiSheet';
import {
  useMemos,
  useMoments,
  useRecordEntries,
  useRecordSections,
  useSchedules,
  useToday,
} from './hooks/useStore';
import {
  dailyDoneDays,
  isArchivedOn,
  isOverdueOn,
  isPendingOn,
} from './lib/completion';
import { endDateOf, isActiveOn, toISO } from './lib/date';
import { isNativePlatform } from './lib/platform/env';
import {
  openNativeNotificationSettings,
  requestNativeNotificationPermission,
  saveTextFile,
  sendNativeTestReminder,
  syncNativeReminders,
  takeNativeLaunchIntent,
} from './lib/platform/native';
import type { LaunchIntentPayload } from './lib/platform/native';
import { buildReminderPlan } from './lib/reminders';
import { EXIT_HINT, EXIT_WINDOW_MS, planBack, runBackCloser } from './lib/back';
import {
  applyRestore,
  collectLocal,
  formatSize,
  importBackupSequence,
  parseBackup,
  previewRestore,
  splitBackup,
} from './lib/backup';
import type { BackupPayload, RestorePreview } from './lib/backup';
import { readBackground } from './lib/background';
import { getDeviceId, getDeviceName } from './lib/device';
import { readPreference } from './lib/theme';
import { loadTrash, purgeExpired, trashSectionWithEntries } from './lib/trash';
import {
  sortByPriority,
  sortCompleted,
  sortCompletedMemos,
  sortMemos,
  sortMoments,
  sortPast,
} from './lib/sort';
import type { Memo, Moment, RecordEntry, RecordSection, Schedule } from './types';

type SheetState =
  | { kind: 'schedule'; initial: Schedule | null; prefill?: string }
  | { kind: 'memo'; initial: Memo | null; prefill?: { title: string; body: string } }
  | { kind: 'moment'; initial: Moment | null }
  | { kind: 'record-section'; initial: RecordSection | null }
  | { kind: 'record-entry'; section: RecordSection; initial: RecordEntry | null }
  | { kind: 'trash' }
  | { kind: 'restore-multi'; files: File[] }
  | {
      kind: 'restore';
      payload: BackupPayload;
      preview: RestorePreview;
      source: { deviceName: string; exportedAt: string };
    };

interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export default function App() {
  const today = useToday();
  const {
    schedules,
    ready: schedulesReady,
    loadError: scheduleError,
    saveSchedule,
    removeSchedule,
    removeSchedules,
    reloadSchedules,
  } = useSchedules();
  const {
    memos,
    ready: memosReady,
    loadError: memoError,
    saveMemo,
    removeMemo,
    removeMemos,
    reloadMemos,
  } = useMemos();
  const {
    moments,
    ready: momentsReady,
    loadError: momentError,
    saveMoment,
    removeMoment,
    reloadMoments,
  } = useMoments();
  const {
    sections: recordSections,
    ready: sectionsReady,
    loadError: sectionError,
    saveSection,
    dropSections,
    reloadSections,
  } = useRecordSections();
  const {
    entries: recordEntries,
    ready: entriesReady,
    loadError: entryError,
    saveEntry,
    removeEntry,
    dropEntries,
    reloadEntries,
  } = useRecordEntries();

  const [view, setView] = useState<View>('today');
  const viewRef = useRef<View>(view);
  /** 点通知进来时这条日程该落在哪个视图：今天有就今天，否则去「全部」 */
  const launchViewRef = useRef<(id: string) => View>(() => 'today');
  launchViewRef.current = (id: string): View => {
    const target = schedules.find((s) => s.id === id);
    if (!target) return 'today';
    return isActiveOn(target.startDate, target.durationDays, today) ? 'today' : 'all';
  };
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [allTab, setAllTab] = useState<'open' | 'completed'>('open');
  const [memoTab, setMemoTab] = useState<'open' | 'completed'>('open');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [trashCount, setTrashCount] = useState(0);
  /** 从通知点进来时高亮的那条日程；几秒后自动清空 */
  const [flashId, setFlashId] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreProgress, setRestoreProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [reminderSync, setReminderSync] = useState<{
    published: number;
    confirmed: number;
    allowed: boolean;
    agentBlocked: boolean;
    local: number;
    error: string | null;
  } | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const scrolls = useRef<Record<View, number>>({
    today: 0,
    all: 0,
    moments: 0,
    memo: 0,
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

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  /** 申请系统通知权限（只有 App 里有意义） */
  const requestNotificationPermission = useCallback(async (): Promise<boolean> => {
    if (!isNativePlatform()) return false;
    try {
      return await requestNativeNotificationPermission();
    } catch {
      return false;
    }
  }, []);

  /** 授权弹窗被拒之后，打开系统「通知设置」半模态窗口（API 13+） */
  const openNotificationSettings = useCallback(async (): Promise<boolean> => {
    if (!isNativePlatform()) return false;
    try {
      return await openNativeNotificationSettings();
    } catch {
      return false;
    }
  }, []);

  /** 设置页的「发测试提醒」：1 分钟后真的弹一条，确认通知链路通 */
  const sendTestReminder = useCallback(async () => {
    if (!isNativePlatform()) throw new Error('网页版没有系统通知，装到手机上再试');
    await sendNativeTestReminder();
    showToast('测试提醒已排队，约 1 分钟后弹出', undefined, undefined, 6000);
  }, [showToast]);

  // 日程一有变化（新增 / 编辑 / 完成 / 删除 / 导入）就把提醒计划整体重排给系统。
  // 原生侧是「先全清再逐条登记」，所以这里直接推全量、不用做增量 diff。
  useEffect(() => {
    if (!isNativePlatform() || !schedulesReady) return;
    const plan = buildReminderPlan(schedules, { today });
    const timer = window.setTimeout(() => {
      void syncNativeReminders(plan)
        .then((result) =>
          setReminderSync({
            published: result.published,
            confirmed: result.confirmed,
            allowed: result.allowed,
            agentBlocked: result.agentBlocked === true,
            local: result.local ?? 0,
            error: result.error ? result.error : null,
          }),
        )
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
  }, [schedulesReady, schedules, today]);

  // Service Worker 发现新版本时提示刷新；首装没有 controller，不会弹
  useEffect(() => {
    const onUpdate = () =>
      showToast('新版本已就绪', '刷新', () => window.location.reload(), 8000);
    window.addEventListener('quick-do:update-ready', onUpdate);
    return () => window.removeEventListener('quick-do:update-ready', onUpdate);
  }, [showToast]);

  /** 启动时清掉超过 30 天的回收站条目，并把条数读出来 */
  const refreshTrash = useCallback(async () => {
    try {
      await purgeExpired();
      const list = await loadTrash();
      setTrashCount(list.length);
    } catch {
      /* 读不到就不显示计数，不影响主流程 */
    }
  }, []);

  useEffect(() => {
    void refreshTrash();
  }, [refreshTrash]);

  /** 回收站里恢复 / 清空之后，列表和计数一起刷新 */
  const refreshAfterTrash = useCallback(async () => {
    await Promise.all([
      reloadSchedules(),
      reloadMemos(),
      reloadMoments(),
      reloadSections(),
      reloadEntries(),
    ]);
    await refreshTrash();
  }, [
    reloadSchedules,
    reloadMemos,
    reloadMoments,
    reloadSections,
    reloadEntries,
    refreshTrash,
  ]);

  // 记录当前页，供返回时保存滚动位置
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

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
      // 分区详情里的滚动位置不覆盖分区列表的
      if (mainRef.current && !(view === 'records' && sectionId)) {
        scrolls.current[view] = mainRef.current.scrollTop;
      }
      setSectionId(null);
      setView(next);
    },
    [view, sectionId, closeSection],
  );

  /**
   * 通知点进来：切到「今天」高亮对应那条。
   * 冷启动从原生一次取（take），热启动由 EntryAbility 调 window.__qdLaunch 推过来。
   */
  useEffect(() => {
    const openFromLaunch = (payload: LaunchIntentPayload) => {
      if (!payload.scheduleId) return;
      setSheet(null);
      setSectionId(null);
      const targetView: View = launchViewRef.current(payload.scheduleId);
      if (viewRef.current !== targetView) {
        setView(targetView);
      }
      if (mainRef.current) mainRef.current.scrollTop = 0;
      setFlashId(payload.scheduleId);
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

  // 高亮闪一下就好，别一直亮着
  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  useLayoutEffect(() => {
    const el = mainRef.current;
    if (el) el.scrollTop = scrolls.current[view];
  }, [view]);

  // 进入分区从顶部读，退回列表回到原来位置
  useLayoutEffect(() => {
    if (view !== 'records') return;
    const el = mainRef.current;
    if (el) el.scrollTop = sectionId ? 0 : scrolls.current.records;
  }, [view, sectionId]);

  const todayItems = useMemo(
    () => schedules.filter((s) => isPendingOn(s, today)).sort(sortByPriority),
    [schedules, today],
  );
  const upcoming = useMemo(
    () =>
      schedules
        .filter((s) => !isArchivedOn(s, today) && !isOverdueOn(s, today))
        .sort(sortByPriority),
    [schedules, today],
  );
  const expired = useMemo(
    () => schedules.filter((s) => isOverdueOn(s, today)).sort(sortPast),
    [schedules, today],
  );
  const completed = useMemo(
    () => schedules.filter((s) => isArchivedOn(s, today)).sort(sortCompleted),
    [schedules, today],
  );
  // 今天原本有效、且今天被勾掉的条数，用于「今天都完成了」的空状态
  const completedToday = useMemo(
    () =>
      schedules.filter((s) => {
        if (!isActiveOn(s.startDate, s.durationDays, today)) return false;
        if (s.completionMode === 'daily') return dailyDoneDays(s).includes(today);
        return s.completedAt !== null && toISO(new Date(s.completedAt)) === today;
      }).length,
    [schedules, today],
  );
  const openMemos = useMemo(
    () => memos.filter((m) => m.completedAt === null).sort(sortMemos),
    [memos],
  );
  const completedMemos = useMemo(
    () => memos.filter((m) => m.completedAt !== null).sort(sortCompletedMemos),
    [memos],
  );
  const sortedMoments = useMemo(() => [...moments].sort(sortMoments), [moments]);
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

  const openSheet = (state: SheetState) => {
    setToast(null);
    setSheet(state);
  };

  /** 关面板 */
  const closeSheet = useCallback(() => {
    setSheet(null);
  }, []);

  /** 回到「今天」：其他页面 / 分区详情都走这里，一次到位 */
  const goToday = useCallback(() => {
    if (mainRef.current && !(viewRef.current === 'records' && sectionRef.current)) {
      scrolls.current[viewRef.current] = mainRef.current.scrollTop;
    }
    setSheet(null);
    setSectionId(null);
    setView('today');
  }, []);

  /**
   * 侧滑 / 返回键：原生不自己退历史，一律把决定权交给这里。
   * 返回 'exit' 才真的退出 App，'handled' 表示页面已经处理掉了。
   */
  useEffect(() => {
    const onBack = (): string => {
      // portal 出来的浮层（背景裁剪等）优先关掉
      if (runBackCloser()) return 'handled';
      const plan = planBack(
        {
          sheetOpen: sheetRef.current !== null,
          view: viewRef.current,
          sectionId: sectionRef.current,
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

  const openNew = () => {
    if (view === 'memo') openSheet({ kind: 'memo', initial: null });
    else if (view === 'moments') openSheet({ kind: 'moment', initial: null });
    else if (view === 'records') {
      if (currentSection) openSheet({ kind: 'record-entry', section: currentSection, initial: null });
      else openSheet({ kind: 'record-section', initial: null });
    } else openSheet({ kind: 'schedule', initial: null });
  };

  const handleScheduleSaved = async (schedule: Schedule, isNew: boolean) => {
    await saveSchedule(schedule);
    if (mainRef.current) scrolls.current[view] = mainRef.current.scrollTop;
    closeSheet();
    const visibleHere =
      view === 'today'
        ? isActiveOn(schedule.startDate, schedule.durationDays, today)
        : endDateOf(schedule.startDate, schedule.durationDays) >= today;
    if (isNew && !visibleHere) {
      showToast('已保存', '查看', () => openSheet({ kind: 'schedule', initial: schedule }));
    } else {
      showToast('已保存');
    }
  };

  const handleMemoSaved = async (memo: Memo) => {
    await saveMemo(memo);
    closeSheet();
    showToast('已保存');
  };

  const handleScheduleDelete = async (id: string) => {
    await removeSchedule(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void refreshTrash();
  };

  const handleMemoDelete = async (id: string) => {
    await removeMemo(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void refreshTrash();
  };

  /** 一次清空「已完成」的日程：整批进回收站，回到回收站能逐条找回 */
  const handleClearCompletedSchedules = async () => {
    const ids = completed.map((s) => s.id);
    if (ids.length === 0) return;
    const count = await removeSchedules(ids);
    if (count === 0) return;
    void refreshTrash();
    showToast(`已清空 ${count} 条已完成`, '回收站', () => openSheet({ kind: 'trash' }), 6000);
  };

  /** 同上，备忘那份 */
  const handleClearCompletedMemos = async () => {
    const ids = completedMemos.map((m) => m.id);
    if (ids.length === 0) return;
    const count = await removeMemos(ids);
    if (count === 0) return;
    void refreshTrash();
    showToast(`已清空 ${count} 条已完成`, '回收站', () => openSheet({ kind: 'trash' }), 6000);
  };

  const handleMomentSaved = async (moment: Moment) => {
    await saveMoment(moment);
    closeSheet();
    showToast('已保存');
  };

  const handleMomentDelete = async (id: string) => {
    await removeMoment(id);
    showToast('已删除', '回收站', () => openSheet({ kind: 'trash' }), 6000);
    void refreshTrash();
  };

  const handleRecordSectionSaved = async (section: RecordSection, isNew: boolean) => {
    await saveSection(section);
    closeSheet();
    showToast(isNew ? '分区已创建，点进去记第一笔' : '已保存');
  };

  /** 删分区：分区和它的记录在同一个事务里进回收站，然后面板 + 分区页一起退出 */
  const handleRecordSectionDelete = async (id: string) => {
    const section = recordSections.find((item) => item.id === id);
    if (!section) return;
    const children = recordEntries.filter((entry) => entry.sectionId === id);
    // 一次事务写完，中途被杀也只会是「都没删」或「都删了」，不会留下半删状态
    await trashSectionWithEntries(section, children);
    dropSections([id]);
    dropEntries(children.map((entry) => entry.id));
    // 分区和它的记录一起进回收站：面板和分区详情一起关掉，回到分区列表
    setSheet(null);
    setSectionId(null);
    void refreshTrash();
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
    void refreshTrash();
  };

  /** 按年份把备份切成若干份：网页依次下载，App 逐个交给系统保存器 */
  async function exportBackup() {
    try {
      const local = await collectLocal();
      const chunks = splitBackup({
        ...local,
        deviceId: await getDeviceId(),
        deviceName: getDeviceName(),
        settings: { theme: readPreference(), background: readBackground() },
      });
      const totalSize = chunks.reduce((sum, chunk) => sum + chunk.size, 0);

      // ArkWeb 里 <a download> 不生效，必须交给原生文件选择器
      if (isNativePlatform()) {
        let saved = 0;
        try {
          for (const chunk of chunks) {
            await saveTextFile(chunk.name, chunk.text);
            saved += 1;
          }
        } catch (e) {
          if (saved > 0) {
            showToast(`已保存 ${saved}/${chunks.length} 个文件，其余未保存`);
            return;
          }
          throw e;
        }
        showToast(
          chunks.length > 1
            ? `已保存 ${chunks.length} 个备份文件（共约 ${formatSize(totalSize)}）`
            : '备份已保存',
          undefined,
          undefined,
          6000,
        );
        return;
      }

      for (const [index, chunk] of chunks.entries()) {
        const blob = new Blob([chunk.text], {
          type: 'application/json',
        });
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
      showToast(
        chunks.length > 1
          ? `已导出 ${chunks.length} 个备份文件（共约 ${formatSize(totalSize)}）`
          : '备份已导出',
        undefined,
        undefined,
        6000,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导出失败，请重试');
    }
  }

  /** 选到备份文件：单文件先预演，多文件（分批备份）走批量合并 */
  async function handleRestoreFiles(files: File[]) {
    if (files.length === 0) return;
    if (files.length === 1) {
      try {
        const text = await files[0].text();
        const payload = parseBackup(text);
        const preview = await previewRestore(payload);
        setRestoreError(null);
        openSheet({
          kind: 'restore',
          payload,
          preview,
          source: { deviceName: payload.deviceName, exportedAt: payload.exportedAt },
        });
      } catch (e) {
        showToast(e instanceof Error ? e.message : '读取备份失败', undefined, undefined, 6000);
      }
      return;
    }
    setRestoreError(null);
    setRestoreProgress(null);
    openSheet({ kind: 'restore-multi', files });
  }

  async function handleRestoreConfirm() {
    if (sheet?.kind !== 'restore') return;
    setRestoreBusy(true);
    setRestoreError(null);
    try {
      const preview = await applyRestore(sheet.payload);
      await Promise.all([
        reloadSchedules(),
        reloadMemos(),
        reloadMoments(),
        reloadSections(),
        reloadEntries(),
      ]);
      await refreshTrash();
      closeSheet();
      showToast(
        `已恢复：新增 ${preview.total.inserted} · 更新 ${preview.total.updated} · 删除 ${preview.total.removed}`,
        undefined,
        undefined,
        6000,
      );
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : '恢复失败，请重试');
    } finally {
      setRestoreBusy(false);
    }
  }

  /** 分批备份：逐个文件解析并合并，每个文件一个事务，最后汇总条数 */
  async function handleRestoreMultiConfirm() {
    if (sheet?.kind !== 'restore-multi') return;
    const files = sheet.files;
    setRestoreBusy(true);
    setRestoreError(null);
    setRestoreProgress({ done: 0, total: files.length });
    try {
      async function* payloads() {
        for (const file of files) {
          const text = await file.text();
          yield parseBackup(text);
        }
      }
      const summary = await importBackupSequence(payloads(), (done) => {
        setRestoreProgress({ done, total: files.length });
      });
      await Promise.all([
        reloadSchedules(),
        reloadMemos(),
        reloadMoments(),
        reloadSections(),
        reloadEntries(),
      ]);
      await refreshTrash();
      closeSheet();
      setRestoreProgress(null);
      showToast(
        `已恢复 ${summary.files} 个文件：新增 ${summary.preview.total.inserted} · 更新 ${summary.preview.total.updated} · 删除 ${summary.preview.total.removed}`,
        undefined,
        undefined,
        7000,
      );
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : '恢复失败，请重试');
    } finally {
      setRestoreBusy(false);
    }
  }

  /** 勾选完成 / 取消完成；勾错时给一次撤销机会 */
  async function toggleDone(schedule: Schedule, done: boolean, allowUndo = true) {
    const next: Schedule = {
      ...schedule,
      completedAt: done ? Date.now() : null,
      updatedAt: Date.now(),
    };
    try {
      await saveSchedule(next);
    } catch {
      showToast('操作失败，请重试');
      return;
    }
    if (allowUndo) {
      showToast(done ? '已完成' : '已恢复', '撤销', () => {
        void toggleDone(next, !done, false);
      });
    }
  }

  /** 每天打卡：勾/取消某一天 */
  async function toggleDay(schedule: Schedule, date: string, allowUndo = true) {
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
      return;
    }
    if (allowUndo) {
      showToast(has ? '已取消打卡' : '已打卡', '撤销', () => {
        void toggleDay(next, date, false);
      });
    }
  }

  /** 备忘勾选完成 / 取消完成 */
  async function toggleMemoDone(memo: Memo, done: boolean, allowUndo = true) {
    const next: Memo = {
      ...memo,
      completedAt: done ? Date.now() : null,
      updatedAt: Date.now(),
    };
    try {
      await saveMemo(next);
    } catch {
      showToast('操作失败，请重试');
      return;
    }
    if (allowUndo) {
      showToast(done ? '已完成' : '已恢复', '撤销', () => {
        void toggleMemoDone(next, !done, false);
      });
    }
  }

  /** 日程 → 备忘：保留用户敲的原句，日期词留给备忘正文 */
  const switchToMemo = (payload: { title: string; raw: string; details: string }) => {
    const text = [payload.raw.trim() || payload.title.trim(), payload.details.trim()]
      .filter(Boolean)
      .join('\n\n');
    setSheet({ kind: 'memo', initial: null, prefill: { title: '', body: text } });
  };

  /** 备忘 → 日程：标题和正文首行都带过去，解析器会把日期词认出来 */
  const switchToSchedule = (payload: { title: string; body: string }) => {
    const title = payload.title.trim();
    const firstLine = payload.body
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
    const parts = [title, firstLine].filter(Boolean);
    const text = parts[0] === parts[1] ? parts[0] : parts.join(' ');
    setSheet({ kind: 'schedule', initial: null, prefill: text });
  };

  const loadError =
    scheduleError ?? memoError ?? momentError ?? sectionError ?? entryError;

  return (
    <div className="app">
      <main className="main" ref={mainRef}>
        <div className="view" key={view}>
        {loadError ? <p className="err">{loadError}</p> : null}
        {view === 'today' ? (
          <TodayView
            today={today}
            schedules={todayItems}
            completedToday={completedToday}
            loading={!schedulesReady}
            onOpen={(s) => openSheet({ kind: 'schedule', initial: s })}
            onToggleDone={(s) => {
              if (s.completionMode === 'daily') void toggleDay(s, today);
              else void toggleDone(s, true);
            }}
            onNew={openNew}
            flashId={flashId}
          />
        ) : null}
        {view === 'all' ? (
          <AllView
            today={today}
            upcoming={upcoming}
            expired={expired}
            completed={completed}
            tab={allTab}
            onTab={setAllTab}
            loading={!schedulesReady}
            onOpen={(s) => openSheet({ kind: 'schedule', initial: s })}
            onToggleOpen={(s) => {
              if (s.completionMode === 'daily') void toggleDay(s, today);
              else void toggleDone(s, true);
            }}
            onToggleCompleted={(s) => void toggleDone(s, false)}
            onClearCompleted={handleClearCompletedSchedules}
            onNew={openNew}
            flashId={flashId}
          />
        ) : null}
        {view === 'memo' ? (
          <MemoView
            openMemos={openMemos}
            completedMemos={completedMemos}
            tab={memoTab}
            onTab={setMemoTab}
            loading={!memosReady}
            onOpen={(m) => openSheet({ kind: 'memo', initial: m })}
            onToggleDone={(m, done) => void toggleMemoDone(m, done)}
            onClearCompleted={handleClearCompletedMemos}
            onNew={openNew}
          />
        ) : null}
        {view === 'moments' ? (
          <MomentsView
            moments={sortedMoments}
            loading={!momentsReady}
            onOpen={(m) => openSheet({ kind: 'moment', initial: m })}
            onNew={openNew}
          />
        ) : null}
        {view === 'records' ? (
          currentSection ? (
            <RecordSectionView
              section={currentSection}
              entries={sectionEntries}
              loading={!entriesReady}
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
              loading={!sectionsReady}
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
              memos: memos.length,
              moments: moments.length,
              sections: recordSections.length,
              entries: recordEntries.length,
            }}
            trashCount={trashCount}
            onExport={exportBackup}
            onRestoreFiles={handleRestoreFiles}
            onOpenTrash={() => openSheet({ kind: 'trash' })}
            reminderNative={isNativePlatform()}
            reminders={reminderSync}
            onRequestNotification={requestNotificationPermission}
            onOpenNotificationSettings={openNotificationSettings}
            onTestReminder={sendTestReminder}
          />
        ) : null}
        </div>
      </main>

      <BottomNav view={view} onChange={changeView} onNew={openNew} />

      {sheet?.kind === 'schedule' ? (
        <ScheduleSheet
          key={sheet.initial?.id ?? 'create'}
          initial={sheet.initial}
          today={today}
          prefill={sheet.prefill}
          onClose={closeSheet}
          onSaved={handleScheduleSaved}
          onDelete={handleScheduleDelete}
          onSwitchKind={switchToMemo}
          onRequestPermission={requestNotificationPermission}
        />
      ) : null}

      {sheet?.kind === 'memo' ? (
        <MemoSheet
          key={sheet.initial?.id ?? 'create'}
          initial={sheet.initial}
          prefill={sheet.prefill}
          onClose={closeSheet}
          onSaved={handleMemoSaved}
          onDelete={handleMemoDelete}
          onSwitchKind={switchToSchedule}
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
        <TrashSheet onClose={closeSheet} onChanged={() => void refreshAfterTrash()} />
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
          preview={sheet.preview}
          source={sheet.source}
          busy={restoreBusy}
          error={restoreError}
          onClose={closeSheet}
          onConfirm={() => void handleRestoreConfirm()}
        />
      ) : null}

      {sheet?.kind === 'restore-multi' ? (
        <RestoreMultiSheet
          files={sheet.files}
          busy={restoreBusy}
          progress={restoreProgress}
          error={restoreError}
          onClose={closeSheet}
          onConfirm={() => void handleRestoreMultiConfirm()}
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
