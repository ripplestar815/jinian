import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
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

  // 挂到 body：调用方可能在带 transform 的容器里（.view / .sheet 的入场动画会留下
  // transform），那里面的 position: fixed 会以容器为包含块，遮罩就跟着页面一起滚了
  return createPortal(
    <div
      className="moment-zoom photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="看大图"
      onClick={onClose}
    >
      <div className="photo-viewer-stage">
        <img src={src} alt="照片" />
      </div>
      <button type="button" className="moment-zoom-close" onClick={onClose} aria-label="关闭">
        ✕
      </button>
      <div className="photo-viewer-bar" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="btn-primary photo-viewer-save" disabled={busy} onClick={handleSave}>
          {busy ? '保存中…' : native ? '保存到相册' : '下载这张'}
        </button>
        {msg ? <p className="photo-viewer-msg">{msg}</p> : null}
      </div>
    </div>,
    document.body,
  );
}