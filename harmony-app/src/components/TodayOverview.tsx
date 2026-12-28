import { useEffect, useMemo, useState } from 'react';
import { dayIndexOn } from '../lib/completion';
import { WEEKDAY_CN, formatMD, weekdayIdx } from '../lib/date';
import {
  calendarDayLevel,
  monthCalendarOf,
  monthKeyOf,
  scheduleStateOn,
  shiftMonth,
  tasksOnDate,
} from '../lib/calendar';
import { levelVar } from '../lib/priority';
import type { MelodyHintRequest, MelodyPlayRequest } from '../lib/melody';
import type { HeatmapGrid } from '../lib/stats';
import type { Schedule } from '../types';
import { CompletionHeatmap } from './CompletionHeatmap';

type JumpTarget = 'pending' | 'completed' | 'expired';

interface Props {
  today: string;
  pending: number;
  completedToday: number;
  expired: number;
  schedules: Schedule[];
  grid: HeatmapGrid;
  total: number;
  streak: number;
  melodyPlay?: MelodyPlayRequest | null;
  onExitMelodyPlay?: () => void;
  melodyHint?: MelodyHintRequest | null;
  onClearMelodyHint?: () => void;
  onJump: (target: JumpTarget) => void;
  onOpenSchedule: (schedule: Schedule) => void;
  /** 嵌在竖屏/手机的列表页里时不做底部对齐 */
  inline?: boolean;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/** 平板右侧没有选中日程时的默认内容：概览（月历 + 当天任务）+ 最近 5 周完成方格 */
export function TodayOverview({
  today,
  pending,
  completedToday,
  expired,
  schedules,
  grid,
  total,
  streak,
  melodyPlay = null,
  onExitMelodyPlay,
  melodyHint = null,
  onClearMelodyHint,
  onJump,
  onOpenSchedule,
  inline = false,
}: Props) {
  const weekday = WEEKDAY_CN[weekdayIdx(today)];
  const month = String(Number(today.slice(5, 7)));
  const day = String(Number(today.slice(8)));
  const currentMonth = monthKeyOf(today);
  const [calendarMonth, setCalendarMonth] = useState(currentMonth);
  const [selectedDate, setSelectedDate] = useState(today);

  useEffect(() => {
    setCalendarMonth(currentMonth);
    setSelectedDate(today);
  }, [currentMonth, today]);

  const weeks = useMemo(
    () => monthCalendarOf(calendarMonth, schedules),
    [calendarMonth, schedules],
  );
  const selectedTasks = useMemo(
    () => tasksOnDate(schedules, selectedDate),
    [schedules, selectedDate],
  );
  const [calendarYear, calendarMon] = calendarMonth.split('-').map(Number);

  function changeMonth(delta: number) {
    const next = shiftMonth(calendarMonth, delta);
    setCalendarMonth(next);
    setSelectedDate(next === currentMonth ? today : `${next}-01`);
  }

  function backToToday() {
    setCalendarMonth(currentMonth);
    setSelectedDate(today);
  }

  return (
    <div className={`overview-wrap${inline ? ' overview-inline' : ''}`}>
      <div className="pane-card overview">
        <div className="ov-head">
          <p className="kicker">概览 · Overview</p>
          <span className="ov-year">{today.slice(0, 4)}</span>
        </div>
        <h2 className="ov-date">
          {month} 月 {day} 日 <span className="ov-weekday">{weekday}</span>
        </h2>

        <div className="ov-stats">
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('pending')}
            aria-label="查看今天待办"
          >
            <b>{pending}</b>
            <span>今天待办</span>
          </button>
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('completed')}
            aria-label="查看今日完成"
          >
            <b>{completedToday}</b>
            <span>今日完成</span>
          </button>
          <button
            type="button"
            className="ov-stat"
            onClick={() => onJump('expired')}
            aria-label="查看已过期"
          >
            <b>{expired}</b>
            <span>已过期</span>
          </button>
        </div>

        <div className="ov-calendar">
          <div className="ov-cal-head">
            <button
              type="button"
              className="ov-cal-nav"
              onClick={() => changeMonth(-1)}
              aria-label="上个月"
            >
              ‹
            </button>
            <span className="ov-cal-month">
              {calendarYear} 年 {calendarMon} 月
            </span>
            {calendarMonth !== currentMonth ? (
              <button type="button" className="ov-cal-back" onClick={backToToday}>
                今天
              </button>
            ) : null}
            <button
              type="button"
              className="ov-cal-nav"
              onClick={() => changeMonth(1)}
              aria-label="下个月"
            >
              ›
            </button>
          </div>

          <div className="ov-cal-weekdays" aria-hidden="true">
            {WEEKDAYS.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>

          <div className="ov-cal-grid">
            {weeks.flat().map((cell, index) => {
              if (cell === null) {
                return <span key={`blank-${index}`} className="ov-cal-blank" aria-hidden="true" />;
              }
              const level = calendarDayLevel(cell.count);
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={`ov-cal-day${cell.date === today ? ' is-today' : ''}${
                    cell.date === selectedDate ? ' is-selected' : ''
                  }${level > 0 ? ` has-tasks lv-${level}` : ''}`}
                  aria-label={`${formatMD(cell.date)}，${cell.count} 条任务`}
                  aria-pressed={cell.date === selectedDate}
                  aria-current={cell.date === today ? 'date' : undefined}
                  onClick={() => setSelectedDate(cell.date)}
                >
                  <span className="ov-cal-num">{cell.day}</span>
                </button>
              );
            })}
          </div>

          <div className="ov-day-detail">
            <div className="ov-day-head">
              <span className="ov-day-title">
                {formatMD(selectedDate)} <em>{WEEKDAY_CN[weekdayIdx(selectedDate)]}</em>
                {selectedDate === today ? <span className="ov-day-today">今天</span> : null}
              </span>
              <span className="ov-day-count">
                {selectedTasks.length > 0 ? `${selectedTasks.length} 条任务` : '空闲'}
              </span>
            </div>
            {selectedTasks.length > 0 ? (
              <ul className="ov-day-list">
                {selectedTasks.map((schedule) => {
                  const state = scheduleStateOn(schedule, selectedDate, today);
                  const daily = schedule.completionMode === 'daily';
                  const meta = daily
                    ? `每天打卡 · 第 ${dayIndexOn(schedule, selectedDate)} 天`
                    : schedule.durationDays > 1
                      ? `第 ${dayIndexOn(schedule, selectedDate)} 天 · 共 ${schedule.durationDays} 天`
                      : '单日';
                  const stateClass = state.done
                    ? ' is-done'
                    : state.label === '已过期'
                      ? ' is-overdue'
                      : '';
                  return (
                    <li key={schedule.id}>
                      <button
                        type="button"
                        className={`ov-task${state.done ? ' is-done' : ''}`}
                        onClick={() => onOpenSchedule(schedule)}
                        aria-label={`${schedule.title.trim() || '未命名日程'}，${state.label}`}
                      >
                        <span
                          className="ov-task-dot"
                          style={{ backgroundColor: levelVar(schedule.priority) }}
                          aria-hidden="true"
                        />
                        <span className="ov-task-main">
                          <span className="ov-task-title">
                            {schedule.title.trim() || '未命名日程'}
                          </span>
                          <span className="ov-task-meta">{meta}</span>
                        </span>
                        <span className={`ov-task-state${stateClass}`}>{state.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="ov-day-empty">这一天没有安排。</p>
            )}
          </div>
        </div>

        <CompletionHeatmap
          grid={grid}
          total={total}
          streak={streak}
          today={today}
          melodyPlay={melodyPlay}
          onExitMelodyPlay={onExitMelodyPlay}
          melodyHint={melodyHint}
          onClearMelodyHint={onClearMelodyHint}
        />
      </div>
    </div>
  );
}
