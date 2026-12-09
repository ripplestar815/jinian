/**
 * 首启隐私同意的本机记录（纯逻辑 + 一层极薄的 localStorage 包装）。
 *
 * 设计约束：
 * - 只记录政策版本，不记录任何用户身份信息；
 * - 版本不匹配、JSON 损坏、读取异常一律当作「未同意」，宁可多弹一次；
 * - 写入必须读回校验，写不进去就当没同意（避免下次静默跳过提示）。
 *
 * 解析与比对是纯函数，测试见 tests/privacy-consent.test.ts，不依赖浏览器。
 */

/** 独立键名：与应用版本号、其他设置分开，避免被别的清理逻辑带走 */
export const CONSENT_KEY = 'jinian.privacy.consent';

export interface ConsentRecord {
  /** 同意时对应的政策版本（= POLICY_VERSION） */
  version: string;
  /** 同意时间，ISO 字符串；仅留痕，不参与判断 */
  at: string;
}

/** 解析存储里的原始字符串；任何异常都返回 null（= 未同意） */
export function parseConsent(raw: string | null | undefined): ConsentRecord | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;
    const version = record.version;
    if (typeof version !== 'string' || version.length === 0) return null;
    return {
      version,
      at: typeof record.at === 'string' ? record.at : '',
    };
  } catch {
    return null;
  }
}

/** 记录是否覆盖当前政策版本 */
export function consentMatches(raw: string | null | undefined, currentVersion: string): boolean {
  const record = parseConsent(raw);
  return record !== null && record.version === currentVersion;
}

/** 序列化同意记录 */
export function serializeConsent(version: string, at: string): string {
  return JSON.stringify({ version, at });
}

/**
 * 取 localStorage。隐私模式 / 权限受限 / 服务端渲染下可能直接抛错，
 * 一律当作「不可用」，由调用方按未同意处理。
 */
function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(store: Storage): string | null {
  try {
    return store.getItem(CONSENT_KEY);
  } catch {
    return null;
  }
}

/** 当前设备是否已同意当前版本政策 */
export function hasConsent(currentVersion: string): boolean {
  const store = storage();
  if (!store) return false;
  return consentMatches(readRaw(store), currentVersion);
}

/**
 * 写入同意记录，返回是否真正落盘。
 * 写入后读回校验：只有读得回来且版本对得上才算成功。
 */
export function recordConsent(currentVersion: string, now: Date = new Date()): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(CONSENT_KEY, serializeConsent(currentVersion, now.toISOString()));
  } catch {
    return false;
  }
  return consentMatches(readRaw(store), currentVersion);
}
