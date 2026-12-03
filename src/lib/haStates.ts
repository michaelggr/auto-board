import { getConfig } from '@/lib/config';
import type { HaState } from '@/lib/devices';

/**
 * 读取 HA 全量实体状态。电视 60s 刷新一次，这里做 60s 缓存，
 * 避免同一时刻多个页面/请求把 HA 打爆。
 */
const CACHE_TTL = 60_000;
const g = globalThis as {
  __abHaStatesCache?: { key: string; at: number; states: HaState[] };
};

export async function fetchHaStates(): Promise<{ ok: boolean; states: HaState[]; error?: string }> {
  const { haUrl, haToken } = getConfig();
  if (!haUrl || !haToken) return { ok: false, states: [], error: '未配置 HA_URL / HA_TOKEN' };

  const key = `${haUrl}|${haToken.slice(0, 6)}`;
  const cached = g.__abHaStatesCache;
  if (cached && cached.key === key && Date.now() - cached.at < CACHE_TTL) {
    return { ok: true, states: cached.states };
  }
  try {
    const res = await fetch(`${haUrl}/api/states`, {
      headers: { Authorization: `Bearer ${haToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HA /api/states → ${res.status}`);
    const states = (await res.json()) as HaState[];
    g.__abHaStatesCache = { key, at: Date.now(), states };
    return { ok: true, states };
  } catch (e) {
    // 失败时退回上一次成功缓存：电视上宁可显示旧数据，也不要整块空白
    if (cached?.states?.length) return { ok: false, states: cached.states, error: e instanceof Error ? e.message : 'HA 请求失败' };
    return { ok: false, states: [], error: e instanceof Error ? e.message : 'HA 请求失败' };
  }
}
