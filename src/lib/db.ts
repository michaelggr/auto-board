import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { getConfig } from '@/lib/config';
import { setConfigStore } from '@/lib/runtimeSettings';

export type DB = Database.Database;

/**
 * 顺序执行 migrations/NNN_*.sql：
 * - 文件名序号 <= user_version 的跳过（幂等，线上库只增量不重建）
 * - 每个迁移单事务（含 user_version 推进），失败整体回滚
 */
export function applyMigrations(db: DB, dir: string): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  for (const file of files) {
    const version = parseInt(file.split('_')[0], 10);
    if (version <= current) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version}`);
    })();
  }
}

// globalThis 缓存：防 dev 热重载反复建连/重跑迁移
const g = globalThis as { __autoBoardDb?: DB };

export function getDb(): DB {
  if (!g.__autoBoardDb) {
    const { dbPath } = getConfig();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');     // 读写并发
    db.pragma('busy_timeout = 5000');    // 写锁等待上限 5s
    // checkpoint 后把 WAL 文件裁到 32MB 以内：防止突发写入把 WAL 文件永久撑大（曾涨到 25GB）
    db.pragma('journal_size_limit = 33554432');
    applyMigrations(db, path.join(process.cwd(), 'migrations'));
    setConfigStore(db);                 // 注入运行时配置读取器（kv 表已就绪）
    g.__autoBoardDb = db;
  }
  return g.__autoBoardDb;
}

/** 测试专用：内存库 + 指定迁移目录 */
export function testDb(): DB {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  applyMigrations(db, path.join(process.cwd(), 'migrations'));
  return db;
}
