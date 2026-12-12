import type { Priority } from './lib/priority.ts';

export type { Priority };

/** same-day：日程当天提醒；prev-day：提前一天提醒。旧数据的 start-day-9 / day-before-9 在 normalize 里迁移过来 */
export type ReminderTiming = 'same-day' | 'prev-day';

/** once：勾一次整条完成；daily：每天出现，只勾当天 */
export type CompletionMode = 'once' | 'daily';

export interface ReminderConfig {
  /** 用户主动开启才为 true，默认关闭 */
  enabled: boolean;
  /** 当天 / 提前一天 */
  timing: ReminderTiming;
  /** 本地时间 HH:MM，默认 09:00 */
  time: string;
  /** 最近一次同步到系统的状态：关闭 / 待同步 / 已排程 / 当前环境不支持 */
  status: 'off' | 'pending' | 'scheduled' | 'unsupported';
}

/** 三条数据共用的同步 / 回收站字段 */
export interface Tracked {
  /** 软删除时间；null 表示还在使用。回收站与多端合并都靠它 */
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface Schedule extends Tracked {
  id: string;
  title: string;
  /** 自然日 YYYY-MM-DD（设备本地日历） */
  startDate: string;
  /** 含开始日在内的正整数 */
  durationDays: number;
  /** 紧急程度 1–10，数值越大越紧急 */
  priority: Priority;
  /** 详细说明（地点、准备事项等），可为空 */
  details: string;
  reminder: ReminderConfig;
  /** 完成方式；旧数据默认整体完成 */
  completionMode: CompletionMode;
  /** 整体完成的时间；未完成、每天打卡或旧数据为 null */
  completedAt: number | null;
  /** 每天打卡模式：已打卡的自然日 YYYY-MM-DD */
  completedDays: string[];
}

export interface Moment extends Tracked {
  id: string;
  /** 第一篇照片的压缩 JPEG data URL。兼容旧数据与旧版本备份；新数据与 photos[0] 相同 */
  photo: string;
  /** 全部照片（1–9 张）。V1.3 及更早的数据没有这个字段，读取时回落到 photo */
  photos?: string[];
  /** 当时的感受，可为空 */
  note: string;
}

export interface Memo extends Tracked {
  id: string;
  /** 选填，留空时列表用正文首个非空行 */
  title: string;
  body: string;
  /** 手动勾选完成的时间；未完成或旧数据为 null */
  completedAt: number | null;
}

/** 记录分区：头发长度、健身成果这类长期跟踪的主题 */
export interface RecordSection extends Tracked {
  id: string;
  title: string;
  /** 数值单位（cm / kg…），留空表示只看文字和照片 */
  unit: string;
}

/** 一条记录：某一天的变化，可带数值、文字和多张照片 */
export interface RecordEntry extends Tracked {
  id: string;
  sectionId: string;
  /** 记录所属自然日 YYYY-MM-DD */
  date: string;
  /** 数值（选填，配合分区的单位） */
  value: number | null;
  text: string;
  /** 压缩后的 JPEG data URL，按添加顺序 */
  photos: string[];
}

/** 兜底值：缺字段 / 旧数据不给默认开启提醒 */
export function defaultReminder(): ReminderConfig {
  return { enabled: false, timing: 'same-day', time: '09:00', status: 'off' };
}

/** 新建日程的默认提醒：开关跟随通知总开关，时间取设置里的每日提醒时间 */
export function newScheduleReminder(time: string, enabled: boolean): ReminderConfig {
  return { enabled, timing: 'same-day', time, status: enabled ? 'pending' : 'off' };
}
