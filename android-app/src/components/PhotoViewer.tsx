import { useEffect, useState } from 'react';
import { isNativePlatform } from '../lib/platform/env';
import { saveOnePhoto } from '../lib/photo-save';

interface Props {
  /** 要看的照片（data URL） */
  src: string;
  /** 存进相册时用的文件名 */
  name: string;
  onClose: () => void;
}

/**
 * 全屏看一张照片，右下角给「保存到相册 / 下载这张」。
 * 随感和记录都用它，省得两处各写一套。
 */
export function PhotoViewer({ src, name, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const native = isNativePlatform();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSave(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setBusy(true);
    setMsg(null);
    try {
      const { saved, canceled } = await saveOnePhoto(src, name);
      if (canceled) setMsg('已取消，没有保存');
      else if (saved > 0) setMsg(native ? '已保存到相册' : '已下载');
      else setMsg('保存失败，请重试');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="moment-zoom photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="看大图"
      onClick={onClose}
    >
      <img src={src} alt="照片" />
      <button type="button" className="moment-zoom-close" onClick={onClose} aria-label="关闭">
        ✕
      </button>
      <div className="photo-viewer-bar" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="btn-primary photo-viewer-save" disabled={busy} onClick={handleSave}>
          {busy ? '保存中…' : native ? '保存到相册' : '下载这张'}
        </button>
        {msg ? <p className="photo-viewer-msg">{msg}</p> : null}
      </div>
    </div>
  );
}