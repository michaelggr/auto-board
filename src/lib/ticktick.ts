import { getConfig } from '@/lib/config';

/** 滴答清单开放 API 的任务/清单结构（只声明用得到的字段） */
export interface TickTask {
  id: string;
  projectId: string;
  title: string;
  content?: string;
  /** 0=无 1=低 3=中 5=高 */
  priority: number;
  /** 0=未完成 2=已完成 */
  status: number;
  dueDate?: string;
  startDate?: string;
  tags?: string[];
  items?: { title: string; status: number }[];
}
export interface TickProject { id: string; name: string; color?: string }
export interface TickResult {
  ok: boolean;
  /** 未配置 token / 请求失败时的可读原因，供电视页展示 */
  error?: string;
  tasks: TickTask[];
  projects: TickProject[];
}

// 看板每 60s 刷新一次，缓存与刷新周期对齐：改完任务最多 1 分钟就能看到
const CACHE_TTL = 60_000;
const g = globalThis as { __abTickCache?: { key: string; at: number; value: TickResult } };

async function tickFetch<T>(path: string, token: string): Promise<T> {
  const { ticktickBaseUrl } = getConfig();
  const res = await fetch(`${ticktickBaseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`滴答 API ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

/** 拉取全部清单任务：API 没有“所有任务”端点，只能逐清单取 data 再合并 */
async function loadAll(token: string): Promise<TickResult> {
  const projects = await tickFetch<TickProject[]>('/project', token);
  const failed: string[] = [];   // 单个清单失败时记录下来，避免悄悄少任务
  const datas = await Promise.all(
    projects.map(async (p) => {
      try {
        return await tickFetch<{ tasks?: TickTask[] }>(`/project/${p.id}/data`, token);
      } catch {
        failed.push(p.name);
        return { tasks: [] };
      }
    }),
  );
  // 滴答「收集箱」在部分账号下不在 /project 列表里：单独补拉一次，接口不支持就忽略
  let inboxTasks: TickTask[] = [];
  if (!projects.some((p) => p.id === 'inbox')) {
    try {
      const inbox = await tickFetch<{ tasks?: TickTask[] }>('/project/inbox/data', token);
      inboxTasks = inbox.tasks ?? [];
    } catch { /* 该账号无收集箱或接口不支持 */ }
  }
  return {
    ok: true,
    error: failed.length
      ? `部分清单拉取失败：${failed.slice(0, 3).join('、')}${failed.length > 3 ? ` 等 ${failed.length} 个` : ''}`
      : undefined,
    projects,
    tasks: [...datas.flatMap((d) => d.tasks ?? []), ...inboxTasks],
  };
}

/** 带缓存的取数入口；永不抛错，失败时返回 ok=false + error */
export async function fetchTickTick(): Promise<TickResult> {
  const { ticktickToken } = getConfig();
  if (!ticktickToken) {
    return { ok: false, error: '未配置 TICKTICK_TOKEN', tasks: [], projects: [] };
  }
  const cached = g.__abTickCache;
  if (cached && cached.key === ticktickToken && Date.now() - cached.at < CACHE_TTL) {
    return cached.value;
  }
  try {
    const value = await loadAll(ticktickToken);
    g.__abTickCache = { key: ticktickToken, at: Date.now(), value };
    return value;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '滴答清单请求失败', tasks: [], projects: [] };
  }
}

/**
 * 解析滴答时间字符串：
 * - "2026-12-03T09:00:00.000+0800"：补上时区冒号再交给 Date.parse
 * - "2026-12-03"：按本地 0 点（Date.parse 会当 UTC，导致日期偏 8 小时）
 */
export function parseTickDate(text?: string): number | null {
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return new Date(`${text}T00:00:00`).getTime();
  const ms = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(ms) ? null : ms;
}
