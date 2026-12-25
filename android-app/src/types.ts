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
  /** 自定义封面（裁剪后的方形 JPEG data URL）；未设置时用第一张照片 */
  cover?: string | null;
}

export interface Memo extends Tracked {
  id: string;
  /** 选填，留空时列表用正文首个非空行 */
  title: string;
  body: string;
  /** 手动勾选完成的时间；未完成或旧数据为 null */
  completedAt: number | null;
}

/** until：倒数（距离目标日还有多久）；since：纪念（从起始日已经多久） */
export type AnniversaryMode = 'until' | 'since';

/** 照片封面的裁剪参数：相对预览框宽高的居中偏移（与屏幕尺寸无关）和缩放倍数 */
export interface AnniversaryCoverCrop {
  /** 缩放倍数 1–4 */
  zoom: number;
  /** 相对取景框宽度的居中偏移，向右为正 */
  x: number;
  /** 相对取景框高度的居中偏移，向下为正 */
  y: number;
}

/** 封面：preset 用打包的生成图，photo 用自己的照片；null 表示没指定，按标题自动取一张 */
export interface AnniversaryCover {
  kind: 'preset' | 'photo';
  /** preset 时是封面编号（cover-01…）；photo 时是裁剪压缩后的 800×800 JPEG data URL */
  value: string;
  /**
   * photo 可选：本机压缩后的完整原图 data URL，用于保存后随时重新调整显示区域。
   * 旧版本数据没有该字段；为向后兼容新增的可选存储字段。
   */
  source?: string;
  /** photo 可选：上次裁剪的缩放与归一化偏移，重新打开裁剪时恢复 */
  crop?: AnniversaryCoverCrop;
}

export interface Anniversary extends Tracked {
  id: string;
  title: string;
  /** 自然日 YYYY-MM-DD：倒数模式是目标日，纪念模式是起始日 */
  date: string;
  mode: AnniversaryMode;
  /** 每年重复：生日、周年这类每年都过的日期；只对倒数模式有意义 */
  yearly: boolean;
  /** 一句话备注，可为空 */
  note: string;
  /** 置顶：列表排最前，也是桌面卡片默认绑定的那个 */
  pinned: boolean;
  cover: AnniversaryCover | null;
  /** 到点提醒；默认关闭，只对倒数模式生效 */
  reminder: ReminderConfig;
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

/** 新建日程的默认提醒：开关跟随通知总开关，时间取设置里的默认提醒时间 */
export function newScheduleReminder(time: string, enabled: boolean): ReminderConfig {
  return { enabled, timing: 'same-day', time, status: enabled ? 'pending' : 'off' };
}