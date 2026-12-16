import type { WidgetSnapshot } from './widget-snapshot.ts';

/** 快照内容签名：故意忽略 generatedAt，内容没变就不重复推给原生 */
export function widgetSnapshotSignature(snapshot: WidgetSnapshot): string {
  return JSON.stringify({
    version: snapshot.version,
    date: snapshot.date,
    dateLabel: snapshot.dateLabel,
    weekday: snapshot.weekday,
    theme: snapshot.theme,
    themePreference: snapshot.themePreference,
    hidden: snapshot.hidden,
    pendingCount: snapshot.pendingCount,
    completedToday: snapshot.completedToday,
    items: snapshot.items,
  });
}

export type WidgetSnapshotSender = (snapshot: WidgetSnapshot) => Promise<unknown>;

export interface WidgetSnapshotSync {
  /** 数据变化时调用：立即下发；发送中收到的新快照只保留最新一份，结束后补发 */
  push(snapshot: WidgetSnapshot): void;
  /** 切后台 / 隐藏前调用：即使上一份还在发送，也立刻把最新快照交给原生 */
  flush(): void;
  /** 回到前台时调用：补发上次失败或未确认的快照 */
  retry(): void;
}

export function createWidgetSnapshotSync(send: WidgetSnapshotSender): WidgetSnapshotSync {
  let latest: WidgetSnapshot | null = null;
  let latestSig = '';
  let dispatchedSig = '';
  let failedSig = '';
  let inFlight = 0;

  function dispatch(force: boolean): void {
    if (!latest) return;
    if (latestSig === dispatchedSig) return;
    if (!force && latestSig === failedSig) return;
    const snapshot = latest;
    const sig = latestSig;
    dispatchedSig = sig;
    failedSig = '';
    inFlight += 1;

    let request: Promise<unknown>;
    try {
      request = Promise.resolve(send(snapshot));
    } catch (error) {
      request = Promise.reject(error);
    }
    request
      .catch(() => {
        failedSig = sig;
        if (dispatchedSig === sig) dispatchedSig = '';
      })
      .finally(() => {
        inFlight -= 1;
        if (latest && latestSig !== dispatchedSig && latestSig !== failedSig) {
          dispatch(false);
        }
      });
  }

  return {
    push(snapshot) {
      const sig = widgetSnapshotSignature(snapshot);
      if (sig === latestSig) return;
      latest = snapshot;
      latestSig = sig;
      if (inFlight === 0) dispatch(false);
    },
    flush() {
      if (!latest) return;
      if (latestSig === dispatchedSig && failedSig !== latestSig) return;
      dispatch(true);
    },
    retry() {
      if (!latest) return;
      if (latestSig === dispatchedSig) return;
      dispatch(true);
    },
  };
}
