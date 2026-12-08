import { useTheme } from '../lib/theme';

function SunIcon() {
  return (
    <svg className="theme-icon" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="3.9" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M10 1.4v2.4M10 16.2v2.4M1.4 10h2.4M16.2 10h2.4M4 4l1.7 1.7M14.3 14.3L16 16M16 4l-1.7 1.7M5.7 14.3L4 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg className="theme-icon" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M16.1 12.3A6.9 6.9 0 0 1 7.7 3.9a6.9 6.9 0 1 0 8.4 8.4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 页头右上角的深浅色开关：图标表示当前模式，点一下切到另一种 */
export function ThemeToggle() {
  const { mode, toggle } = useTheme();
  const isDark = mode === 'dark';

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggle}
      aria-label={isDark ? '当前深色模式，点击切换到浅色' : '当前浅色模式，点击切换到深色'}
      title={isDark ? '切换到浅色' : '切换到深色'}
    >
      {isDark ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
