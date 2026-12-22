import { getMeta, setMeta } from './db.ts';
import { isNativePlatform, platform } from './platform/env';

const DEVICE_KEY = 'deviceId';

/** 本机唯一标识：导出备份时写进文件，将来做多端合并时用来打破平局 */
export async function getDeviceId(): Promise<string> {
  const existing = await getMeta<string>(DEVICE_KEY);
  if (existing) return existing;
  const cryptoApi = globalThis.crypto;
  const id =
    cryptoApi && typeof cryptoApi.randomUUID === 'function'
      ? cryptoApi.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await setMeta(DEVICE_KEY, id);
  return id;
}

export function getDeviceName(): string {
  if (!isNativePlatform()) return '网页';
  return platform === 'android' ? '安卓手机' : '鸿蒙手机';
}

/** 系统设置里打开本应用通知权限的路径（安卓与鸿蒙的菜单叫法不同） */
export function notificationSettingsPath(): string {
  return platform === 'android' ? '设置 → 应用 → 记念 → 通知' : '设置 → 通知和状态栏 → 记念';
}
