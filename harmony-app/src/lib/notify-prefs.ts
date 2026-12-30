import { useCallback, useEffect, useState } from 'react';

/**
 * 通知总开关与默认提醒时间（本机偏好，只存在 localStorage，随备份导出与恢复）。
 *
 * - enabled：总开关。关掉后不再向系统登记任何提醒，新建日程也默认不开启提醒。
 * - time：默认提醒时间，新建日程默认用它；已有日程仍保留各自的设置。
 * - asked：是否自动申请过一次系统通知权限，避免每次启动都弹系统授权框。
 */

export const NOTIFY_ENABLED_KEY = 'jinian.notify.enabled';
export const NOTIFY_TIME_KEY = 'jinian.notify.time';
export const NOTIFY_ASKED_KEY = 'jinian.notify.permissionAsked';

export const DEFAULT_NOTIFY_TIME = '09:00';

export interface NotifyPrefs {
  enabled: boolean;
  time: string;
  asked: boolean;
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  const store = storage();
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(key, value);
  } catch {
    /* 隐私模式下写不进去，按默认值继续使用 */
  }
}

/** 只接受 HH:MM，其余一律视为没设置 */
export function isValidNotifyTime(text: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(text);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

export function readNotifyPrefs(): NotifyPrefs {
  const enabled = readRaw(NOTIFY_ENABLED_KEY) !== '0';
  const storedTime = readRaw(NOTIFY_TIME_KEY);
  const time = storedTime && isValidNotifyTime(storedTime) ? storedTime : DEFAULT_NOTIFY_TIME;
  const asked = readRaw(NOTIFY_ASKED_KEY) === '1';
  return { enabled, time, asked };
}

export function setNotifyEnabled(enabled: boolean): void {
  writeRaw(NOTIFY_ENABLED_KEY, enabled ? '1' : '0');
  emit();
}

export function setNotifyTime(time: string): void {
  if (!isValidNotifyTime(time)) return;
  writeRaw(NOTIFY_TIME_KEY, time);
  emit();
}

export function markNotifyPermissionAsked(): void {
  writeRaw(NOTIFY_ASKED_KEY, '1');
  emit();
}

export function useNotifyPrefs() {
  const [prefs, setPrefs] = useState<NotifyPrefs>(() => readNotifyPrefs());

  useEffect(() => {
    const sync = () => setPrefs(readNotifyPrefs());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const updateEnabled = useCallback((next: boolean) => {
    setNotifyEnabled(next);
  }, []);

  const updateTime = useCallback((next: string) => {
    setNotifyTime(next);
  }, []);

  return {
    ...prefs,
    setEnabled: updateEnabled,
    setTime: updateTime,
  };
}
