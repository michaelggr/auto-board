import type { DeviceAlert, HaState } from '@/lib/devices';
import { getConfig } from '@/lib/config';
import { localDayStart } from '@/lib/time';

/** 一路功率/电量读数（已换算到基准单位：W / kWh） */
export interface EnergyReading {
  entityId: string;
  name: string;
  value: number;
  unit: string;
  /** 原始单位 → 基准单位的换算系数（HA 统计值也要用它换算） */
  scale: number;
}

/** HA 长期统计（查不到时为 null，页面只显示瞬时值） */
export interface EnergyStats {
  /** 每路功率近 7 天小时峰值的 P95（W） */
  powerP95: Record<string, number>;
  /** 每个电量表最近若干个完整自然日的用电量（kWh，按日期升序） */
  dailyKwh: Record<string, number[]>;
  /** 今日已用电量（kWh，当天未结束则是部分值） */
  todayKwh: Record<string, number>;
}

export interface EnergySnapshot {
  power: EnergyReading[];
  energy: EnergyReading[];
  totalPowerW: number | null;
  totalPowerName: string | null;
  todayKwh: number | null;
  avg7dKwh: number | null;
  energyName: string | null;
  alerts: DeviceAlert[];
  updatedAt: number;
}

const POWER_UNITS: Record<string, number> = { w: 1, kw: 1000 };
// 注意：'kw·h' 是米家的写法，'kwh' 是标准写法
const ENERGY_UNITS: Record<string, number> = { wh: 0.001, kwh: 1, 'kw·h': 1, 'kw h': 1 };
// 全屋总表识别：有总表就用总表，没有则退回最大负载（由 UI 下方小字标注名字）
const WHOLE_HOUSE = /总功率|全屋|总用电|家庭总|total/i;

function unitScale(table: Record<string, number>, unit: string): number | null {
  return table[unit.trim().toLowerCase()] ?? null;
}

/** 从 HA 全量 states 里挑出功率表与电量表；单位统一换算成 W / kWh */
export function extractEnergySensors(states: HaState[]): { power: EnergyReading[]; energy: EnergyReading[] } {
  const power: EnergyReading[] = [];
  const energy: EnergyReading[] = [];

  for (const s of states) {
    if (!s.state || s.state === 'unavailable' || s.state === 'unknown') continue;
    const v = Number.parseFloat(s.state);
    if (!Number.isFinite(v)) continue;

    const unit = String(s.attributes?.unit_of_measurement ?? '');
    const dc = String(s.attributes?.device_class ?? '');
    const name = String(s.attributes?.friendly_name ?? s.entity_id.split('.')[1]);

    // 单位换算优先；没有单位时才按 device_class 视为基准单位
    const pScale = unitScale(POWER_UNITS, unit) ?? (dc === 'power' ? 1 : null);
    if (pScale !== null) {
      power.push({ entityId: s.entity_id, name, value: v * pScale, unit: 'W', scale: pScale });
      continue;
    }
    const eScale = unitScale(ENERGY_UNITS, unit) ?? (dc === 'energy' ? 1 : null);
    if (eScale !== null) {
      energy.push({ entityId: s.entity_id, name, value: v * eScale, unit: 'kWh', scale: eScale });
    }
  }

  power.sort((a, b) => b.value - a.value);
  energy.sort((a, b) => b.value - a.value);
  // 单户家庭功率/电量表一般不超过十几路，截断防止异常实体刷屏
  return { power: power.slice(0, 12), energy: energy.slice(0, 12) };
}

/** 有统计数据的电量表优先；同类里优先名字像总表的 */
function pickEnergySensor(energy: EnergyReading[], stats: EnergyStats | null): EnergyReading | null {
  const withStats = energy.filter(
    (e) => stats && (stats.todayKwh[e.entityId] !== undefined || (stats.dailyKwh[e.entityId]?.length ?? 0) > 0),
  );
  const pool = withStats.length > 0 ? withStats : energy;
  return pool.find((e) => WHOLE_HOUSE.test(e.name)) ?? pool[0] ?? null;
}

/** P95：少于 24 个采样点视为基线不可信，返回 0（调用方退回绝对阈值） */
function p95(values: number[]): number {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length < 24) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

/**
 * 用电分析：功率异常（与自身历史峰值比）+ 能耗突增（今日 vs 近 7 天日均）。
 * 纯函数，方便单测；stats 为 null 时只做绝对阈值判断。
 */
export function analyzeEnergy(
  sensors: { power: EnergyReading[]; energy: EnergyReading[] },
  stats: EnergyStats | null,
  now = Date.now(),
): EnergySnapshot {
  const alerts: DeviceAlert[] = [];
  const top = sensors.power.find((p) => WHOLE_HOUSE.test(p.name)) ?? sensors.power[0] ?? null;

  for (const p of sensors.power) {
    if (p.value < 800) continue;                       // 待机功耗不告警
    const base = stats?.powerP95[p.entityId] ?? 0;
    const threshold = base > 0 ? Math.max(base * 1.6, base + 500) : 3000;
    if (p.value < threshold) continue;
    const ratio = base > 0 ? p.value / base : 0;
    alerts.push({
      severity: p.value >= 4500 || ratio >= 2 ? 'high' : 'mid',
      title: `${p.name} 功率 ${Math.round(p.value)} W`,
      detail: base > 0
        ? `约为近期峰值的 ${ratio.toFixed(1)} 倍，可能存在异常负载`
        : '超过 3 kW，已超出常见插座的安全功率',
      entityId: p.entityId,
      fix: '检查该回路是否有大功率电器长时间运行，必要时断电',
      auto: '单路功率超过阈值持续 10 分钟 → 自动断电并推送提醒',
    });
  }

  const primary = pickEnergySensor(sensors.energy, stats);
  let todayKwh: number | null = null;
  let avg7dKwh: number | null = null;

  if (primary && stats) {
    const today = stats.todayKwh[primary.entityId];
    todayKwh = today !== undefined && Number.isFinite(today) ? Math.max(0, today) : null;
    const days = (stats.dailyKwh[primary.entityId] ?? []).slice(-7);
    if (days.length >= 3) {
      avg7dKwh = days.reduce((sum, v) => sum + v, 0) / days.length;
    }
    if (todayKwh !== null && avg7dKwh !== null && avg7dKwh >= 0.3) {
      const ratio = todayKwh / avg7dKwh;
      // 今日已超过近 7 天“全天”均值的 1.25 倍，说明用电节奏明显异常
      if (ratio >= 1.25) {
        alerts.push({
          severity: ratio >= 1.6 ? 'high' : 'mid',
          title: `今日用电 ${todayKwh.toFixed(1)} kWh，明显偏高`,
          detail: `近 ${days.length} 天日均 ${avg7dKwh.toFixed(1)} kWh，已达 ${Math.round(ratio * 100)}%`,
          fix: '检查空调、热水器、取暖器等大功率设备是否长时间运行',
          auto: '今日用电超过近 7 日均值 1.5 倍 → 推送用电提醒',
        });
      }
    }
  }

  alerts.sort((a, b) => levelRank(b.severity) - levelRank(a.severity));

  return {
    power: sensors.power,
    energy: sensors.energy,
    totalPowerW: top ? Math.round(top.value) : null,
    totalPowerName: top?.name ?? null,
    todayKwh,
    avg7dKwh,
    energyName: primary?.name ?? null,
    alerts: alerts.slice(0, 3),
    updatedAt: now,
  };
}

function levelRank(level: DeviceAlert['severity']): number {
  return ({ high: 2, mid: 1, low: 0 } as Record<string, number>)[level] ?? 0;
}

// ===== HA 长期统计（WebSocket 短连接，30 分钟缓存）=====

interface StatsRow { start: number; end: number; max?: number; sum?: number }

const STATS_TTL = 30 * 60_000;
const g = globalThis as {
  __abEnergyStats?: { key: string; at: number; data: EnergyStats };
};

/** 用 HA recorder 统计取近 7 天基线；失败返回旧缓存或 null，绝不让电视页报错 */
export async function fetchEnergyStats(
  sensors: { power: EnergyReading[]; energy: EnergyReading[] },
  now = Date.now(),
): Promise<EnergyStats | null> {
  const ids = [...sensors.power, ...sensors.energy].map((s) => s.entityId);
  if (ids.length === 0) return null;

  const { haUrl, haToken } = getConfig();
  if (!haUrl || !haToken) return null;

  const key = `${haUrl}|${haToken.slice(0, 6)}|${[...ids].sort().join(',')}`;
  const cached = g.__abEnergyStats;
  if (cached && cached.key === key && now - cached.at < STATS_TTL) return cached.data;

  try {
    const data = await withHaWs((call) => collectStats(call, sensors, now), 6000, haUrl, haToken);
    g.__abEnergyStats = { key, at: now, data };
    return data;
  } catch {
    return cached?.data ?? null;   // 失败退回旧数据（哪怕过期也比没有强）
  }
}

async function collectStats(
  call: <T>(type: string, extra?: object) => Promise<T>,
  sensors: { power: EnergyReading[]; energy: EnergyReading[] },
  now: number,
): Promise<EnergyStats> {
  const stats: EnergyStats = { powerP95: {}, dailyKwh: {}, todayKwh: {} };

  if (sensors.power.length > 0) {
    const raw = await call<Record<string, StatsRow[]>>('recorder/statistics_during_period', {
      start_time: new Date(now - 7 * 86_400_000).toISOString(),
      end_time: new Date(now).toISOString(),
      statistic_ids: sensors.power.map((p) => p.entityId),
      period: 'hour',
      types: ['max'],
    });
    for (const p of sensors.power) {
      const peaks = (raw[p.entityId] ?? []).map((r) => r.max).filter((v): v is number => typeof v === 'number');
      const base = p95(peaks);
      if (base > 0) stats.powerP95[p.entityId] = base;
    }
  }

  if (sensors.energy.length > 0) {
    // 从 8 天前的本地 0 点开始取“天”粒度：首桶对齐自然日，日增量可直接相减
    const start = localDayStart(now - 7 * 86_400_000);
    const raw = await call<Record<string, StatsRow[]>>('recorder/statistics_during_period', {
      start_time: new Date(start).toISOString(),
      end_time: new Date(now).toISOString(),
      statistic_ids: sensors.energy.map((e) => e.entityId),
      period: 'day',
      types: ['sum'],
    });
    for (const e of sensors.energy) {
      const rows = (raw[e.entityId] ?? [])
        .filter((r) => typeof r.sum === 'number' && Number.isFinite(r.start) && Number.isFinite(r.end))
        .sort((a, b) => a.start - b.start);
      const days: number[] = [];
      for (let i = 1; i < rows.length; i++) {
        const delta = (rows[i].sum! - rows[i - 1].sum!) * e.scale;
        // 换表/清零会产生负增量，单日超出 200 kWh 视为脏数据
        if (!Number.isFinite(delta) || delta < 0 || delta > 200) continue;
        if (rows[i].end > now) stats.todayKwh[e.entityId] = delta;   // 最后一桶 = 今天（部分）
        else days.push(delta);
      }
      stats.dailyKwh[e.entityId] = days.slice(-7);
    }
  }

  return stats;
}

/** HA WS 短连接：auth → 顺序调用 → 关闭；超时/报错统一 reject */
async function withHaWs<T>(
  fn: (call: <R>(type: string, extra?: object) => Promise<R>) => Promise<T>,
  timeoutMs: number,
  haUrl: string,
  haToken: string,
): Promise<T> {
  const WebSocket = (await import('ws')).default;
  return new Promise<T>((resolve, reject) => {
    const ws = new WebSocket(`${haUrl.replace(/^http/, 'ws')}/api/websocket`);
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    // 统一收口：只允许成功/失败回调触发一次，顺手关连接
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      cb();
    };
    timer = setTimeout(() => finish(() => reject(new Error('HA 统计查询超时'))), timeoutMs);

    const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
    let id = 0;
    const call = <R,>(type: string, extra?: object): Promise<R> =>
      new Promise<R>((res, rej) => {
        const n = ++id;
        pending.set(n, { res, rej });
        ws.send(JSON.stringify({ id: n, type, ...extra }));
      });

    ws.on('message', async (data) => {
      const m = JSON.parse(data.toString());
      if (m.type === 'auth_required') {
        ws.send(JSON.stringify({ type: 'auth', access_token: haToken }));
        return;
      }
      if (m.type === 'auth_ok') {
        try {
          const result = await fn(call);
          finish(() => resolve(result));
        } catch (e) {
          finish(() => reject(e instanceof Error ? e : new Error(String(e))));
        }
        return;
      }
      if (m.type === 'result' && pending.has(m.id)) {
        const p = pending.get(m.id)!;
        pending.delete(m.id);
        if (m.success === false) p.rej(new Error(m.error?.message ?? 'HA 调用失败'));
        else p.res(m.result);
      }
    });
    ws.on('error', (e) => finish(() => reject(e instanceof Error ? e : new Error(String(e)))));
  });
}
