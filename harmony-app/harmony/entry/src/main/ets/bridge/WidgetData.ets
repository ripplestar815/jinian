import { common } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { formBindingData, formProvider } from '@kit.FormKit';

const SNAPSHOT_FILE: string = 'widget-snapshot.json';
const FORMS_FILE: string = 'widget-forms.json';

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
  hidden: boolean;
  pendingCount: number;
  completedToday: number;
  items: WidgetItem[];
  generatedAt: number;
}

export interface WidgetFormRecord {
  formId: string;
  dimension: string;
}

export interface WidgetRefreshStats {
  updated: number;
  skipped: number;
}

/** 每个卡片最近一次成功下发的数据签名，内容没变就不再调用 updateForm */
const lastCardSignatures: Map<string, string> = new Map<string, string>();

/** 传给卡片页的数据；全部用字符串，避免绑定数据序列化后类型不一致 */
export interface WidgetCardData {
  dateLabel: string;
  dateShort: string;
  weekday: string;
  theme: string;
  pendingCount: string;
  completedToday: string;
  hidden: string;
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
      typeof value.hidden !== 'boolean' ||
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
    return {
      version: 1,
      date: value.date,
      dateLabel: value.dateLabel,
      weekday: value.weekday,
      theme: theme,
      hidden: value.hidden,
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
          dimension: typeof row.dimension === 'string' ? row.dimension : ''
        });
      }
    }
    return out;
  } catch (error) {
    return [];
  }
}

export function addWidgetForm(context: common.Context, formId: string, dimension: string): void {
  if (formId.length === 0) {
    return;
  }
  lastCardSignatures.delete(formId);
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.formId !== formId
  );
  forms.push({ formId: formId, dimension: dimension });
  writeText(context, FORMS_FILE, JSON.stringify(forms));
}

export function removeWidgetForm(context: common.Context, formId: string): void {
  lastCardSignatures.delete(formId);
  const forms: WidgetFormRecord[] = listWidgetForms(context).filter(
    (row: WidgetFormRecord) => row.formId !== formId
  );
  writeText(context, FORMS_FILE, JSON.stringify(forms));
}

export function dimensionOfForm(context: common.Context, formId: string): string {
  const found: WidgetFormRecord | undefined = listWidgetForms(context).find(
    (row: WidgetFormRecord) => row.formId === formId
  );
  return found === undefined ? '' : found.dimension;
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
    pendingCount: '',
    completedToday: '',
    hidden: '0',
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
      pendingCount: '',
      completedToday: '',
      hidden: snapshot.hidden ? '1' : '0',
      stale: '1',
      hasSnapshot: '1',
      itemsJson: '[]',
      footer: '打开记念更新今日待办',
      dimension: dimension
    };
    return stale;
  }

  const items: WidgetItem[] = snapshot.hidden ? [] : snapshot.items;
  let footer: string = '';
  if (snapshot.hidden) {
    footer = '内容已隐藏';
  } else if (snapshot.pendingCount === 0) {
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
    pendingCount: `${snapshot.pendingCount}`,
    completedToday: `${snapshot.completedToday}`,
    hidden: snapshot.hidden ? '1' : '0',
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
  const forms: WidgetFormRecord[] = listWidgetForms(context);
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
