import { stickerBaseSize } from '../lib/stickers';
import type { StickerDef } from '../lib/stickers';

interface Props {
  def: StickerDef;
  className?: string;
}

export function StickerView({ def, className }: Props) {
  return (
    <span className={`sticker-view${className ? ` ${className}` : ''}`}>
      <span className="sticker-image">
        <img src={def.src} alt="" draggable={false} />
      </span>
    </span>
  );
}

/** 贴纸库 / 托盘里的小预览：按原始比例缩放，不变形 */
export function StickerPreview({
  def,
  maxWidth = 78,
  maxHeight = 54,
}: {
  def: StickerDef;
  maxWidth?: number;
  maxHeight?: number;
}) {
  const base = stickerBaseSize(def);
  const scale = Math.min(1, maxWidth / base.width, maxHeight / base.height);
  const width = Math.max(1, Math.round(base.width * scale));
  const height = Math.max(1, Math.round(base.height * scale));
  return (
    <span className="sticker-preview-box" style={{ width, height }} aria-hidden="true">
      <span
        className="sticker-preview-stage"
        style={{
          width: base.width,
          height: base.height,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        <StickerView def={def} />
      </span>
    </span>
  );
}
