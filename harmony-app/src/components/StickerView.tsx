import { stickerBaseSize } from '../lib/stickers';
import type { StickerDef } from '../lib/stickers';

interface Props {
  def: StickerDef;
  className?: string;
}

function DoodleArt({ builtinId }: { builtinId: string }) {
  const ink = '#2b2927';
  const common = {
    stroke: ink,
    strokeWidth: 2.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (builtinId) {
    case 'star':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M50 10.5 L61.8 35.8 L89.4 39.2 L68.7 58.6 L74.5 86 L50 71.3 L25.7 86.2 L31.5 58.8 L10.8 39.5 L38.4 36Z"
            fill="#f2c95c"
            {...common}
          />
          <path d="M48 26.5 52.4 32" stroke="#fffdf6" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.75" />
        </svg>
      );
    case 'heart':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M50 85C25 67 12.5 49.5 20.5 33.8 27 21.8 42.4 23.3 50 35.2 57.6 23.3 73 21.8 79.5 33.8 87.5 49.5 75 67 50 85Z"
            fill="#e58d88"
            {...common}
          />
          <path d="M30.5 37.5 C33 33 37.5 32 41 34.5" stroke="#fffdf6" strokeWidth="3.4" strokeLinecap="round" fill="none" opacity="0.7" />
        </svg>
      );
    case 'leaf':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M17 81C18 45 43 17 86 14 84 54 58 86 17 81Z"
            fill="#84c49e"
            {...common}
          />
          <path d="M29 72 C43 55 57 40 75 25 M42 57 L36 44 M56 42 L52 30" fill="none" {...common} strokeWidth="2.4" />
        </svg>
      );
    case 'flower':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <g fill="#f3b7c4" {...common}>
            <ellipse cx="50" cy="22" rx="13" ry="17" transform="rotate(-4 50 22)" />
            <ellipse cx="74" cy="38" rx="13" ry="17" transform="rotate(66 74 38)" />
            <ellipse cx="66" cy="68" rx="13" ry="17" transform="rotate(132 66 68)" />
            <ellipse cx="34" cy="68" rx="13" ry="17" transform="rotate(-132 34 68)" />
            <ellipse cx="26" cy="38" rx="13" ry="17" transform="rotate(-66 26 38)" />
          </g>
          <circle cx="50" cy="49" r="13" fill="#f0c653" {...common} />
          <path d="M45 47 C48 44 52 45 54 48" stroke="#fffdf6" strokeWidth="2.6" fill="none" strokeLinecap="round" opacity="0.8" />
        </svg>
      );
    case 'sun':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <g fill="none" {...common} strokeWidth="3.4">
            <path d="M50 7 50 18M50 82 50 93M7 50 18 50M82 50 93 50M20 20 28 28M72 72 80 80M80 20 72 28M28 72 20 80" />
          </g>
          <circle cx="50" cy="50" r="22" fill="#f2c95c" {...common} />
          <path d="M40 44 C43 38.5 50 37.5 55 41" stroke="#fffdf6" strokeWidth="3.4" fill="none" strokeLinecap="round" opacity="0.75" />
        </svg>
      );
    case 'cloud':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M25 70 C12 70 9 53 22 48 C24 33 43 27 54 37 C65 24 86 31 85 49 C96 52 94 71 80 70Z"
            fill="#c9def0"
            {...common}
          />
          <path d="M32 59 C35 55 40 54 44 55" stroke="#fffdf6" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.7" />
        </svg>
      );
    case 'moon':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M61 15 C40 20 24 39 25 59 C26 79 45 92 66 85 C50 79 41 65 42 48 C43 33 51 22 61 15Z"
            fill="#f0d894"
            {...common}
          />
          <path d="M72 30 75 38 83 41 75 44 72 52 69 44 61 41 69 38Z" fill="#f2c95c" stroke={ink} strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
      );
    case 'clover':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path d="M52 57 C53 69 56 79 65 86" fill="none" {...common} strokeWidth="3.2" />
          <g fill="#86b996" {...common}>
            <path d="M50 49 C35 49 26 37 31 27 C36 18 47 23 50 34 C53 23 64 18 69 27 C74 37 65 49 50 49Z" />
            <path d="M50 51 C43 37 43 25 52 18 C62 13 70 23 66 34 C63 42 56 48 50 51Z" transform="rotate(52 52 52)" />
            <path d="M50 51 C43 37 43 25 52 18 C62 13 70 23 66 34 C63 42 56 48 50 51Z" transform="rotate(-52 52 52)" />
          </g>
          <circle cx="51" cy="46" r="3.4" fill="#f0c653" stroke={ink} strokeWidth="2" />
        </svg>
      );
    case 'sparkle':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M47 14 C51 32 56 37 76 43 C57 48 52 54 46 82 C41 56 35 50 15 44 C34 38 41 32 47 14Z"
            fill="#eacb70"
            {...common}
          />
          <path d="M76 16 79 23 86 26 79 29 76 36 73 29 66 26 73 23Z" fill="#f3b7c4" stroke={ink} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="78" cy="69" r="4" fill="#84c49e" stroke={ink} strokeWidth="2" />
        </svg>
      );
    case 'berry':
      return (
        <svg className="sticker-doodle" viewBox="0 0 100 100" aria-hidden="true">
          <path d="M48 36 C40 27 34 22 27 20 C39 17 48 22 53 31 C60 21 70 18 81 22 C71 27 63 32 57 38Z" fill="#84c49e" {...common} />
          <g fill="#df9195" {...common}>
            <circle cx="38" cy="54" r="14" />
            <circle cx="62" cy="54" r="14" />
            <circle cx="50" cy="72" r="14" />
          </g>
          <g fill="#fffdf6" opacity="0.65">
            <ellipse cx="33" cy="49" rx="3.5" ry="2.4" transform="rotate(-25 33 49)" />
            <ellipse cx="57" cy="49" rx="3.5" ry="2.4" transform="rotate(-25 57 49)" />
            <ellipse cx="45" cy="67" rx="3.5" ry="2.4" transform="rotate(-25 45 67)" />
          </g>
        </svg>
      );
    default:
      return null;
  }
}

export function StickerView({ def, className }: Props) {
  const view =
    def.kind === 'image' ? (
      <span className="sticker-image">
        <img src={def.src} alt="" draggable={false} />
      </span>
    ) : (
      <DoodleArt builtinId={def.builtinId} />
    );
  return <span className={`sticker-view${className ? ` ${className}` : ''}`}>{view}</span>;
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
