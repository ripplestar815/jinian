import { useMemo, useState } from 'react';
import { useStickerLibrary } from '../hooks/useStickerLibrary';
import { formatSize } from '../lib/backup';
import type { CustomImageSticker, CustomStickerDef } from '../lib/stickers';
import {
  deleteCustomStickerFromStore,
  loadPlacedStickers,
  saveStickerLibrary,
  upsertCustomSticker,
} from '../lib/sticker-store';
import { StickerMaker } from './StickerMaker';
import { StickerPreview } from './StickerView';

export function StickerSettings() {
  const library = useStickerLibrary();
  const [makerOpen, setMakerOpen] = useState(false);
  const [editingSticker, setEditingSticker] = useState<CustomImageSticker | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const customBytes = useMemo(
    () => library.custom.reduce((sum, item) => sum + Math.round(item.src.length * 0.75), 0),
    [library.custom],
  );

  async function handleImageSaved(sticker: CustomImageSticker) {
    const exists = library.custom.some((item) => item.id === sticker.id);
    await saveStickerLibrary(upsertCustomSticker(library, sticker));
    setMakerOpen(false);
    setEditingSticker(null);
    setError(null);
    setDeleteId(null);
    setNotice(
      exists ? '照片贴纸已更新' : '已保存，去随感页长按空白处即可贴上',
    );
  }

  function closeMaker() {
    setMakerOpen(false);
    setEditingSticker(null);
  }

  async function removeCustom(item: CustomStickerDef) {
    if (deleteId !== item.id) {
      setDeleteId(item.id);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const placed = await loadPlacedStickers();
      await deleteCustomStickerFromStore(library, placed, item.id);
      setDeleteId(null);
      setNotice(`已删除「${item.name}」，画面上的也一起移除了`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除贴纸失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="zone" id="settings-stickers">
      <div className="zone-head">
        <span className="zone-name">随感贴纸</span>
        <span className="zone-note">本机 · 可自定义</span>
      </div>

      <div className="settings-block">
        <div className="settings-row">
          <span>我的照片贴纸</span>
          <span className="settings-value">
            {library.custom.length} 张 · 约 {formatSize(customBytes)}
          </span>
        </div>
        <div className="settings-actions sticker-manage-actions">
          <button
            type="button"
            className="chip"
            onClick={() => {
              setEditingSticker(null);
              setMakerOpen(true);
            }}
          >
            从照片做贴纸
          </button>
        </div>
        <p className="settings-hint">
          选照片在本机抠图，自动加暖白透明边，可随时重新编辑。抠图不上传，在随感页长按空白处即可贴到画面。
        </p>

        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="settings-hint sticker-manage-notice" role="status">
            {notice}
          </p>
        ) : null}

        {library.custom.length > 0 ? (
          <div className="sticker-manage-grid" role="list" aria-label="我的贴纸">
            {library.custom.map((item) => (
              <div className="sticker-manage-card" role="listitem" key={item.id}>
                <div className="sticker-manage-preview">
                  <StickerPreview def={item} maxWidth={96} maxHeight={72} />
                </div>
                <span className="sticker-manage-name" title={item.name}>
                  {item.name}
                </span>
                <div className="sticker-manage-card-actions">
                  <button
                    type="button"
                    className="sticker-manage-link"
                    disabled={busy}
                    onClick={() => {
                      setEditingSticker(item);
                      setMakerOpen(true);
                      setDeleteId(null);
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={`sticker-manage-link is-delete${
                      deleteId === item.id ? ' is-confirm' : ''
                    }`}
                    disabled={busy}
                    onClick={() => void removeCustom(item)}
                  >
                    {deleteId === item.id ? '确认删除' : '删除'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="settings-hint">
            还没有照片贴纸，选张照片做一个吧。
          </p>
        )}
      </div>

      {makerOpen ? (
        <StickerMaker
          editing={editingSticker ?? undefined}
          onClose={closeMaker}
          onSaved={handleImageSaved}
        />
      ) : null}
    </section>
  );
}
