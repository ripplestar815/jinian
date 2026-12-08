import { getMeta, setMeta } from './db.ts';
import { isNativePlatform } from './platform/env';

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
  return isNativePlatform() ? '鸿蒙手机' : '网页';
}