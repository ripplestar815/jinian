import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { buildMemoDetail } from '../lib/memo-detail';
import { newId } from '../lib/id';
import type { Memo } from '../types';

interface Draft {
  id: string | null;
  title: string;
  body: string;
}

const DRAFTS = new Map<string, Draft>();

export interface MemoSwitchPayload {
  title: string;
  body: string;
}

interface Props {
  initial: Memo | null;
  /** 「改为日程」时带过来的内容，只在新建时使用 */
  prefill?: MemoSwitchPayload;
  onClose: () => void;
  onSaved: (memo: Memo, isNew: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSwitchKind: (payload: MemoSwitchPayload) => void;
}

export function MemoSheet({ initial, prefill, onClose, onSaved, onDelete, onSwitchKind }: Props) {
  const key = initial ? initial.id : 'create';
  const [draft, setDraft] = useState<Draft>(() => {
    if (prefill !== undefined) return { id: null, title: prefill.title, body: prefill.body };
    return (
      DRAFTS.get(key) ?? {
        id: initial?.id ?? null,
        title: initial?.title ?? '',
        body: initial?.body ?? '',
      }
    );
  });
  const [saving, setSaving] = useState(false);
  /** 新建直接进编辑；查看已有备忘先只读，点「编辑」才渲染输入框 */
  const [isEditing, setIsEditing] = useState(!initial);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 只读详情的数据与文案全部来自纯函数，双端展示口径一致 */
  const detail = useMemo(
    () => (!initial || isEditing ? null : buildMemoDetail(initial)),
    [initial, isEditing],
  );
  const [showError, setShowError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const isCreate = !initial;

  useEffect(() => {
    DRAFTS.set(key, draft);
  }, [key, draft]);

  useDialogFocus(sheetRef, isCreate ? bodyRef : titleRef, isCreate || isEditing);

  // 查看模式点「编辑」后才把焦点交给标题
  useEffect(() => {
    if (isCreate || !isEditing) return;
    const timer = window.setTimeout(() => titleRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [isCreate, isEditing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const bodyValid = draft.body.trim().length > 0;

  async function handleSave() {
    if (!bodyValid) {
      setShowError(true);
      bodyRef.current?.focus();
      bodyRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' });
      return;
    }
    const now = Date.now();
    const memo: Memo = {
      id: draft.id ?? newId(),
      title: draft.title.trim(),
      body: draft.body,
      completedAt: initial?.completedAt ?? null,
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setSaveError(null);
    try {
      await onSaved(memo, isCreate);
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

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <section
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? '新建备忘' : isEditing ? '编辑备忘' : '备忘详情'}
      >
        <div className="sheet-head">
          <span className="sheet-title">
            {isCreate ? '新建备忘' : isEditing ? '编辑备忘' : '查看备忘'}
          </span>
          <div className="sheet-head-actions">
            {isCreate ? (
              <button
                type="button"
                className="btn-plain"
                onClick={() => onSwitchKind({ title: draft.title, body: draft.body })}
              >
                改为日程
              </button>
            ) : null}
            {!isCreate && !isEditing ? (
              <button type="button" className="chip" onClick={() => setIsEditing(true)}>
                编辑
              </button>
            ) : null}
            <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>

        <div className="sheet-body">
        {isEditing ? (
        <>
        <section className="sheet-section">
          <h2 className="sec-head">
            <span className="sec-num">01</span>
            <span className="sec-name">内容</span>
          </h2>

          <div className="field">
            <label className="field-label" htmlFor="memo-title">
              标题（选填）
            </label>
            <input
              id="memo-title"
              ref={titleRef}
              className="text-input"
              value={draft.title}
              placeholder="留空则用正文首行"
              autoComplete="off"
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="memo-body">
              正文
            </label>
            <textarea
              id="memo-body"
              ref={bodyRef}
              className="textarea"
              value={draft.body}
              placeholder={'下周六记得带耳机\n放在书包侧袋'}
              aria-invalid={showError && !bodyValid}
              aria-describedby={showError && !bodyValid ? 'memo-body-error' : undefined}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              onBlur={() => setShowError(true)}
            />
            {showError && !bodyValid ? (
              <p className="err" id="memo-body-error" role="alert">
                正文不能为空
              </p>
            ) : null}
            <p className="hint">备忘里的日期只是正文，不会变成日程。</p>
          </div>
        </section>
        </>
        ) : detail ? (
          <section className="sheet-section sheet-read detail-view-body">
            <div className="detail-hero">
              <h2 className="detail-title">{detail.title}</h2>
              <p className="detail-status" data-tone={detail.status.tone}>
                <span className="detail-status-mark" aria-hidden="true" />
                <span className="detail-status-label">{detail.status.label}</span>
                {detail.status.detail ? (
                  <span className="detail-status-detail">{detail.status.detail}</span>
                ) : null}
              </p>
            </div>

            <section className="detail-block">
              <h3 className="detail-head">正文</h3>
              {detail.body ? (
                <p className="detail-text">{detail.body}</p>
              ) : (
                <p className="detail-text is-empty">
                  {detail.titleFromBody ? '这条备忘只有一行。' : '这条备忘没有写正文。'}
                </p>
              )}
            </section>

            <p className="detail-foot">{detail.footText}</p>
          </section>
        ) : null}
        </div>

        {isEditing ? (
        <div className="save-bar">
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存'}
          </button>
          {saveError ? <p className="err">{saveError}</p> : null}
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条备忘'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        ) : !isCreate ? (
          <div className="save-bar detail-view-bar">
            {saveError ? <p className="err">{saveError}</p> : null}
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击确认删除' : '删除这条备忘'}
              </button>
              {confirmDelete ? (
                <button type="button" className="btn-plain" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}
