import type { ComponentType } from 'react';
import {
  AnniversaryIcon,
  FocusIcon,
  MomentsIcon,
  PlusIcon,
  RecordsIcon,
  SettingsIcon,
  TodayIcon,
} from './Icons';

export type View = 'schedule' | 'focus' | 'moments' | 'anniversary' | 'records' | 'settings';
export type ScheduleTab = 'today' | 'open';

interface Props {
  view: View;
  onChange: (view: View) => void;
  onNew: () => void;
}

export const NAV_TABS: Array<{ key: View; label: string; icon: ComponentType<{ className?: string }> }> = [
  { key: 'schedule', label: '日程', icon: TodayIcon },
  { key: 'anniversary', label: '纪念', icon: AnniversaryIcon },
  { key: 'focus', label: '专注', icon: FocusIcon },
  { key: 'moments', label: '随感', icon: MomentsIcon },
  { key: 'records', label: '记录', icon: RecordsIcon },
  { key: 'settings', label: '设置', icon: SettingsIcon },
];

function Tab({
  tab,
  active,
  onClick,
}: {
  tab: (typeof NAV_TABS)[number];
  active: boolean;
  onClick: () => void;
}) {
  const Icon = tab.icon;
  return (
    <button
      type="button"
      className={`nav-tab${active ? ' active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon className="nav-tab-icon" />
      <span className="nav-tab-label">{tab.label}</span>
    </button>
  );
}

export function BottomNav({ view, onChange, onNew }: Props) {
  const split = Math.floor(NAV_TABS.length / 2);
  return (
    <nav className="nav">
      <div className="nav-group">
        {NAV_TABS.slice(0, split).map((tab) => (
          <Tab key={tab.key} tab={tab} active={view === tab.key} onClick={() => onChange(tab.key)} />
        ))}
      </div>
      <button type="button" className="nav-new" onClick={onNew} aria-label="新建日程、纪念日或随感">
        <PlusIcon className="nav-new-icon" />
        <span className="nav-new-label">新建</span>
      </button>
      <div className="nav-group">
        {NAV_TABS.slice(split).map((tab) => (
          <Tab key={tab.key} tab={tab} active={view === tab.key} onClick={() => onChange(tab.key)} />
        ))}
      </div>
    </nav>
  );
}