import { common } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { formBindingData, formProvider } from '@kit.FormKit';
import { util } from '@kit.ArkTS';

const SNAPSHOT_FILE: string = 'widget-snapshot.json';
const FORMS_FILE: string = 'widget-forms.json';
const ANNIVERSARY_SNAPSHOT_FILE: string = 'anniversary-snapshot.json';
const PENDING_PIN_FILE: string = 'widget-pin-pending.json';
const PENDING_PIN_TTL_MS: number = 2 * 60 * 1000;
const ANNIVERSARY_COVER_PREFIX: string = 'anniv-cover-';
const ANNIVERSARY_COVER_KEY: string = 'annivCover';

export interface WidgetItem {
  title: string;
  meta: string;
  color: string;
}

export interface WidgetSnapshot {
  version: number;
  date: string;
  dateLabel: string;
  weekday: string;
  theme: string;
  themePreference: string;
  pendingCount: number;
  completedToday: number;
  items: WidgetItem[];
  generatedAt: number;
}

export interface WidgetFormRecord {
  formId: string;
  dimension: string;
  /** 'today' 今日待办；'anniversary' 纪念日。旧记录没有该字段，按今日待办处理 */
  kind: string;
  /** 纪念日卡片绑定的纪念日 id；空表示尚未绑定 */
  itemId: string;
}

export interface WidgetRefreshStats {
  updated: number;
  skipped: number;
}

/** 每个卡片最近一次成功下发的数据签名，内容没变就不再调用 updateForm */
const lastCardSignatures: Map<string, string> = new Map<string, string>();
/** 纪念日卡片单独一份签名，数据字段与今日待办不同 */
const lastAnniversarySignatures: Map<string, string> = new Map<string, string>();

/** 传给卡片页的数据；全部用字符串，避免绑定数据序列化后类型不一致 */
export interface WidgetCardData {
  dateLabel: string;
  dateShort: string;
  weekday: string;
  theme: string;
  themePreference: string;
  pendingCount: string;
  completedToday: string;
  stale: string;
  hasSnapshot: string;
  itemsJson: string;
  footer: string;
  dimension: string;
}

function readText(context: common.Context, name: string): string {
  const path: string = `${context.filesDir}/${name}`;
  try {
    if (!fs.accessSync(path)) {
      return '';
    }
    return fs.readTextSync(path);
  } catch (error) {
    return '';
  }
}

function writeText(context: common.Context, name: string, text: string): void {
  const path: string = `${context.filesDir}/${name}`;
  const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
  try {
    fs.writeSync(file.fd, text);
  } finally {
    fs.closeSync(file);
  }
}

export function parseWidgetSnapshot(raw: string): WidgetSnapshot | null {
  if (raw.length === 0) {
    return null;
  }
  try {
    const value = JSON.parse(raw) as WidgetSnapshot;
    if (value === null || value === undefined) {
      return null;
    }
    if (
      value.version !== 1 ||
      typeof value.date !== 'string' ||
      typeof value.dateLabel !== 'string' ||
      typeof value.weekday !== 'string' ||
      typeof value.pendingCount !== 'number' ||
      typeof value.completedToday !== 'number' ||
      !Array.isArray(value.items)
    ) {
      return null;
    }
    const items: WidgetItem[] = [];
    for (const item of value.items) {
      if (item === null || item === undefined) {
        continue;
      }
      if (
        typeof item.title !== 'string' ||
        typeof item.meta !== 'string' ||
        typeof item.color !== 'string'
      ) {
        continue;
      }
      items.push({ title: item.title, meta: item.meta, color: item.color });
    }
    const pending: number = Math.max(0, Math.trunc(value.pendingCount));
    const completed: number = Math.max(0, Math.trunc(value.completedToday));
    const generated: number = typeof value.generatedAt === 'number' ? value.generatedAt : 0;
    const theme: string = value.theme === 'dark' ? 'dark' : 'light';
    const rawPreference: string =
      typeof value.themePreference === 'string' ? value.themePreference : '';
    const themePreference: string =
      rawPreference === 'system' || rawPreference === 'light' || rawPreference === 'dark'
        ? rawPreference
        : '';
    return {
      version: 1,
      date: value.date,
      dateLabel: value.dateLabel,
      weekday: value.weekday,
      theme: theme,
      themePreference: themePreference,
      pendingCount: pending,
      completedToday: completed,
      items: items,
      generatedAt: generated
    };
  } catch (error) {
    return null;
  }
}

export function saveWidgetSnapshot(context: common.Context, raw: string): WidgetSnapshot {
  const snapshot: WidgetSnapshot | null = parseWidgetSnapshot(raw);
  if (snapshot === null) {
    throw new Error('桌面卡片快照格式错误');
  }
  writeText(context, SNAPSHOT_FILE, JSON.stringify(snapshot));
  return snapshot;
}

export function loadWidgetSnapshot(context: common.Context): WidgetSnapshot | null {
  return parseWidgetSnapshot(readText(context, SNAPSHOT_FILE));
}

export function listWidgetForms(context: common.Context): WidgetFormRecord[] {
  const raw: string = readText(context, FORMS_FILE).trim();
  if (raw.length === 0) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as WidgetFormRecord[];
    if (!Array.isArray(parsed)) {
      return [];
    }
    const out: WidgetFormRecord[] = [];
    for (const row of parsed) {
      if (row === null || row === undefined) {
        continue;
      }
      if (typeof row.formId === 'string' && row.formId.length > 0) {
        out.push({
          formId: row.formId,
          dimension: typeof row.dimension === 'string' ? row.dimension : '',
          kind: row.kind === 'anniversary' ? 'anniversary' : 'today',
          itemId: typeof row.itemId === 'string' ? row.itemId : ''
        });
      }
    }
    return out;
  } catch (error) {
    return [];
  }
}

export function addWidgetForm(
  context: common.Context,
  formId: string,
  dimension: string,
  kind: string = 'today',
  itemId: string = ''
): void {
  if (formId.length === 0) {
    return;
  }
  lastCardSignatures.delete(formId);
  lastAnniversarySignatures.delete(formId);
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.formId !== formId
  );
  forms.push({
    formId: formId,
    dimension: dimension,
    kind: kind === 'anniversary' ? 'anniversary' : 'today',
    itemId: itemId
  });
  writeText(context, FORMS_FILE, JSON.stringify(forms));
}

export function removeWidgetForm(context: common.Context, formId: string): void {
  lastCardSignatures.delete(formId);
  lastAnniversarySignatures.delete(formId);
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.formId !== formId
  );
  writeText(context, FORMS_FILE, JSON.stringify(forms));
}

/** 当前版本支持的卡片尺寸：纪念日只有 2*2，今日待办支持 2*2 / 2*4 */
function isSupportedFormDimension(kind: string, dimension: string): boolean {
  if (kind === 'anniversary') {
    return dimension === '2*2';
  }
  return dimension === '2*2' || dimension === '2*4';
}

/**
 * 用系统当前仍在桌面上的卡片列表校准本地记录。
 * onRemoveForm 在覆盖安装、系统侧移除等场景下可能不回调；早期版本的纪念日 2*4 卡片
 * 在配置去掉 2*4 后也可能变成无法操作的残留实例，这里一并清掉。
 */
export async function reconcileWidgetForms(context: common.Context): Promise<WidgetFormRecord[]> {
  const stored: WidgetFormRecord[] = listWidgetForms(context);
  if (stored.length === 0) {
    return stored;
  }
  let mutated: boolean = false;
  const forms: WidgetFormRecord[] = [];
  for (const row of stored) {
    if (row.dimension.length > 0 && !isSupportedFormDimension(row.kind, row.dimension)) {
      mutated = true;
      lastCardSignatures.delete(row.formId);
      lastAnniversarySignatures.delete(row.formId);
      continue;
    }
    forms.push(row);
  }
  if (mutated) {
    writeText(context, FORMS_FILE, JSON.stringify(forms));
  }
  if (forms.length === 0) {
    return forms;
  }
  try {
    const running = await formProvider.getPublishedRunningFormInfos();
    const liveDimensions: Map<string, string> = new Map<string, string>();
    for (const info of running) {
      if (typeof info.formId === 'string' && info.formId.length > 0) {
        liveDimensions.set(info.formId, dimensionNameOf(info.dimension));
      }
    }
    const next: WidgetFormRecord[] = [];
    let changed: boolean = false;
    for (const row of forms) {
      const live: string | undefined = liveDimensions.get(row.formId);
      if (live === undefined) {
        changed = true;
        lastCardSignatures.delete(row.formId);
        lastAnniversarySignatures.delete(row.formId);
        continue;
      }
      if (live.length > 0 && !isSupportedFormDimension(row.kind, live)) {
        changed = true;
        lastCardSignatures.delete(row.formId);
        lastAnniversarySignatures.delete(row.formId);
        continue;
      }
      if (live.length > 0 && live !== row.dimension) {
        changed = true;
        next.push({ formId: row.formId, dimension: live, kind: row.kind, itemId: row.itemId });
      } else {
        next.push(row);
      }
    }
    if (changed) {
      writeText(context, FORMS_FILE, JSON.stringify(next));
    }
    return next;
  } catch (error) {
    // 旧系统没有该接口或读取失败时保留现有记录，避免误清
    return forms;
  }
}

export function findWidgetForm(context: common.Context, formId: string): WidgetFormRecord | null {
  const found: WidgetFormRecord | undefined = listWidgetForms(context).find(
    (row: WidgetFormRecord) => row.formId === formId
  );
  return found === undefined ? null : found;
}

export function dimensionOfForm(context: common.Context, formId: string): string {
  const found: WidgetFormRecord | undefined = listWidgetForms(context).find(
    (row: WidgetFormRecord) => row.formId === formId
  );
  return found === undefined ? '' : found.dimension;
}

/** 给某张卡片换绑纪念日；返回是否找到这张卡片 */
export function bindWidgetForm(context: common.Context, formId: string, itemId: string): boolean {
  const forms: WidgetFormRecord[] = listWidgetForms(context);
  let found: boolean = false;
  const next: WidgetFormRecord[] = [];
  for (const row of forms) {
    if (row.formId === formId) {
      found = true;
      next.push({ formId: row.formId, dimension: row.dimension, kind: row.kind, itemId: itemId });
    } else {
      next.push(row);
    }
  }
  if (!found) {
    return false;
  }
  lastAnniversarySignatures.delete(formId);
  writeText(context, FORMS_FILE, JSON.stringify(next));
  return true;
}

export function dimensionNameOf(value: Object | undefined): string {
  if (value === undefined || typeof value !== 'number') {
    return '';
  }
  switch (value as number) {
    case 1:
      return '1*2';
    case 2:
      return '2*2';
    case 3:
      return '2*4';
    case 4:
      return '4*4';
    case 6:
      return '1*1';
    case 7:
      return '6*4';
    default:
      return '';
  }
}

export function todayISO(): string {
  const now: Date = new Date();
  const month: number = now.getMonth() + 1;
  const day: number = now.getDate();
  const mm: string = month < 10 ? `0${month}` : `${month}`;
  const dd: string = day < 10 ? `0${day}` : `${day}`;
  return `${now.getFullYear()}-${mm}-${dd}`;
}

function dateShortOf(date: string, weekday: string): string {
  const parts: string[] = date.split('-');
  if (parts.length !== 3) {
    return weekday;
  }
  const month: number = parseInt(parts[1], 10);
  const day: number = parseInt(parts[2], 10);
  if (Number.isNaN(month) || Number.isNaN(day)) {
    return weekday;
  }
  return weekday.length > 0 ? `${month}/${day} ${weekday}` : `${month}/${day}`;
}

function emptyCardData(footer: string, dimension: string): WidgetCardData {
  return {
    dateLabel: '今天',
    dateShort: '今天',
    weekday: '',
    theme: 'light',
    themePreference: 'system',
    pendingCount: '',
    completedToday: '',
    stale: '1',
    hasSnapshot: '0',
    itemsJson: '[]',
    footer: footer,
    dimension: dimension
  };
}

export function widgetCardData(
  snapshot: WidgetSnapshot | null,
  today: string,
  dimension: string
): WidgetCardData {
  if (snapshot === null) {
    return emptyCardData('打开记念同步今日待办', dimension);
  }
  if (snapshot.date !== today) {
    const stale: WidgetCardData = {
      dateLabel: '今天',
      dateShort: '今天',
      weekday: '',
      theme: snapshot.theme,
      themePreference: snapshot.themePreference,
      pendingCount: '',
      completedToday: '',
      stale: '1',
      hasSnapshot: '1',
      itemsJson: '[]',
      footer: '打开记念更新今日待办',
      dimension: dimension
    };
    return stale;
  }

  const items: WidgetItem[] = snapshot.items;
  let footer: string = '';
  if (snapshot.pendingCount === 0) {
    footer = snapshot.completedToday > 0 ? `今日已完成 ${snapshot.completedToday} 条` : '今天没有待办';
  } else if (snapshot.pendingCount > items.length) {
    footer = `还有 ${snapshot.pendingCount - items.length} 条`;
  } else if (snapshot.completedToday > 0) {
    footer = `今日已完成 ${snapshot.completedToday} 条`;
  }

  return {
    dateLabel: snapshot.dateLabel,
    dateShort: dateShortOf(snapshot.date, snapshot.weekday),
    weekday: snapshot.weekday,
    theme: snapshot.theme,
    themePreference: snapshot.themePreference,
    pendingCount: `${snapshot.pendingCount}`,
    completedToday: `${snapshot.completedToday}`,
    stale: '0',
    hasSnapshot: '1',
    itemsJson: JSON.stringify(items),
    footer: footer,
    dimension: dimension
  };
}

/** App 推送新快照后并行刷新所有已添加的卡片，数据未变的卡片跳过 */
export async function refreshWidgetForms(
  context: common.Context,
  snapshot: WidgetSnapshot
): Promise<WidgetRefreshStats> {
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.kind === 'today'
  );
  if (forms.length === 0) {
    return { updated: 0, skipped: 0 };
  }
  const today: string = todayISO();
  const pending: Array<Promise<void>> = [];
  let updated: number = 0;
  let skipped: number = 0;
  for (const form of forms) {
    const data: WidgetCardData = widgetCardData(snapshot, today, form.dimension);
    const signature: string = JSON.stringify(data);
    if (lastCardSignatures.get(form.formId) === signature) {
      skipped += 1;
      continue;
    }
    lastCardSignatures.set(form.formId, signature);
    updated += 1;
    const formId: string = form.formId;
    const task: Promise<void> = formProvider
      .updateForm(formId, formBindingData.createFormBindingData(data))
      .then(() => {})
      .catch(() => {
        // 单个卡片更新失败不影响其他卡片，清掉签名以便下次重试
        if (lastCardSignatures.get(formId) === signature) {
          lastCardSignatures.delete(formId);
        }
      });
    pending.push(task);
  }
  if (pending.length > 0) {
    await Promise.all(pending);
  }
  return { updated: updated, skipped: skipped };
}

// ================= 纪念日 / 倒计时卡片 =================

export interface AnniversaryWidgetItem {
  id: string;
  title: string;
  date: string;
  mode: string;
  yearly: boolean;
  pinned: boolean;
  coverKind: string;
  coverId: string;
  /** 照片封面的内容指纹，用来生成唯一的图片地址，换封面/换绑后卡片才会重新加载 */
  coverVersion: string;
}

export interface AnniversaryWidgetSnapshot {
  version: number;
  today: string;
  items: AnniversaryWidgetItem[];
  generatedAt: number;
}

export interface AnniversaryStatusText {
  daysText: string;
  unitText: string;
  statusText: string;
  dateText: string;
}

/** 传给纪念日卡片页的数据；除 formImages 外全是字符串 */
export interface AnniversaryCardData {
  title: string;
  daysText: string;
  unitText: string;
  statusText: string;
  dateText: string;
  hasItem: string;
  coverKind: string;
  coverId: string;
  imgSrc: string;
  itemId: string;
  footer: string;
  formImages?: Record<string, number>;
}

export function parseAnniversarySnapshot(raw: string): AnniversaryWidgetSnapshot | null {
  if (raw.length === 0) {
    return null;
  }
  try {
    const value = JSON.parse(raw) as AnniversaryWidgetSnapshot;
    if (value === null || value === undefined) {
      return null;
    }
    if (
      value.version !== 1 ||
      typeof value.today !== 'string' ||
      !Array.isArray(value.items)
    ) {
      return null;
    }
    const items: AnniversaryWidgetItem[] = [];
    for (const row of value.items) {
      if (row === null || row === undefined) {
        continue;
      }
      if (
        typeof row.id !== 'string' ||
        row.id.length === 0 ||
        typeof row.title !== 'string' ||
        typeof row.date !== 'string' ||
        typeof row.mode !== 'string' ||
        typeof row.coverKind !== 'string' ||
        typeof row.coverId !== 'string'
      ) {
        continue;
      }
      items.push({
        id: row.id,
        title: row.title,
        date: row.date,
        mode: row.mode === 'since' ? 'since' : 'until',
        yearly: row.yearly === true,
        pinned: row.pinned === true,
        coverKind: row.coverKind === 'photo' ? 'photo' : 'preset',
        coverId: row.coverId,
        coverVersion: typeof row.coverVersion === 'string' ? row.coverVersion : ''
      });
    }
    const generated: number = typeof value.generatedAt === 'number' ? value.generatedAt : 0;
    return { version: 1, today: value.today, items: items, generatedAt: generated };
  } catch (error) {
    return null;
  }
}

export function saveAnniversarySnapshot(context: common.Context, raw: string): AnniversaryWidgetSnapshot {
  const snapshot: AnniversaryWidgetSnapshot | null = parseAnniversarySnapshot(raw);
  if (snapshot === null) {
    throw new Error('纪念日卡片数据格式错误');
  }
  writeText(context, ANNIVERSARY_SNAPSHOT_FILE, JSON.stringify(snapshot));
  return snapshot;
}

export function loadAnniversarySnapshot(context: common.Context): AnniversaryWidgetSnapshot | null {
  return parseAnniversarySnapshot(readText(context, ANNIVERSARY_SNAPSHOT_FILE));
}

/**
 * 新加纪念日卡片用：优先选尚未被其他卡片绑定的条目（保持快照顺序，置顶优先）；
 * 如果所有条目都被绑过，就选被绑定次数最少的那条。
 */
export function pickDefaultAnniversaryItemId(
  context: common.Context,
  snapshot: AnniversaryWidgetSnapshot | null
): string {
  if (snapshot === null || snapshot.items.length === 0) {
    return '';
  }
  const boundIds: string[] = [];
  for (const row of listWidgetForms(context)) {
    if (row.kind === 'anniversary' && row.itemId.length > 0) {
      boundIds.push(row.itemId);
    }
  }
  let chosen: string = '';
  let bestCount: number = -1;
  for (const item of snapshot.items) {
    let count: number = 0;
    for (const boundId of boundIds) {
      if (boundId === item.id) {
        count += 1;
      }
    }
    if (bestCount < 0 || count < bestCount) {
      bestCount = count;
      chosen = item.id;
      if (count === 0) {
        break;
      }
    }
  }
  return chosen;
}

/**
 * 一键添加纪念日卡片：先记下用户想让新卡片绑定的纪念日，
 * 等系统卡片管理确认添加、onAddForm 被回调时再取走；短时间没添加就自动作废。
 */
interface PendingAnniversaryPin {
  itemId: string;
  at: number;
}

export function savePendingAnniversaryPin(context: common.Context, itemId: string): void {
  const id: string = itemId.trim();
  if (id.length === 0 || id.length > 200) {
    clearPendingAnniversaryPin(context);
    return;
  }
  const value: PendingAnniversaryPin = { itemId: id, at: Date.now() };
  writeText(context, PENDING_PIN_FILE, JSON.stringify(value));
}

export function clearPendingAnniversaryPin(context: common.Context): void {
  writeText(context, PENDING_PIN_FILE, '');
}

export function takePendingAnniversaryPin(
  context: common.Context,
  snapshot: AnniversaryWidgetSnapshot | null
): string {
  const raw: string = readText(context, PENDING_PIN_FILE).trim();
  if (raw.length === 0) {
    return '';
  }
  clearPendingAnniversaryPin(context);
  try {
    const value = JSON.parse(raw) as PendingAnniversaryPin;
    if (typeof value.itemId !== 'string' || value.itemId.length === 0) {
      return '';
    }
    if (typeof value.at !== 'number' || value.at <= 0) {
      return '';
    }
    if (Date.now() - value.at > PENDING_PIN_TTL_MS) {
      return '';
    }
    if (snapshot === null) {
      return '';
    }
    for (const item of snapshot.items) {
      if (item.id === value.itemId) {
        return item.id;
      }
    }
  } catch (error) {
    return '';
  }
  return '';
}

function validCoverId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function coverFilePath(context: common.Context, itemId: string): string {
  return `${context.filesDir}/${ANNIVERSARY_COVER_PREFIX}${itemId}.jpg`;
}

/** 把网页传来的照片封面（id -> dataURL）落盘，卡片侧再按需打开 fd 交给 formImages */
export function writeAnniversaryCovers(context: common.Context, coversJson: string): void {
  if (coversJson.length === 0 || coversJson.length > 8 * 1024 * 1024) {
    return;
  }
  let parsed: Record<string, string>;
  try {
    parsed = JSON.parse(coversJson) as Record<string, string>;
  } catch (error) {
    return;
  }
  if (parsed === null || parsed === undefined) {
    return;
  }
  const helper: util.Base64Helper = new util.Base64Helper();
  const ids: string[] = Object.keys(parsed);
  for (const id of ids) {
    if (!validCoverId(id)) {
      continue;
    }
    const dataUrl: string = parsed[id];
    if (typeof dataUrl !== 'string') {
      continue;
    }
    const comma: number = dataUrl.indexOf(',');
    if (dataUrl.indexOf('data:image/') !== 0 || comma <= 0) {
      continue;
    }
    try {
      const bytes: Uint8Array = helper.decodeSync(dataUrl.substring(comma + 1));
      const file = fs.openSync(
        coverFilePath(context, id),
        fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC
      );
      try {
        fs.writeSync(file.fd, bytes.buffer as ArrayBuffer);
      } finally {
        fs.closeSync(file);
      }
    } catch (error) {
      // 单张封面写失败不影响其他记录
    }
  }
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

function parseISODate(iso: string): number[] {
  const parts: string[] = iso.split('-');
  if (parts.length !== 3) {
    return [1970, 1, 1];
  }
  const year: number = parseInt(parts[0], 10);
  const month: number = parseInt(parts[1], 10);
  const day: number = parseInt(parts[2], 10);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    return [1970, 1, 1];
  }
  return [year, month, day];
}

/** 2 月 29 日在平年落到 2 月 28 日 */
function occurrenceInYear(date: string, year: number): string {
  const parts: number[] = parseISODate(date);
  const month: number = parts[1];
  const day: number = parts[2];
  const lastDay: number = new Date(year, month, 0).getDate();
  const useDay: number = Math.min(day, lastDay);
  return `${year}-${pad2(month)}-${pad2(useDay)}`;
}

function nextOccurrence(date: string, today: string): string {
  const year: number = parseISODate(today)[0];
  const thisYear: string = occurrenceInYear(date, year);
  return thisYear >= today ? thisYear : occurrenceInYear(date, year + 1);
}

function diffDays(a: string, b: string): number {
  const pa: number[] = parseISODate(a);
  const pb: number[] = parseISODate(b);
  const ta: number = new Date(pa[0], pa[1] - 1, pa[2]).getTime();
  const tb: number = new Date(pb[0], pb[1] - 1, pb[2]).getTime();
  return Math.round((tb - ta) / 86400000);
}

function formatYMD(iso: string): string {
  const parts: number[] = parseISODate(iso);
  return `${parts[0]} 年 ${parts[1]} 月 ${parts[2]} 日`;
}

/** 和网页端 anniversary.ts 同一套文案规则；卡片每天 00:05 由原生重算，不依赖打开应用 */
export function anniversaryStatusOf(item: AnniversaryWidgetItem, today: string): AnniversaryStatusText {
  if (item.mode === 'since') {
    const elapsed: number = diffDays(item.date, today);
    const days: number = Math.abs(elapsed);
    let status: string = `还有 ${days} 天开始`;
    if (elapsed > 0) {
      status = `已经 ${elapsed} 天`;
    } else if (elapsed === 0) {
      status = '从今天开始';
    }
    return {
      daysText: elapsed === 0 ? '' : `${days}`,
      unitText: elapsed === 0 ? '今天' : '天',
      statusText: status,
      dateText: formatYMD(item.date)
    };
  }
  const target: string = item.yearly ? nextOccurrence(item.date, today) : item.date;
  const left: number = diffDays(today, target);
  let status: string = `已过 ${-left} 天`;
  let unit: string = '天前';
  if (left > 0) {
    status = `还有 ${left} 天`;
    unit = '天后';
  } else if (left === 0) {
    status = '就是今天';
    unit = '今天';
  }
  const dateText: string = formatYMD(target) + (item.yearly ? ' · 每年' : '');
  return {
    daysText: left === 0 ? '' : `${Math.abs(left)}`,
    unitText: unit,
    statusText: status,
    dateText: dateText
  };
}

function emptyAnniversaryCardData(): AnniversaryCardData {
  return {
    title: '纪念日',
    daysText: '',
    unitText: '',
    statusText: '',
    dateText: '',
    hasItem: '0',
    coverKind: 'preset',
    coverId: 'cover-01',
    imgSrc: '',
    itemId: '',
    footer: '打开记念同步纪念日'
  };
}

export function anniversaryCardData(
  context: common.Context,
  snapshot: AnniversaryWidgetSnapshot | null,
  form: WidgetFormRecord,
  today: string
): AnniversaryCardData {
  const data: AnniversaryCardData = emptyAnniversaryCardData();
  if (snapshot === null) {
    return data;
  }
  if (snapshot.items.length === 0) {
    data.footer = '打开记念添加纪念日';
    return data;
  }
  // 绑定的那条优先；未绑定（新加的卡片）默认显示排在最前的那条（置顶优先）
  const wanted: string = form.itemId.length > 0 ? form.itemId : snapshot.items[0].id;
  let item: AnniversaryWidgetItem | null = null;
  for (const row of snapshot.items) {
    if (row.id === wanted) {
      item = row;
      break;
    }
  }
  if (item === null) {
    data.footer = '打开记念选择纪念日';
    return data;
  }
  const status: AnniversaryStatusText = anniversaryStatusOf(item, today);
  data.hasItem = '1';
  data.itemId = item.id;
  data.title = item.title.length > 0 ? item.title : '未命名纪念日';
  data.daysText = status.daysText;
  data.unitText = status.unitText;
  data.statusText = status.statusText;
  data.dateText = status.dateText;
  data.coverId = item.coverId.length > 0 ? item.coverId : 'cover-01';
  let photoOk: boolean = false;
  if (item.coverKind === 'photo' && validCoverId(item.id)) {
    try {
      photoOk = fs.accessSync(coverFilePath(context, item.id));
    } catch (error) {
      photoOk = false;
    }
  }
  data.coverKind = photoOk ? 'photo' : 'preset';
  // 图片地址带上「纪念日 + 封面指纹」：换绑或换封面后地址变了，卡片才会重新加载新图
  const safeId: string = item.id.replace(/[^A-Za-z0-9]/g, '');
  const version: string = item.coverVersion.replace(/[^A-Za-z0-9]/g, '');
  data.imgSrc =
    photoOk && safeId.length > 0 && version.length > 0
      ? `memory://${ANNIVERSARY_COVER_KEY}_${safeId}_${version}`
      : '';
  if (photoOk && data.imgSrc.length === 0) {
    data.coverKind = 'preset';
  }
  data.footer = '';
  return data;
}

/** 打开照片封面 fd 并写进 formImages；key 必须和 imgSrc 里 memory:// 后面的名字一致 */
function attachCoverImage(context: common.Context, data: AnniversaryCardData): number {
  const prefix: string = 'memory://';
  if (
    data.coverKind !== 'photo' ||
    !validCoverId(data.itemId) ||
    data.imgSrc.indexOf(prefix) !== 0 ||
    data.imgSrc.length <= prefix.length
  ) {
    return -1;
  }
  try {
    const path: string = coverFilePath(context, data.itemId);
    if (!fs.accessSync(path)) {
      return -1;
    }
    const file = fs.openSync(path, fs.OpenMode.READ_ONLY);
    const images: Record<string, number> = {};
    images[data.imgSrc.substring(prefix.length)] = file.fd;
    data.formImages = images;
    return file.fd;
  } catch (error) {
    return -1;
  }
}

/** 卡片进程读取图片是异步的，fd 稍微晚一点再关，避免图片还没读就失效 */
function closeFdSoon(fd: number): void {
  if (fd < 0) {
    return;
  }
  setTimeout(() => {
    try {
      fs.closeSync(fd);
    } catch (error) {
      // 已经关掉就算了
    }
  }, 3000);
}

/** onAddForm / onUpdateForm 同步取一份卡片绑定数据（照片封面会保持 fd 打开到系统读取） */
export function anniversaryFormBinding(
  context: common.Context,
  form: WidgetFormRecord
): formBindingData.FormBindingData {
  const snapshot: AnniversaryWidgetSnapshot | null = loadAnniversarySnapshot(context);
  const data: AnniversaryCardData = anniversaryCardData(context, snapshot, form, todayISO());
  attachCoverImage(context, data);
  return formBindingData.createFormBindingData(data);
}

/** 定时刷新 / 改绑定后更新一张纪念日卡片：更新完成后关闭本次打开的封面 fd */
export async function updateAnniversaryForm(context: common.Context, formId: string): Promise<void> {
  const form: WidgetFormRecord | null = findWidgetForm(context, formId);
  if (form === null || form.kind !== 'anniversary') {
    return;
  }
  const snapshot: AnniversaryWidgetSnapshot | null = loadAnniversarySnapshot(context);
  const data: AnniversaryCardData = anniversaryCardData(context, snapshot, form, todayISO());
  const signature: string = JSON.stringify(data);
  if (lastAnniversarySignatures.get(formId) === signature) {
    return;
  }
  const fd: number = attachCoverImage(context, data);
  try {
    await formProvider.updateForm(formId, formBindingData.createFormBindingData(data));
    lastAnniversarySignatures.set(formId, signature);
  } catch (error) {
    // 失败时清掉签名，下次重试
    if (lastAnniversarySignatures.get(formId) === signature) {
      lastAnniversarySignatures.delete(formId);
    }
  } finally {
    closeFdSoon(fd);
  }
}

/** App 推送纪念日快照后刷新所有纪念日卡片，数据未变的卡片跳过 */
export async function refreshAnniversaryForms(
  context: common.Context,
  snapshot: AnniversaryWidgetSnapshot
): Promise<WidgetRefreshStats> {
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.kind === 'anniversary'
  );
  if (forms.length === 0) {
    return { updated: 0, skipped: 0 };
  }
  const today: string = todayISO();
  const pending: Array<Promise<void>> = [];
  let updated: number = 0;
  let skipped: number = 0;
  for (const form of forms) {
    const data: AnniversaryCardData = anniversaryCardData(context, snapshot, form, today);
    const signature: string = JSON.stringify(data);
    if (lastAnniversarySignatures.get(form.formId) === signature) {
      skipped += 1;
      continue;
    }
    lastAnniversarySignatures.set(form.formId, signature);
    updated += 1;
    const formId: string = form.formId;
    const fd: number = attachCoverImage(context, data);
    const task: Promise<void> = formProvider
      .updateForm(formId, formBindingData.createFormBindingData(data))
      .then(() => {})
      .catch(() => {
        if (lastAnniversarySignatures.get(formId) === signature) {
          lastAnniversarySignatures.delete(formId);
        }
      })
      .finally(() => {
        closeFdSoon(fd);
      });
    pending.push(task);
  }
  if (pending.length > 0) {
    await Promise.all(pending);
  }
  return { updated: updated, skipped: skipped };
}
