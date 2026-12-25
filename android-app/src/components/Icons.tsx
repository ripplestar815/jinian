import type { ReactNode } from 'react';

interface IconProps {
  className?: string;
}

/**
 * 手绘线条图标：坐标刻意画得不完全正交，线条 1.8–2.4px。
 * 统一套 index.html 里的 #rough-icon 位移滤镜，和页面上的铅笔线保持同一种笔触。
 */
function HandSvg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={`hand-icon${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function TodayIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M4.6 6.6 19.2 5.9 19.5 19.3 4.9 19.7Z" />
      <path d="M4.7 9.6 19.4 9.1" />
      <path d="M8.1 4.3 8.4 7.2M15.5 4.1 15.8 7" />
      <circle cx="12" cy="14.4" r="1.5" fill="currentColor" stroke="none" />
    </HandSvg>
  );
}

/** 专注：手绘小秒表，对应番茄钟 / 台历计时 */
export function FocusIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M12 5.1c3.8-.1 7 2.9 7 6.7.1 3.9-3 7.2-6.9 7.3-3.9.1-7-3-7.1-6.9-.1-3.8 3-7 7-7.1Z" />
      <path d="M9.6 3.2 14.3 3.1" />
      <path d="M12 3.4 12.1 5.2" />
      <path d="M18.6 6.3 19.9 5.1" />
      <path d="M12.1 8.5 12.2 12 15.2 13.8" />
      <path d="M12 15.5 12.1 15.6" strokeWidth="2.4" />
    </HandSvg>
  );
}

export function AllIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M4.5 6.4 6.8 6.3 6.9 8.6 4.6 8.7Z" />
      <path d="M9.5 7.1 19.2 7" />
      <path d="M4.5 11.8 6.8 11.7 6.9 14 4.6 14.1Z" />
      <path d="M9.5 12.5 19.2 12.4" />
      <path d="M4.5 17.2 6.8 17.1 6.9 19.4 4.6 19.5Z" />
      <path d="M9.5 17.9 19.2 17.8" />
    </HandSvg>
  );
}

export function PauseIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M9.1 5.3 9.3 18.7" strokeWidth="2.8" />
      <path d="M14.9 5.2 15.1 18.8" strokeWidth="2.8" />
    </HandSvg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M12 4.9 12.2 19.1M4.9 12.1 19.1 11.9" strokeWidth="2.2" />
    </HandSvg>
  );
}

/** 纪念：一颗手绘的心，纪念日 / 倒计时 */
export function AnniversaryIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M12 19.3C7.7 16 4.7 13.3 4.7 9.8 4.7 7.5 6.5 5.9 8.6 5.9c1.4 0 2.7.8 3.4 2 .7-1.2 2-2 3.4-2 2.1 0 3.9 1.6 3.9 3.9 0 3.5-3 6.2-7.3 9.5Z" />
    </HandSvg>
  );
}

export function MomentsIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M4.6 5.6 19.3 5 19.6 19.3 4.9 19.6Z" />
      <path d="M4.9 16.1 9.4 11.4 12.6 14.5 15 12.1 19.2 16.3" />
      <circle cx="15.4" cy="9.2" r="1.6" />
    </HandSvg>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3.4 12.1 6.5M12 17.5 12.1 20.6M3.4 12 6.5 12.1M17.5 12 20.6 12.1" />
      <path d="M5.9 5.9 8.1 8.1M15.9 15.9 18.1 18.1M18.1 5.9 15.9 8.1M8.1 15.9 5.9 18.1" />
    </HandSvg>
  );
}

/** 记录：一条时间线，节点对应每天的变化 */
export function RecordsIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M6.3 4.9 6.4 19.2" />
      <circle cx="6.4" cy="6.6" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="6.4" cy="12" r="1.4" />
      <circle cx="6.4" cy="17.4" r="1.4" />
      <path d="M10.6 6.6 18.8 6.5M10.6 12 17.2 11.9M10.6 17.4 18.6 17.3" />
    </HandSvg>
  );
}

/** 列表行里标记「有详细说明」的小纸页 */
export function NoteIcon({ className }: IconProps) {
  return (
    <HandSvg className={className}>
      <path d="M6.2 4.8 14.6 4.6 18.6 8.5 18.5 19.2 6.4 19.4Z" />
      <path d="M14.4 4.7 14.3 8.7 18.4 8.6" />
      <path d="M8.6 11.6 15.8 11.5M8.7 14.6 13.6 14.5" />
    </HandSvg>
  );
}