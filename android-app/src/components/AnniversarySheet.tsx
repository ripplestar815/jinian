import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { anniversaryStatus } from '../lib/anniversary';
import type { AnniversaryTone } from '../lib/anniversary';
import { coverSrcFor, coverSrcOf } from '../lib/anniversary-cover';
import { randomCoverId } from '../lib/cover-presets';
import { formatFoot } from '../lib/date';
import { newId } from '../lib/id';
import { useNotifyPrefs } from '../lib/notify-prefs';
import { isNativePlatform } from '../lib/platform/env';
import { notificationSettingsPath } from '../lib/device';
import { anniversaryReminderSlotOf, describeReminder } from '../lib/reminders';
import { CoverCropper } from './CoverCropper';
import type { CoverCropResult } from './CoverCropper';
import { DatePicker } from './DatePicker';
import { TimePicker } from './TimePicker';
import type {
  Anniversary,
  AnniversaryCover,
  AnniversaryCoverCrop,
  AnniversaryMode,
  ReminderConfig,
} from '../types';

interface Draft {
  id: string | null;
  title: string;
  date: string;
  mode: AnniversaryMode;
  yearly: boolean;
  note: string;
  pinned: boolean;
  cover: AnniversaryCover | null;
  reminder: ReminderConfig;
}

interface Props {
  initial: Anniversary | null;
  today: string;
  onClose: () => void;
  onSaved: (anniversary: Anniversary, isNew: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  /** 详情页直接置顶 / 取消置顶；外层保存后把新的记录回填进来 */
  onTogglePin: (anniversary: Anniversary) => Promise<void>;
  /** 一键请求把当前纪念日添加到桌面卡片 */
  onAddToWidget?: (anniversary: Anniversary) => Promise<void>;
  canAddToWidget?: boolean;
  /** 开启提醒时申请系统通知权限；不传则按已授权处理 */
  onRequestPermission?: () => Promise<boolean>;
}

/** 详情页状态点沿用日程详情那套颜色 */
const STATUS_TONE: Record<AnniversaryTone, string> = {
  today: 'active',
  upcoming: 'pending',
  passed: 'expired',
  since: 'done',
};

const MODE_LABEL: Record<AnniversaryMode, string> = { until: '倒数', since: '纪念' };

export function AnniversarySheet({
  initial,
  today,
  onClose,
  onSaved,
  onDelete,
  onTogglePin,
  onAddToWidget,
  canAddToWidget = false,
  onRequestPermission,
}: Props) {
  const notify = useNotifyPrefs();
  const reminderNative = isNativePlatform();
  const [draft, setDraft] = useState<Draft>(() => ({
    id: initial?.id ?? null,
    title: initial?.title ?? '',
    date: initial?.date ?? today,
    mode: initial?.mode ?? 'until',
    yearly: initial?.yearly ?? false,
    note: initial?.note ?? '',
    pinned: initial?.pinned ?? false,
    // 新建时先随机给一张预置封面，不用用户操心
    cover: initial?.cover ?? { kind: 'preset', value: randomCoverId() },
    reminder: initial?.reminder ?? {
      enabled: false,
      timing: 'same-day',
      time: notify.time,
      status: 'off',
    },
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showError, setShowError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [widgetBusy, setWidgetBusy] = useState(false);
  const [reminderPermissionError, setReminderPermissionError] = useState<string | null>(null);
  /** 正在裁剪的封面图：新选照片是 object URL，重新调整已有照片是保存的原图 data URL */
  const [coverCropSrc, setCoverCropSrc] = useState<string | null>(null);
  /** 只记录需要 revoke 的 object URL，保存的原图 data URL 不 revoke */
  const coverCropObjectUrlRef = useRef<string | null>(null);
  const [coverCropInitial, setCoverCropInitial] = useState<AnniversaryCoverCrop | null>(null);
  /** 确认裁剪时是否需要生成原图压缩副本：只有新选照片需要 */
  const coverCropNeedSourceRef = useRef(true);
  /** 旧版照片封面没有保存原图，只能在已有方形封面上缩放/挪动 */
  const [coverCropLegacy, setCoverCropLegacy] = useState(false);
  /** 点开已有的纪念日先看详情，点「编辑」才进表单（和随感预览一致） */
  const [mode, setMode] = useState<'view' | 'edit'>(() => (initial ? 'view' : 'edit'));
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const coverFileRef = useRef<HTMLInputElement | null>(null);
  const isCreate = !initial;
  const viewing = !isCreate && mode === 'view';
  const photoCover = draft.cover?.kind === 'photo' ? draft.cover : null;
  const titleValid = draft.title.trim().length > 0;
  const status = useMemo(
    () => (viewing && initial ? anniversaryStatus(initial, today) : null),
    [viewing, initial, today],
  );

  // 详情页聚焦编辑按钮；新建与编辑都不自动聚焦输入框，等用户点击后再拉起键盘
  useDialogFocus(sheetRef, viewing ? editButtonRef : undefined, !coverCropSrc);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // 裁剪浮层开着时 Esc 由 CoverCropper 自己处理，别连整个纪念日面板一起关掉
      if (event.key === 'Escape' && !coverCropSrc) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, coverCropSrc]);

  // body 滚动锁和 object URL 清理只在面板真正卸载时做；
  // 不能跟 coverCropSrc 联动，否则选图后 state 变化会误 revoke 刚创建的 blob URL，导致「图片读不出来」。
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      if (coverCropObjectUrlRef.current) {
        URL.revokeObjectURL(coverCropObjectUrlRef.current);
        coverCropObjectUrlRef.current = null;
      }
    };
  }, []);

  /** 进编辑时以当前记录为准，详情页里改过的置顶状态不会丢 */
  function startEdit() {
    if (initial) {
      setDraft({
        id: initial.id,
        title: initial.title,
        date: initial.date,
        mode: initial.mode,
        yearly: initial.yearly,
        note: initial.note,
        pinned: initial.pinned,
        cover: initial.cover,
        reminder: { ...initial.reminder },
      });
    }
    setCoverError(null);
    setReminderPermissionError(null);
    setMode('edit');
  }

  /** 开启提醒时顺手申请一次通知权限；关掉时清掉提示 */
  async function toggleReminder() {
    const next = !draft.reminder.enabled;
    if (next && !notify.enabled) return;
    setDraft((d) => ({
      ...d,
      reminder: { ...d.reminder, enabled: next, status: next ? 'pending' : 'off' },
    }));
    if (!next) {
      setReminderPermissionError(null);
      return;
    }
    if (!reminderNative || !onRequestPermission) return;
    setPermissionBusy(true);
    try {
      const allowed = await onRequestPermission();
      setReminderPermissionError(
        allowed ? null : `系统通知没开，到点不会弹。去「${notificationSettingsPath()}」里打开。`,
      );
    } catch {
      setReminderPermissionError('申请通知权限失败，可在设置页重试。');
    } finally {
      setPermissionBusy(false);
    }
  }

  /** 保存前先按当前草稿预览「第一次什么时候响」 */
  const reminderPreview = useMemo(() => {
    if (!draft.reminder.enabled || !notify.enabled || draft.mode !== 'until') return null;
    const pseudo: Anniversary = {
      id: 'preview',
      title: draft.title.trim() || '这条纪念日',
      date: draft.date,
      mode: draft.mode,
      yearly: draft.yearly,
      note: '',
      pinned: false,
      cover: null,
      reminder: draft.reminder,
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
    };
    const slot = anniversaryReminderSlotOf(pseudo, { today });
    return slot ? `下次提醒：${describeReminder(slot, today)}` : '按当前日期没有可提醒的时间';
  }, [draft.title, draft.date, draft.mode, draft.yearly, draft.reminder, notify.enabled, today]);

  function closeCoverCrop() {
    if (coverCropObjectUrlRef.current) {
      URL.revokeObjectURL(coverCropObjectUrlRef.current);
      coverCropObjectUrlRef.current = null;
    }
    setCoverCropSrc(null);
    setCoverCropInitial(null);
    setCoverCropLegacy(false);
  }

  function blurActiveElement() {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }

  /** 重新打开已保存照片封面的裁剪界面（旧数据没有原图时用当前方形封面兜底） */
  function openCoverCropForExisting(cover: AnniversaryCover) {
    if (cover.kind !== 'photo') return;
    blurActiveElement();
    closeCoverCrop();
    coverCropNeedSourceRef.current = false;
    setCoverCropLegacy(!cover.source);
    setCoverCropInitial(cover.crop ?? null);
    setCoverCropSrc(cover.source ?? cover.value);
  }

  /** 详情页点照片封面：直接进编辑并打开裁剪，马上就能调整显示区域 */
  function startEditAndAdjustCover() {
    if (!initial?.cover || initial.cover.kind !== 'photo') return;
    startEdit();
    openCoverCropForExisting(initial.cover);
  }

  function handleCoverFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const declared = file.type.toLowerCase();
    if (declared !== '' && !declared.startsWith('image/')) {
      setCoverError('请选择图片文件');
      return;
    }
    setCoverError(null);
    blurActiveElement();
    closeCoverCrop();
    const url = URL.createObjectURL(file);
    coverCropObjectUrlRef.current = url;
    coverCropNeedSourceRef.current = true;
    setCoverCropLegacy(false);
    setCoverCropInitial(null);
    setCoverCropSrc(url);
  }

  function handleCoverCropped(result: CoverCropResult) {
    setDraft((d) => {
      const previousSource = d.cover?.kind === 'photo' ? d.cover.source : undefined;
      const source = result.source ?? previousSource;
      const nextCover: AnniversaryCover = {
        kind: 'photo',
        value: result.dataUrl,
      };
      if (source) {
        nextCover.source = source;
        nextCover.crop = result.crop;
      }
      return { ...d, cover: nextCover };
    });
    closeCoverCrop();
  }

  async function handleSave() {
    if (!titleValid) {
      setShowError(true);
      titleRef.current?.focus();
      return;
    }
    const now = Date.now();
    const anniversary: Anniversary = {
      id: draft.id ?? newId(),
      title: draft.title.trim(),
      date: draft.date,
      mode: draft.mode,
      yearly: draft.mode === 'until' && draft.yearly,
      note: draft.note.trim(),
      pinned: draft.pinned,
      cover: draft.cover,
      reminder:
        draft.mode === 'until'
          ? { ...draft.reminder, status: draft.reminder.enabled ? 'pending' : 'off' }
          : { ...draft.reminder, enabled: false, status: 'off' },
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
      deletedAt: initial?.deletedAt ?? null,
    };
    setSaving(true);
    setError(null);
    try {
      await onSaved(anniversary, isCreate);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!initial) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onDelete(initial.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败，请重试');
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  async function handleTogglePin() {
    if (!initial) return;
    setSaving(true);
    setError(null);
    try {
      await onTogglePin(initial);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddToWidget() {
    if (!initial || !onAddToWidget || widgetBusy) return;
    setWidgetBusy(true);
    setError(null);
    try {
      await onAddToWidget(initial);
    } catch (e) {
      setError(e instanceof Error ? e.message : '添加到桌面失败，请重试');
    } finally {
      setWidgetBusy(false);
    }
  }

  if (viewing && initial && status) {
    return (
      <>
        <div className="backdrop" onClick={onClose} />
        <section
          ref={sheetRef}
          className="sheet"
          role="dialog"
          aria-modal="true"
          aria-label="查看纪念日"
        >
          <div className="sheet-head">
            <span className="sheet-title">纪念日详情</span>
            <div className="sheet-head-actions">
              <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </div>
          </div>

          <div className="sheet-body detail-view-body">
            {initial.cover?.kind === 'photo' ? (
              <button
                type="button"
                className="anniversary-cover anniversary-cover-adjust"
                onClick={startEditAndAdjustCover}
                aria-label="调整照片封面显示区域"
              >
                <img src={coverSrcOf(initial)} alt="" />
                <span className="anniversary-cover-adjust-label">调整显示区域</span>
              </button>
            ) : (
              <div className="anniversary-cover">
                <img src={coverSrcOf(initial)} alt="" />
              </div>
            )}

            <div className="detail-hero">
              <h2 className="detail-title">{initial.title.trim() || '未命名纪念日'}</h2>
              <p className="detail-status" data-tone={STATUS_TONE[status.tone]}>
                <span className="detail-status-mark" aria-hidden="true" />
                <span className="detail-status-label">{status.headline}</span>
                <span className="detail-status-detail">{status.subline}</span>
              </p>
            </div>

            <section className="detail-block">
              <h3 className="detail-head">备注</h3>
              {initial.note.trim() ? (
                <p className="detail-text">{initial.note}</p>
              ) : (
                <p className="detail-text is-empty">还没有写备注。</p>
              )}
            </section>

            {initial.reminder.enabled && initial.mode === 'until' ? (
              <section className="detail-block">
                <h3 className="detail-head">提醒</h3>
                <p className="detail-text">
                  {initial.reminder.timing === 'prev-day' ? '提前一天' : '当天'}{' '}
                  {initial.reminder.time}
                  {initial.yearly ? ' · 每年' : ''}
                </p>
              </section>
            ) : null}

            <p className="detail-foot">{formatFoot(initial.createdAt, initial.updatedAt)}</p>
          </div>

          <div className="save-bar detail-view-bar">
            <button
              ref={editButtonRef}
              type="button"
              className="btn-primary"
              onClick={startEdit}
            >
              编辑
            </button>
            <div className="detail-quick-actions">
              {canAddToWidget && onAddToWidget ? (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={widgetBusy || saving}
                  title="添加到桌面后直接显示这条纪念日"
                  onClick={() => void handleAddToWidget()}
                >
                  {widgetBusy ? '打开中…' : '添加到桌面'}
                </button>
              ) : null}
              <button
                type="button"
                className="btn-ghost"
                disabled={saving || widgetBusy}
                onClick={() => void handleTogglePin()}
              >
                {initial.pinned ? '取消置顶' : '置顶'}
              </button>
            </div>
            {error ? <p className="err">{error}</p> : null}
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这个纪念日'}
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
        aria-label={isCreate ? '新建纪念日' : '编辑纪念日'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '新建纪念日' : '编辑纪念日'}</span>
          <div className="sheet-head-actions">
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

            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="anniversary-title">
                  标题
                </label>
                <button
                  type="button"
                  className="chip chip-compact"
                  aria-pressed={draft.pinned}
                  aria-label={draft.pinned ? '取消置顶' : '置顶到最前'}
                  onClick={() => setDraft((d) => ({ ...d, pinned: !d.pinned }))}
                >
                  {draft.pinned ? '已置顶' : '置顶'}
                </button>
              </div>
              <input
                id="anniversary-title"
                ref={titleRef}
                className="text-input"
                value={draft.title}
                maxLength={30}
                placeholder="例如：在一起 / 她的生日 / 考试"
                autoComplete="off"
                aria-invalid={showError && !titleValid}
                onChange={(event) => setDraft((d) => ({ ...d, title: event.target.value }))}
                onBlur={() => setShowError(true)}
              />
              {showError && !titleValid ? (
                <p className="err" role="alert">
                  给纪念日起个名字
                </p>
              ) : null}
            </div>

            <div className="field">
              <span className="field-label">模式</span>
              <div className="chips" role="group" aria-label="模式">
                {(['until', 'since'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="chip"
                    aria-pressed={draft.mode === value}
                    onClick={() => setDraft((d) => ({ ...d, mode: value }))}
                  >
                    {MODE_LABEL[value]}
                  </button>
                ))}
              </div>
            </div>

            {draft.mode === 'until' ? (
              <div className="field-row anniv-date-row">
                <div className="field">
                  <span className="field-label">目标日</span>
                  <div className="inline-date">
                    <DatePicker
                      value={draft.date}
                      onChange={(iso) => setDraft((d) => ({ ...d, date: iso }))}
                      label="目标日"
                    />
                  </div>
                </div>
                <div className="field">
                  <span className="field-label">重复</span>
                  <div className="chips" role="group" aria-label="重复">
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={draft.yearly}
                      onClick={() => setDraft((d) => ({ ...d, yearly: !d.yearly }))}
                    >
                      {draft.yearly ? '每年重复' : '只此一次'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="field">
                <span className="field-label">起始日</span>
                <div className="inline-date">
                  <DatePicker
                    value={draft.date}
                    onChange={(iso) => setDraft((d) => ({ ...d, date: iso }))}
                    label="起始日"
                  />
                </div>
              </div>
            )}

            <div className="field">
              <span className="field-label">封面</span>
              <div className="cover-grid" role="group" aria-label="选择封面">
                <button
                  type="button"
                  className="cover-option"
                  aria-pressed={draft.cover?.kind !== 'photo'}
                  aria-label="自动封面，点一下换一张"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      cover: {
                        kind: 'preset',
                        value: randomCoverId(d.cover?.kind === 'preset' ? d.cover.value : undefined),
                      },
                    }))
                  }
                >
                  <img
                    src={coverSrcFor(
                      draft.cover?.kind === 'preset' ? draft.cover : null,
                      draft.title.trim() || '自动',
                    )}
                    alt=""
                  />
                </button>
                <button
                  type="button"
                  className="cover-option cover-option-photo"
                  aria-pressed={photoCover !== null}
                  aria-label={photoCover ? '调整照片显示区域' : '从相册选封面'}
                  onClick={() => {
                    if (photoCover) openCoverCropForExisting(photoCover);
                    else coverFileRef.current?.click();
                  }}
                >
                  {photoCover ? (
                    <img src={photoCover.value} alt="" />
                  ) : (
                    <span>相册照片</span>
                  )}
                </button>
              </div>
              {photoCover ? (
                <div className="cover-photo-actions">
                  <button
                    type="button"
                    className="btn-plain"
                    onClick={() => openCoverCropForExisting(photoCover)}
                  >
                    调整显示区域
                  </button>
                  <button
                    type="button"
                    className="btn-plain"
                    onClick={() => coverFileRef.current?.click()}
                  >
                    更换照片
                  </button>
                </div>
              ) : null}
              <input
                ref={coverFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleCoverFile}
              />
              {coverError ? (
                <p className="err" role="alert">
                  {coverError}
                </p>
              ) : null}
              <p className="hint">
                {photoCover
                  ? photoCover.source
                    ? '点照片或「调整显示区域」重新选择照片显示哪一块；「更换照片」可换一张原图。'
                    : '这张是旧版保存的方形封面，只能缩放/挪动当前画面；想重新选原图哪一块，请点「更换照片」。'
                  : '点第一张换预置图；相册照片可拖动裁剪，保存后也能再调整显示区域。'}
              </p>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="anniversary-note">
                备注（选填）
              </label>
              <textarea
                id="anniversary-note"
                className="textarea anniv-note"
                value={draft.note}
                placeholder="想记下的一句话"
                onChange={(event) => setDraft((d) => ({ ...d, note: event.target.value }))}
              />
            </div>

            {draft.mode === 'until' ? (
              <div className="field">
                <div className="field-label-row">
                  <span className="field-label">提醒</span>
                  <span className="sec-note">
                    {!notify.enabled
                      ? '通知总开关已关'
                      : draft.reminder.enabled
                        ? reminderNative
                          ? '到点弹通知'
                          : '仅 App 内'
                        : '关闭'}
                  </span>
                </div>
                {reminderNative ? (
                  <>
                    {!notify.enabled ? (
                      <p className="hint">
                        通知总开关已在「设置 → 提醒」关闭，打开总开关后恢复。
                      </p>
                    ) : null}
                    <div className="chips" role="group" aria-label="提醒开关与时间">
                      <button
                        type="button"
                        className="chip"
                        aria-pressed={draft.reminder.enabled}
                        disabled={permissionBusy || (!notify.enabled && !draft.reminder.enabled)}
                        onClick={() => void toggleReminder()}
                      >
                        {permissionBusy
                          ? '申请通知权限…'
                          : draft.reminder.enabled
                            ? '已开启提醒'
                            : '开启提醒'}
                      </button>
                      {draft.reminder.enabled ? (
                        <TimePicker
                          value={draft.reminder.time}
                          onChange={(time) =>
                            setDraft((d) => ({
                              ...d,
                              reminder: { ...d.reminder, time },
                            }))
                          }
                        />
                      ) : null}
                    </div>
                    {draft.reminder.enabled ? (
                      <>
                        <div className="chips" role="group" aria-label="提醒时机">
                          {(['same-day', 'prev-day'] as const).map((timing) => (
                            <button
                              key={timing}
                              type="button"
                              className="chip"
                              aria-pressed={draft.reminder.timing === timing}
                              onClick={() =>
                                setDraft((d) => ({
                                  ...d,
                                  reminder: { ...d.reminder, timing },
                                }))
                              }
                            >
                              {timing === 'same-day' ? '当天' : '提前一天'}
                            </button>
                          ))}
                        </div>
                        {reminderPreview ? <p className="hint">{reminderPreview}</p> : null}
                        {reminderPermissionError ? (
                          <p className="err" role="alert">
                            {reminderPermissionError}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className="hint">开启后到点由系统通知，App 没运行也会提醒。</p>
                    )}
                    {draft.yearly && draft.reminder.enabled ? (
                      <p className="hint">每年重复的纪念日会自动按下一年的日期提醒。</p>
                    ) : null}
                  </>
                ) : (
                  <p className="hint">
                    网页版没有系统通知，装到手机 App 后打开这条纪念日即可开启。
                  </p>
                )}
              </div>
            ) : null}

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存'}
          </button>
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这个纪念日'}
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

      {coverCropSrc ? (
        <CoverCropper
          src={coverCropSrc}
          initialCrop={coverCropInitial}
          needSource={coverCropNeedSourceRef.current}
          legacy={coverCropLegacy}
          onPick={handleCoverCropped}
          onCancel={closeCoverCrop}
        />
      ) : null}
    </>
  );
}
