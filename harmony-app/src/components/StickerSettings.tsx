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
      exists
        ? '照片贴纸已更新'
        : '照片贴纸已保存，去随感页长按空白处唤出贴纸托盘就能贴到画面上',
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
      setNotice(`已删除贴纸「${item.name}」，随感页上用到它的位置也一起收走了`);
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
          选一张照片，在本机用套索或魔棒抠出人像、风景；默认拖动画布，双指捏合可放大 / 缩小查看细节，
          画错了随时撤回上一步，自动加暖白贴纸边保存为透明贴纸。做好的贴纸还能再点「编辑」调整。
          抠图只在本机处理，不联网、不上传；随感页长按空白处就能唤出贴纸托盘。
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
            还没有照片贴纸。选一张照片抠出人像或风景，就能当贴纸贴到随感画面上。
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
