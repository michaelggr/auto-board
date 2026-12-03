import type { DB } from '@/lib/db';

/**
 * 运行时设置：存在 kv 表里（前缀 cfg:），优先级高于环境变量。
 * 通过 setConfigStore 注入数据库，避免 config.ts 直接依赖 db.ts 造成循环引用。
 * 读取带 10 秒缓存；保存后立即失效，保证设置页改完马上生效。
 */
type Store = Pick<DB, 'prepare'>;

const g = globalThis as {
  __abCfgStore?: Store;
  __abCfgCache?: { at: number; values: Record<string, string> };
};

const CACHE_TTL = 10_000;

export function setConfigStore(db: DB): void {
  g.__abCfgStore = db;
  g.__abCfgCache = undefined;   // 换库（如测试）时清缓存
}

function readAll(): Record<string, string> {
  const cached = g.__abCfgCache;
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.values;
  const store = g.__abCfgStore;
  if (!store) return {};        // 启动早期/单测未注入：静默回退环境变量
  try {
    const rows = store.prepare(`SELECT k, v FROM kv WHERE k LIKE 'cfg:%'`).all() as { k: string; v: string }[];
    const values: Record<string, string> = {};
    for (const row of rows) values[row.k] = row.v;
    g.__abCfgCache = { at: Date.now(), values };
    return values;
  } catch {
    return {};
  }
}

/** 读单个运行时设置；空字符串按未设置处理 */
export function getSetting(key: string): string | undefined {
  const value = readAll()[`cfg:${key}`];
  return value === undefined || value === '' ? undefined : value;
}

/** 批量写设置：null 或空串表示删除 */
export function saveSettings(db: DB, patch: Record<string, string | null>): void {
  const upsert = db.prepare(`INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
  const remove = db.prepare(`DELETE FROM kv WHERE k = ?`);
  db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') remove.run(`cfg:${key}`);
      else upsert.run(`cfg:${key}`, value);
    }
  })();
  g.__abCfgCache = undefined;   // 立即失效，下一次 getConfig 就能读到新值
}

/** 批量读取（设置页展示用），返回去掉 cfg: 前缀的键值 */
export function getAllSettings(): Record<string, string> {
  const values = readAll();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) out[k.replace(/^cfg:/, '')] = v;
  return out;
}
