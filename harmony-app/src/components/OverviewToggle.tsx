interface Props {
  open: boolean;
  onToggle: () => void;
}

/** 页头的小手绘日历：竖屏/手机上打开右侧那块今日概览 */
export function OverviewToggle({ open, onToggle }: Props) {
  return (
    <button
      type="button"
      className={`overview-toggle${open ? ' active' : ''}`}
      aria-label={open ? '收起今日概览' : '查看今日概览'}
      aria-pressed={open}
      title={open ? '收起今日概览' : '查看今日概览'}
      onClick={onToggle}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect
          x="2.7"
          y="4.4"
          width="14.6"
          height="12.4"
          rx="1.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M6 2.6v3.2M14 2.6v3.2M2.9 8.2h14.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M6.2 11.2h.1M10 11.2h.1M13.8 11.2h.1M6.2 14.1h.1M10 14.1h.1"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}
