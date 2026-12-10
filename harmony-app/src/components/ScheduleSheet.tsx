import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { nextWeekday, parseScheduleInput } from '../lib/parse';
import type { ParseError } from '../lib/parse';
import { addDays, diffDays, formatMD, formatYMD, fromISO, toISO } from '../lib/date';
import {
  DEFAULT_PRIORITY,
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  bandNameOf,
  levelVar,
} from '../lib/priority';
import { defaultReminder } from '../types';
import type { CompletionMode, Priority, Schedule } from '../types';
import { newId } from '../lib/id';
import { isNativePlatform } from '../lib/platform/env';
import { describeReminder, reminderSlotOf } from '../lib/reminders';
import { buildScheduleDetail } from '../lib/schedule-detail';
import { TimePicker } from './TimePicker';
import { DatePicker } from './DatePicker';

interface Draft {
  id: string | null;
  raw: string;
  title: string;
  details: string;
  startDate: string;
  durationText: string;
  priority: Priority;
  completionMode: CompletionMode;
  titleDirty: boolean;
  startDirty: boolean;
  durationDirty: boolean;
  reminder: Schedule['reminder'];
  /** 用户是否手动改过提醒；手动改过后不再跟随一句话里的时刻自动联动 */
  reminderDirty: boolean;
  parseError: ParseError;
  yearInferred: boolean;
}

const DRAFTS = new Map<string, Draft>();

export interface SwitchPayload {
  title: string;
  raw: string;
  details: string;
}

interface Props {
  initial: Schedule | null;
  today: string;
  /** 「改为备忘」时带过来的内容，只在新建时使用 */
  prefill?: string;
  onClose: () => void;
  onSaved: (schedule: Schedule, isNew: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSwitchKind: (payload: SwitchPayload) => void;
  /** 开启提醒时申请系统通知权限；不传则按「已授权」处理 */
  onRequestPermission?: () => Promise<boolean>;
}

function createDraft(today: string, raw = ''): Draft {
  const parsed = raw ? parseScheduleInput(raw, today) : null;
  const reminder = parsed?.reminderTime
    ? { ...defaultReminder(), enabled: true, status: 'pending' as const, time: parsed.reminderTime }
    : defaultReminder();
  return {
    id: null,
    raw,
    title: parsed?.title ?? '',
    details: '',
    startDate: parsed?.startDate ?? today,
    durationText: parsed?.durationDays ? String(parsed.durationDays) : '1',
    priority: DEFAULT_PRIORITY,
    completionMode: 'once',
    titleDirty: false,
    startDirty: false,
    durationDirty: false,
    reminder,
    reminderDirty: false,
    parseError: parsed?.error ?? null,
    yearInferred: parsed?.yearInferred ?? false,
  };
}

function fromSchedule(s: Schedule): Draft {
  return {
    id: s.id,
    raw: '',
    title: s.title,
    details: s.details ?? '',
    startDate: s.startDate,
    durationText: String(s.durationDays),
    priority: s.priority,
    completionMode: s.completionMode ?? 'once',
    titleDirty: true,
    startDirty: true,
    durationDirty: true,
    reminder: { ...s.reminder },
    reminderDirty: true,
    parseError: null,
    yearInferred: false,
  };
}

function shiftYear(iso: string, delta: number): string {
  const d = fromISO(iso);
  d.setFullYear(d.getFullYear() + delta);
  return toISO(d);
}

export function ScheduleSheet({
  initial,
  today,
  prefill,
  onClose,
  onSaved,
  onDelete,
  onSwitchKind,
  onRequestPermission,
}: Props) {
  const key = initial ? initial.id : 'create';
  const [draft, setDraft] = useState<Draft>(() => {
    if (prefill !== undefined) return createDraft(today, prefill);
    return DRAFTS.get(key) ?? (initial ? fromSchedule(initial) : createDraft(today));
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showTitleError, setShowTitleError] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [reminderPermissionError, setReminderPermissionError] = useState<string | null>(null);
  /** 手选的结束日；非法（早于开始日 / 超上限）时先留在这里并报错 */
  const [endOverride, setEndOverride] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const reminderNative = isNativePlatform();
  const sheetRef = useRef<HTMLElement | null>(null);
  const rawRef = useRef<HTMLInputElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);
  const endRef = useRef<HTMLButtonElement | null>(null);
  const durationRef = useRef<HTMLInputElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const isCreate = !initial;
  /** 点开已有的日程先看详情，点「编辑」才进表单（和随感预览一致） */
  const [mode, setMode] = useState<'view' | 'edit'>(() => (initial ? 'view' : 'edit'));
  const viewing = !isCreate && mode === 'view';
  const detail = useMemo(
    () => (viewing && initial ? buildScheduleDetail(initial, today) : null),
    [viewing, initial, today],
  );

  useEffect(() => {
    // 只看详情不往草稿缓存里写，免得把打开时的快照留成后续「编辑」的旧值
    if (!viewing) DRAFTS.set(key, draft);
  }, [key, draft, viewing]);

  useDialogFocus(sheetRef, viewing ? editButtonRef : isCreate ? rawRef : titleRef);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const durationDays = Number.parseInt(draft.durationText, 10);
  const durationValid =
    /^\d+$/.test(draft.durationText.trim()) && durationDays >= 1 && durationDays <= 3650;
  const titleValid = draft.title.trim().length > 0;
  const dateBlocked =
    draft.parseError?.code === 'invalid-date' || draft.parseError?.code === 'conflict';
  /** 结束日由「开始日 + 天数」推出来；用户手选过就以手选的为准 */
  const endDate =
    endOverride ?? (durationValid ? addDays(draft.startDate, durationDays - 1) : draft.startDate);

  const preview = useMemo(() => {
    if (!durationValid) return '持续天数为 1–3650 之间的整数';
    const start = formatYMD(draft.startDate);
    if (durationDays === 1) return `${start} · 1 天`;
    return `${start}–${formatMD(addDays(draft.startDate, durationDays - 1))} · ${durationDays} 天`;
  }, [draft.startDate, durationDays, durationValid]);

  function handleRaw(value: string) {
    const result = parseScheduleInput(value, today);
    setEndOverride(null);
    setEndError(null);
    setDraft((d) => {
      const next: Draft = {
        ...d,
        raw: value,
        title: d.titleDirty ? d.title : result.title,
        // 只保留「用户手动选过」的日期/天数；把带日期的句子改成不带日期的句子时，
        // 自动解析出来的旧日期要回到今天，而不是留在草稿里
        startDate: d.startDirty ? d.startDate : (result.startDate ?? today),
        durationText: d.durationDirty
          ? d.durationText
          : result.durationDays
            ? String(result.durationDays)
            : '1',
        parseError: result.error,
        yearInferred: result.yearInferred,
      };
      // 提醒没被手动改过时，跟随一句话里的时刻开关
      if (!d.reminderDirty) {
        next.reminder = result.reminderTime
          ? { ...d.reminder, enabled: true, status: 'pending', time: result.reminderTime }
          : defaultReminder();
      }
      return next;
    });
  }

  function pickStart(iso: string) {
    setEndOverride(null);
    setEndError(null);
    setDraft((d) => ({ ...d, startDate: iso, startDirty: true, parseError: null }));
  }

  /** 手填天数：结束日跟着挪 */
  function typeDuration(text: string) {
    setEndOverride(null);
    setEndError(null);
    setDraft((d) => ({ ...d, durationText: text, durationDirty: true }));
  }

  /** 手选结束日：天数跟着算（含开始日） */
  function pickEnd(iso: string) {
    const days = diffDays(draft.startDate, iso) + 1;
    if (days < 1) {
      setEndOverride(iso);
      setEndError('结束日不能早于开始日');
      return;
    }
    if (days > 3650) {
      setEndOverride(iso);
      setEndError('持续天数最多 3650 天');
      return;
    }
    setEndOverride(null);
    setEndError(null);
    setDraft((d) => ({ ...d, durationText: String(days), durationDirty: true }));
  }

  function setReminder(patch: Partial<Schedule['reminder']>) {
    setDraft((d) => ({
      ...d,
      reminderDirty: true,
      reminder: { ...d.reminder, ...patch },
    }));
  }

  /** 开启提醒时顺手申请一次通知权限；关掉时清掉提示 */
  async function toggleReminder() {
    const next = !draft.reminder.enabled;
    setReminder({ enabled: next, status: next ? 'pending' : 'off' });
    if (!next) {
      setReminderPermissionError(null);
      return;
    }
    if (!reminderNative || !onRequestPermission) return;
    setPermissionBusy(true);
    try {
      const allowed = await onRequestPermission();
      setReminderPermissionError(
        allowed ? null : '系统通知没开，到点不会弹。去「设置 → 通知和状态栏 → 记念」里打开。',
      );
    } catch {
      setReminderPermissionError('申请通知权限失败，可在设置页重试。');
    } finally {
      setPermissionBusy(false);
    }
  }

  /** 保存前先按当前草稿预览「第一次什么时候响」 */
  const reminderPreview = useMemo(() => {
    if (!draft.reminder.enabled || !durationValid) return null;
    const pseudo: Schedule = {
      id: 'preview',
      title: draft.title.trim() || '这条日程',
      details: draft.details,
      startDate: draft.startDate,
      durationDays,
      priority: draft.priority,
      reminder: draft.reminder,
      completionMode: draft.completionMode,
      completedAt: null,
      completedDays: draft.completionMode === 'daily' ? (initial?.completedDays ?? []) : [],
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
    };
    const slot = reminderSlotOf(pseudo, { today });
    return slot
      ? `首次提醒：${describeReminder(slot, today)}`
      : '这个时间已经过去，改个更晚的时间才会提醒';
  }, [draft, durationValid, durationDays, initial, today]);

  function focusField(el: HTMLElement | null) {
    if (!el) return;
    el.focus();
    el.scrollIntoView({ block: 'center', behavior: 'auto' });
  }

  async function handleSave() {
    if (!titleValid || dateBlocked || !durationValid || endError) {
      setShowTitleError(true);
      if (!titleValid) focusField(titleRef.current);
      else if (dateBlocked) focusField(startRef.current);
      else if (endError) focusField(endRef.current);
      else focusField(durationRef.current);
      return;
    }
    const now = Date.now();
    // 改了完成方式就清掉旧的完成记录，避免「整体完成」和「每天打卡」的数据串味
    const modeChanged = initial ? initial.completionMode !== draft.completionMode : false;
    const schedule: Schedule = {
      id: draft.id ?? newId(),
      title: draft.title.trim(),
      details: draft.details.trim(),
      startDate: draft.startDate,
      durationDays,
      priority: draft.priority,
      reminder: draft.reminder,
      completionMode: draft.completionMode,
      completedAt:
        draft.completionMode === 'once'
          ? modeChanged
            ? null
            : (initial?.completedAt ?? null)
          : null,
      completedDays:
        draft.completionMode === 'daily'
          ? modeChanged
            ? []
            : (initial?.completedDays ?? []).filter(
                (day) =>
                  day >= draft.startDate &&
                  day <= addDays(draft.startDate, durationDays - 1),
              )
          : [],
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setSaveError(null);
    try {
      await onSaved(schedule, isCreate);
      DRAFTS.delete(key);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败，请重试');
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!draft.id) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await onDelete(draft.id);
      DRAFTS.delete(key);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '删除失败，请重试');
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  const weekdayChip = nextWeekday(today, 6, 1);

  // 详情：只读。要改再点「编辑」进编辑表单，避免点开一条日程就被塞进输入态
  if (viewing && initial && detail) {
    const progressPercent = detail.progress
      ? Math.min(100, Math.round((detail.progress.done / detail.progress.total) * 100))
      : 0;

    return (
      <>
        <div className="backdrop" onClick={onClose} />
        <section
          ref={sheetRef}
          className="sheet schedule-view"
          role="dialog"
          aria-modal="true"
          aria-label="查看日程"
        >
          <div className="sheet-head">
            <span className="sheet-title">日程详情</span>
            <div className="sheet-head-actions">
              <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </div>
          </div>

          <div className="sheet-body detail-view-body">
            <div className="detail-hero">
              <h2 className="detail-title">{initial.title}</h2>
              <p className="detail-status" data-tone={detail.status.tone}>
                <span className="detail-status-mark" aria-hidden="true" />
                <span className="detail-status-label">{detail.status.label}</span>
                <span className="detail-status-detail">{detail.status.detail}</span>
              </p>
            </div>

            <section className="detail-block">
              <h3 className="detail-head">详细说明</h3>
              {initial.details.trim() ? (
                <p className="detail-text">{initial.details}</p>
              ) : (
                <p className="detail-text is-empty">没有写详细说明。</p>
              )}
            </section>

            <section className="detail-block">
              <h3 className="detail-head">时间</h3>
              <dl className="detail-kv">
                <div className="detail-kv-row">
                  <dt>开始</dt>
                  <dd>{detail.startText}</dd>
                </div>
                {detail.endText ? (
                  <div className="detail-kv-row">
                    <dt>结束</dt>
                    <dd>{detail.endText}</dd>
                  </div>
                ) : null}
                <div className="detail-kv-row">
                  <dt>持续</dt>
                  <dd>{detail.durationText}</dd>
                </div>
              </dl>
            </section>

            <section className="detail-block">
              <h3 className="detail-head">完成</h3>
              <dl className="detail-kv">
                <div className="detail-kv-row">
                  <dt>方式</dt>
                  <dd>{detail.modeText}</dd>
                </div>
                {detail.progress ? (
                  <div className="detail-kv-row">
                    <dt>打卡</dt>
                    <dd>
                      已打卡 {detail.progress.done}/{detail.progress.total} 天
                    </dd>
                  </div>
                ) : null}
              </dl>
              {detail.progress ? (
                <div
                  className="detail-progress"
                  role="img"
                  aria-label={`打卡进度 ${detail.progress.done}/${detail.progress.total} 天`}
                >
                  <span className="detail-progress-track">
                    <span className="detail-progress-fill" style={{ width: `${progressPercent}%` }} />
                  </span>
                  <span className="detail-progress-text">{progressPercent}%</span>
                </div>
              ) : null}
            </section>

            <section className="detail-block">
              <h3 className="detail-head">紧急程度</h3>
              <p
                className="lv-current"
                style={{ '--lv': levelVar(initial.priority) } as CSSProperties}
              >
                <span className="lv-current-mark" aria-hidden="true" />
                <span>
                  {initial.priority} 级 · {PRIORITY_LABEL[initial.priority]} · 归入「
                  {bandNameOf(initial.priority)}」分区
                </span>
              </p>
            </section>

            <section className="detail-block">
              <h3 className="detail-head">提醒</h3>
              <dl className="detail-kv">
                <div className="detail-kv-row">
                  <dt>状态</dt>
                  <dd>{initial.reminder.enabled ? '已开启' : '关闭'}</dd>
                </div>
                {initial.reminder.enabled ? (
                  <div className="detail-kv-row">
                    <dt>时间</dt>
                    <dd>{detail.reminderText}</dd>
                  </div>
                ) : null}
                {detail.nextReminderText ? (
                  <div className="detail-kv-row">
                    <dt>下一次</dt>
                    <dd>{detail.nextReminderText}</dd>
                  </div>
                ) : null}
              </dl>
              {!reminderNative ? (
                <p className="hint">网页版没有系统通知，提醒只在手机 App 里生效。</p>
              ) : null}
              {initial.reminder.enabled && !detail.nextReminderText ? (
                <p className="hint">
                  {initial.completedAt !== null
                    ? '这条日程已完成，不会再提醒。'
                    : '提醒时间已经过去，不会再提醒。'}
                </p>
              ) : null}
            </section>

            <p className="detail-foot">{detail.footText}</p>
          </div>

          <div className="save-bar detail-view-bar">
            <button
              ref={editButtonRef}
              type="button"
              className="btn-primary"
              onClick={() => setMode('edit')}
            >
              编辑
            </button>
            {saveError ? <p className="err">{saveError}</p> : null}
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条日程'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? '新建日程' : '编辑日程'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '新建日程' : '编辑日程'}</span>
          <div className="sheet-head-actions">
            {isCreate ? (
              <button
                type="button"
                className="btn-plain"
                onClick={() =>
                  onSwitchKind({
                    title: draft.title.trim(),
                    raw: draft.raw.trim() || draft.title.trim(),
                    details: draft.details.trim(),
                  })
                }
              >
                改为备忘
              </button>
            ) : null}
            <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body">
        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">01</span>
            <span className="sec-name">内容</span>
          </h2>

          {isCreate ? (
            <div className="field">
              <label className="field-label" htmlFor="raw-input">
                一句话快速生成日程
              </label>
              <input
                id="raw-input"
                ref={rawRef}
                className="text-input lg"
                value={draft.raw}
                placeholder="下周六英语六级"
                autoComplete="off"
                onChange={(e) => handleRaw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSave();
                  }
                }}
              />
              <p className="hint">
                把要做的事写成一句话，日期、天数会自动填好。例如「明天交表」「接下来三周复习英语」。
              </p>
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="title-input">
              标题
            </label>
            <input
              id="title-input"
              ref={titleRef}
              className="text-input"
              value={draft.title}
              placeholder="写点什么"
              autoComplete="off"
              aria-invalid={showTitleError && !titleValid}
              aria-describedby={showTitleError && !titleValid ? 'title-error' : undefined}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value, titleDirty: true }))}
              onBlur={() => setShowTitleError(true)}
            />
            {showTitleError && !titleValid ? (
              <p className="err" id="title-error" role="alert">
                标题不能为空
              </p>
            ) : null}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="details-input">
              详细说明（选填）
            </label>
            <textarea
              id="details-input"
              className="textarea details-input"
              value={draft.details}
              placeholder="地点、要带的东西、链接…"
              onChange={(e) => setDraft((d) => ({ ...d, details: e.target.value }))}
            />
            <p className="hint">保存后点开这条日程即可查看详情，需要修改时点「编辑」。</p>
          </div>
        </section>

        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">02</span>
            <span className="sec-name">时间</span>
          </h2>

          <div className="field">
            <div className="field-head">
              <span className="field-label">开始日</span>
              <button
                type="button"
                className="chip flat"
                onClick={() => pickStart(shiftYear(draft.startDate, 1))}
              >
                +1 年
              </button>
            </div>
            <div className="inline-date">
              <button
                type="button"
                className="chip"
                aria-pressed={draft.startDate === today}
                onClick={() => pickStart(today)}
              >
                今天
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={draft.startDate === addDays(today, 1)}
                onClick={() => pickStart(addDays(today, 1))}
              >
                明天
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={draft.startDate === weekdayChip}
                onClick={() => pickStart(weekdayChip)}
              >
                下周六
              </button>
              <DatePicker
                value={draft.startDate}
                onChange={pickStart}
                label="开始日"
                invalid={dateBlocked}
                describedBy={dateBlocked ? 'start-error' : undefined}
                triggerRef={startRef}
              />
            </div>
            {draft.parseError &&
            (draft.parseError.code === 'invalid-date' || draft.parseError.code === 'conflict') ? (
              <p className="err" id="start-error" role="alert">
                {draft.parseError.message}
              </p>
            ) : null}
          </div>

          <div className="field-row">
            <div className="field">
              <span className="field-label">结束日</span>
              <div className="inline-date">
                <DatePicker
                  value={endDate}
                  onChange={pickEnd}
                  label="结束日"
                  invalid={Boolean(endError)}
                  describedBy={endError ? 'end-error' : undefined}
                  triggerRef={endRef}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="duration-input">
                持续天数
              </label>
              <div className="dur-manual">
                <input
                  id="duration-input"
                  ref={durationRef}
                  className="dur-input"
                  inputMode="numeric"
                  value={draft.durationText}
                  aria-label="自定义持续天数"
                  aria-invalid={!durationValid}
                  aria-describedby={!durationValid ? 'duration-error' : undefined}
                  onChange={(e) => typeDuration(e.target.value)}
                />
                <span className="dur-unit">天</span>
              </div>
            </div>
          </div>
          {endError ? (
            <p className="err" id="end-error" role="alert">
              {endError}
            </p>
          ) : null}
          {!durationValid ? (
            <p className="err" id="duration-error" role="alert">
              持续天数需为 1–3650 之间的整数
            </p>
          ) : null}
          <p className="hint">改天数或改结束日，另一项会跟着变；结束日含在天数里。</p>

          <div className="field">
            <span className="field-label">完成方式</span>
            <div className="chips" role="group" aria-label="完成方式">
              {(['once', 'daily'] as const).map((mode) => (
                <button
                  key={mode}
                  id={mode === 'once' ? 'mode-once' : 'mode-daily'}
                  type="button"
                  className="chip"
                  aria-pressed={draft.completionMode === mode}
                  onClick={() => setDraft((d) => ({ ...d, completionMode: mode }))}
                >
                  {mode === 'once' ? '整体完成' : '每天打卡'}
                </button>
              ))}
            </div>
            <p className="hint">
              {durationDays === 1
                ? '只持续 1 天时两种方式效果相同。'
                : draft.completionMode === 'once'
                  ? '勾一次就结束整条日程。适合一次性能做完的事。'
                  : '每天都出现在「今天」，只勾当天；到期后归档到「已完成」。适合持续复习、打卡。'}
            </p>
          </div>
        </section>

        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">03</span>
            <span className="sec-name">紧急程度</span>
            <span className="sec-note">越高越紧急</span>
          </h2>

          <div className="lv-grid" role="group" aria-label="紧急程度">
            {PRIORITY_LEVELS.map((lv) => (
              <button
                key={lv}
                type="button"
                className="lv"
                aria-pressed={draft.priority === lv}
                style={{ '--lv': levelVar(lv) } as CSSProperties}
                onClick={() => setDraft((d) => ({ ...d, priority: lv }))}
              >
                <span className="lv-num">{lv}</span>
                <span className="lv-label">{PRIORITY_LABEL[lv]}</span>
              </button>
            ))}
          </div>

          <p className="lv-current" style={{ '--lv': levelVar(draft.priority) } as CSSProperties}>
            <span className="lv-current-mark" aria-hidden="true" />
            <span>
              {draft.priority} 级 · {PRIORITY_LABEL[draft.priority]} · 归入「{bandNameOf(draft.priority)}
              」分区
            </span>
          </p>
        </section>

        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">04</span>
            <span className="sec-name">提醒</span>
            <span className="sec-note">
              {draft.reminder.enabled ? (reminderNative ? '到点弹通知' : '仅 App 内') : '关闭'}
            </span>
          </h2>

          {reminderNative ? (
            <>
              <div className="chips" role="group" aria-label="提醒开关">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={draft.reminder.enabled}
                  disabled={permissionBusy}
                  onClick={() => void toggleReminder()}
                >
                  {permissionBusy
                    ? '申请通知权限…'
                    : draft.reminder.enabled
                      ? '已开启提醒'
                      : '开启提醒'}
                </button>
              </div>

              {draft.reminder.enabled ? (
                <>
                  <div className="field">
                    <span className="field-label">什么时候提醒</span>
                    <div className="chips" role="group" aria-label="提醒时机">
                      {(['same-day', 'prev-day'] as const).map((timing) => (
                        <button
                          key={timing}
                          type="button"
                          className="chip"
                          aria-pressed={draft.reminder.timing === timing}
                          onClick={() => setReminder({ timing })}
                        >
                          {timing === 'same-day' ? '当天' : '提前一天'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field">
                    <span className="field-label">提醒时间</span>
                    <div className="inline-date">
                      <TimePicker
                        value={draft.reminder.time}
                        onChange={(time) => setReminder({ time })}
                      />
                    </div>
                    <div className="chips" role="group" aria-label="常用提醒时间">
                      {['09:00', '12:00', '21:00'].map((time) => (
                        <button
                          key={time}
                          type="button"
                          className="chip"
                          aria-pressed={draft.reminder.time === time}
                          onClick={() => setReminder({ time })}
                        >
                          {time}
                        </button>
                      ))}
                    </div>
                  </div>

                  {reminderPreview ? <p className="hint">{reminderPreview}</p> : null}
                  <p className="hint">
                    到点由系统弹通知，App 不在前台也会响；每天打卡的日程每天提醒一次。全部提醒最多排 29
                    条，按最近的排。
                  </p>
                  {reminderPermissionError ? (
                    <p className="err" role="alert">
                      {reminderPermissionError}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="hint">开启后到点弹系统通知；App 没在运行时也会提醒。</p>
              )}
            </>
          ) : (
            <p className="hint">
              网页版没有系统通知，提醒只在手机 App 里生效。装到手机后打开同一个日程即可开启。
            </p>
          )}
        </section>
        </div>

        <div className="save-bar">
          <div className="preview">{preview}</div>
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存'}
          </button>
          {saveError ? <p className="err">{saveError}</p> : null}
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条日程'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}
