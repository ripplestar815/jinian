import { NAV_TABS } from './BottomNav';
import type { View } from './BottomNav';
import { PlusIcon } from './Icons';

interface Props {
  view: View;
  onChange: (view: View) => void;
  onNew: () => void;
}

/** 平板横屏用的左侧竖向导航 */
export function NavRail({ view, onChange, onNew }: Props) {
  return (
    <nav className="nav-rail" aria-label="主导航">
      <div className="nav-rail-brand" aria-hidden="true">
        记念
      </div>
      <button
        type="button"
        className="nav-rail-new"
        onClick={onNew}
        aria-label="新建日程、纪念日或随感"
      >
        <PlusIcon className="nav-rail-new-icon" />
        <span>新建</span>
      </button>
      <div className="nav-rail-tabs">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = view === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              className={`nav-rail-tab${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onChange(tab.key)}
            >
              <Icon className="nav-rail-icon" />
              <span className="nav-rail-label">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
