/** 库名沿用 quick-do：改了就等同换库，用户已有数据会读不到 */
const DB_NAME = 'quick-do';
export const DB_VERSION = 5;

export const STORE_SCHEDULES = 'schedules';
export const STORE_MEMOS = 'memos';
export const STORE_MOMENTS = 'moments';
export const STORE_RECORD_SECTIONS = 'recordSections';
export const STORE_RECORD_ENTRIES = 'recordEntries';
export const STORE_ANNIVERSARIES = 'anniversaries';
export const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

/** v3：三张表补 updatedAt 索引（导出增量 / 合并用），新增 meta 表存设备信息与设置 */
function ensureIndex(store: IDBObjectStore, name: string, keyPath: string): void {
  if (!store.indexNames.contains(name)) store.createIndex(name, keyPath);
}

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction as IDBTransaction;

      let schedules: IDBObjectStore;
      if (!db.objectStoreNames.contains(STORE_SCHEDULES)) {
        schedules = db.createObjectStore(STORE_SCHEDULES, { keyPath: 'id' });
        schedules.createIndex('startDate', 'startDate');
      } else {
        schedules = tx.objectStore(STORE_SCHEDULES);
      }
      ensureIndex(schedules, 'updatedAt', 'updatedAt');

      let memos: IDBObjectStore;
      if (!db.objectStoreNames.contains(STORE_MEMOS)) {
        memos = db.createObjectStore(STORE_MEMOS, { keyPath: 'id' });
      } else {
        memos = tx.objectStore(STORE_MEMOS);
      }
      ensureIndex(memos, 'updatedAt', 'updatedAt');

      let moments: IDBObjectStore;
      if (!db.objectStoreNames.contains(STORE_MOMENTS)) {
        moments = db.createObjectStore(STORE_MOMENTS, { keyPath: 'id' });
        moments.createIndex('createdAt', 'createdAt');
      } else {
        moments = tx.objectStore(STORE_MOMENTS);
      }
      ensureIndex(moments, 'updatedAt', 'updatedAt');

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }

      // v4：记录分区 + 记录条目。条目按 sectionId / date 建索引，时间线只读自己分区
      if (!db.objectStoreNames.contains(STORE_RECORD_SECTIONS)) {
        db.createObjectStore(STORE_RECORD_SECTIONS, { keyPath: 'id' });
      }
      let entries: IDBObjectStore;
      if (!db.objectStoreNames.contains(STORE_RECORD_ENTRIES)) {
        entries = db.createObjectStore(STORE_RECORD_ENTRIES, { keyPath: 'id' });
        entries.createIndex('sectionId', 'sectionId');
        entries.createIndex('date', 'date');
      } else {
        entries = tx.objectStore(STORE_RECORD_ENTRIES);
      }
      ensureIndex(entries, 'updatedAt', 'updatedAt');

      // v5：纪念日 / 倒计时。只新增表，旧备忘数据原样留着不做迁移
      if (!db.objectStoreNames.contains(STORE_ANNIVERSARIES)) {
        const anniversaries = db.createObjectStore(STORE_ANNIVERSARIES, { keyPath: 'id' });
        anniversaries.createIndex('updatedAt', 'updatedAt');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // 被阻塞的请求可能在重试后才成功，丢弃已经失效的连接。
      if (dbPromise !== opening) {
        db.close();
        return;
      }
      const invalidate = () => {
        if (dbPromise === opening) dbPromise = null;
      };
      db.onclose = invalidate;
      db.onversionchange = () => {
        invalidate();
        db.close();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('数据库被其他窗口占用，请关闭其他 记念页面'));
  });
  dbPromise = opening;
  void opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  return opening;
}

/** 读取全部记录（包含回收站里的） */
export async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

/** 单次只读事务并行读取多张表，消除多表加载时的事务开销 */
export async function getAllBatch<K extends string>(
  storeNames: readonly K[],
): Promise<Record<K, unknown[]>> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...storeNames], 'readonly');
    const out = {} as Record<K, unknown[]>;
    let settled = false;

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error ?? new Error('读取被中止'));

    for (const name of storeNames) {
      out[name] = [];
      const req = tx.objectStore(name).getAll();
      req.onsuccess = () => {
        out[name] = req.result as unknown[];
      };
      req.onerror = () => fail(req.error);
    }

    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(out);
    };
  });
}

/** 单条读取（回收站恢复记录时用来找它的分区） */
export async function getRecord<T>(storeName: string, id: string): Promise<T | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** 单条记录一次事务写入 */
export async function putRecord<T>(storeName: string, value: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('写入被中止'));
  });
}

/** 在已开启的读写事务中批量写入多条记录 */
export function putMany<T>(tx: IDBTransaction, storeName: string, values: readonly T[]): void {
  if (values.length === 0) return;
  const store = tx.objectStore(storeName);
  for (const row of values) {
    store.put(row);
  }
}

/** 物理删除，只给回收站「彻底删除」和自动清理用 */
export async function deleteRecord(storeName: string, id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('删除被中止'));
  });
}

/**
 * 跨表原子事务：导入备份时要么全写进去，要么一条都不写。
 * fn 里只做同步的 put/delete，异步操作请在调用前算好。
 */
export async function runTx(
  storeNames: string[],
  fn: (tx: IDBTransaction) => void,
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('写入被中止'));
    try {
      fn(tx);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* 已经结束 */
      }
      reject(error);
    }
  });
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; value?: T } | undefined;
      resolve(row?.value ?? null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('写入被中止'));
  });
}
