import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { newId } from '../lib/id';
import type { RecordSection } from '../types';

interface Props {
  initial: RecordSection | null;
  onClose: () => void;
  onSaved: (section: RecordSection, isNew: boolean) => Promise<void>;
  /** 删除分区会连同它的记录一起进回收站；成功后由外层退掉面板和分区页 */
  onDelete: (id: string) => Promise<void>;
}

export function RecordSectionSheet({ initial, onClose, onSaved, onDelete }: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [unit, setUnit] = useState(initial?.unit ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showError, setShowError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const isCreate = !initial;
  const titleValid = title.trim().length > 0;

  // 新建与编辑都不自动聚焦输入框，等用户点击后再拉起键盘，避免遮挡面板
  useDialogFocus(sheetRef);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  async function handleSave() {
    if (!titleValid) {
      setShowError(true);
      titleRef.current?.focus();
      return;
    }
    const now = Date.now();
    const section: RecordSection = {
      id: initial?.id ?? newId(),
      title: title.trim(),
      unit: unit.trim().slice(0, 8),
      createdAt: initial?.createdAt ?? now,
      deletedAt: initial?.deletedAt ?? null,
      updatedAt: now,
    };
    setSaving(true);
    setError(null);
    try {
      await onSaved(section, isCreate);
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
      // 成功时外层负责关闭面板并退回分区列表，这里不再调 onClose
      await onDelete(initial.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败，请重试');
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
        aria-label={isCreate ? '新建记录分区' : '编辑记录分区'}
      >
        <div className="sheet-head">
          <span className="sheet-title">{isCreate ? '新建分区' : '编辑分区'}</span>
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
              <span className="sec-name">分区</span>
            </h2>

            <div className="field">
              <label className="field-label" htmlFor="record-section-title">
                名称
              </label>
              <input
                id="record-section-title"
                ref={titleRef}
                className="text-input"
                value={title}
                maxLength={20}
                placeholder="例如：头发长度 / 健身成果 / 体重"
                autoComplete="off"
                aria-invalid={showError && !titleValid}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={() => setShowError(true)}
              />
              {showError && !titleValid ? (
                <p className="err" role="alert">
                  给分区起个名字
                </p>
              ) : null}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="record-section-unit">
                单位（选填）
              </label>
              <input
                id="record-section-unit"
                className="text-input"
                value={unit}
                maxLength={8}
                placeholder="cm / kg / 次"
                autoComplete="off"
                onChange={(event) => setUnit(event.target.value)}
              />
              <p className="hint">填了单位，记数值时会一起显示；只想发照片和文字就留空。</p>
            </div>

            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>

        <div className="save-bar">
          <div className="preview">
            {title.trim() || '未命名分区'}
            {unit.trim() ? ` · ${unit.trim()}` : ''}
          </div>
          <button type="button" className="btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存'}
          </button>
          {!isCreate ? (
            <div className="sheet-actions">
              <button type="button" className="btn-danger" onClick={handleDelete} disabled={saving}>
                {confirmDelete ? '再次点击删除分区和记录' : '删除这个分区'}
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