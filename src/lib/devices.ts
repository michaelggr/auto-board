/** Home Assistant 实体状态（只声明用到的字段） */
export interface HaState {
  entity_id: string;
  state: string;
  attributes?: Record<string, any>;
  last_updated?: string;
}

export interface EnvReading {
  entityId: string;
  name: string;
  kind: string;
  value: string;
  unit: string;
  level: 'ok' | 'warn' | 'bad';
}
export interface ApplianceState {
  entityId: string;
  name: string;
  domain: string;
  label: string;
  on: boolean;
  detail?: string;
}
export interface SecurityItem {
  entityId: string;
  name: string;
  kind: string;
  open: boolean;
  label: string;
}
export interface DeviceAlert {
  severity: 'high' | 'mid' | 'low';
  title: string;
  detail?: string;
  entityId?: string;
  /** 立即处理建议（大屏上直接给用户看的一句话） */
  fix?: string;
  /** 建议固化成自动化的一句话描述 */
  auto?: string;
}
export interface OfflineDevice {
  entityId: string;
  name: string;
  domain: string;
}
export interface DeviceSnapshot {
  environment: EnvReading[];
  appliances: ApplianceState[];
  security: SecurityItem[];
  alerts: DeviceAlert[];
  /** 离线（unavailable/unknown）设备名单，电视页展示具体名字而不只是数量 */
  offline: OfflineDevice[];
  unavailable: number;
  total: number;
  updatedAt: number;
}

const CLIMATE_LABEL: Record<string, string> = {
  off: '关闭', cool: '制冷', heat: '制热', auto: '自动', dry: '除湿', fan_only: '送风',
};
const APPLIANCE_WORDS = /空调|净化|加湿|新风|热水|地暖|电暖|电视|投影|插座|风扇/;
const CONSUMABLE_WORDS = /滤芯|滤网|耗材|寿命/;

function nameOf(s: HaState): string {
  return String(s.attributes?.friendly_name ?? s.entity_id.split('.')[1]);
}
function num(s: HaState): number | null {
  const n = Number.parseFloat(s.state);
  return Number.isFinite(n) ? n : null;
}
/** 数值落在 [okLow, okHigh] 内为 ok，越界一档为 warn，再远为 bad */
function levelOf(v: number, okLow: number, okHigh: number, hardLow: number, hardHigh: number): 'ok' | 'warn' | 'bad' {
  if (v < hardLow || v > hardHigh) return 'bad';
  if (v < okLow || v > okHigh) return 'warn';
  return 'ok';
}

function reading(s: HaState, kind: string, unit: string, level: 'ok' | 'warn' | 'bad'): EnvReading {
  return { entityId: s.entity_id, name: nameOf(s), kind, value: s.state, unit: s.attributes?.unit_of_measurement ?? unit, level };
}

function envReading(s: HaState): EnvReading | null {
  const dc = String(s.attributes?.device_class ?? '');
  const v = num(s);
  if (v === null) return null;
  if (dc === 'temperature') return reading(s, '温度', '°C', levelOf(v, 18, 26, 10, 32));
  if (dc === 'humidity') return reading(s, '湿度', '%', levelOf(v, 40, 60, 25, 80));
  if (dc === 'pm25') return reading(s, 'PM2.5', 'µg/m³', v <= 35 ? 'ok' : v <= 75 ? 'warn' : 'bad');
  if (dc === 'carbon_dioxide') return reading(s, 'CO₂', 'ppm', v <= 800 ? 'ok' : v <= 1200 ? 'warn' : 'bad');
  // 部分米家设备不填 device_class，只能靠名称兜底
  const name = nameOf(s);
  if (/PM2\.5|PM25/i.test(name)) return reading(s, 'PM2.5', 'µg/m³', v <= 35 ? 'ok' : v <= 75 ? 'warn' : 'bad');
  if (/CO2|二氧化碳/i.test(name)) return reading(s, 'CO₂', 'ppm', v <= 800 ? 'ok' : v <= 1200 ? 'warn' : 'bad');
  return null;
}

function applianceOf(s: HaState): ApplianceState | null {
  const domain = s.entity_id.split('.')[0];
  const name = nameOf(s);
  const a = s.attributes ?? {};
  if (domain === 'climate') {
    const on = s.state !== 'off';
    const cur = a.current_temperature;
    const target = a.temperature;
    const detail = on && cur !== undefined ? `当前 ${cur}°C · 目标 ${target ?? '—'}°C` : undefined;
    return { entityId: s.entity_id, name, domain, label: CLIMATE_LABEL[s.state] ?? s.state, on, detail };
  }
  if (!['humidifier', 'fan', 'water_heater', 'media_player', 'vacuum', 'switch'].includes(domain)) return null;
  // switch 数量太多：只挑名称吻合家电关键词的，避免电视页被插座淹没
  if (domain === 'switch' && !APPLIANCE_WORDS.test(name)) return null;
  const on = s.state === 'on' || ['cleaning', 'drying'].includes(s.state);
  return { entityId: s.entity_id, name, domain, label: on ? '运行中' : '关闭', on };
}

const SECURITY_KINDS: Record<string, string> = {
  door: '门磁', window: '窗磁', motion: '人体感应', occupancy: '有人', moisture: '漏水',
  smoke: '烟雾', gas: '燃气', co: '一氧化碳',
};

function securityOf(s: HaState): { item: SecurityItem; alert?: DeviceAlert } | null {
  const domain = s.entity_id.split('.')[0];
  const name = nameOf(s);
  if (domain === 'lock') {
    const unlocked = s.state === 'unlocked';
    return {
      item: { entityId: s.entity_id, name, kind: '门锁', open: unlocked, label: unlocked ? '未上锁' : '已上锁' },
      alert: unlocked
        ? {
            severity: 'high', title: `${name} 未上锁`, entityId: s.entity_id,
            fix: '确认是否有人在家，无人时远程上锁',
            auto: '离家模式下检测到门锁未上锁 → 自动上锁并推送提醒',
          }
        : undefined,
    };
  }
  if (domain !== 'binary_sensor') return null;
  const dc = String(s.attributes?.device_class ?? '');
  const kind = SECURITY_KINDS[dc];
  if (!kind) return null;
  const on = s.state === 'on';
  // 只有“开着的门窗”和危险类传感器在 on 时值得早上提醒；有人/移动不算异常
  const needAlert = on && ['door', 'window', 'moisture', 'smoke', 'gas', 'co'].includes(dc);
  return {
    item: { entityId: s.entity_id, name, kind, open: on, label: on ? `${kind}触发` : '正常' },
    alert: needAlert
      ? {
          severity: dc === 'door' || dc === 'window' ? 'mid' : 'high',
          title: `${name} ${kind}`,
          detail: dc === 'door' || dc === 'window' ? '早上出门前请确认' : '请立即检查现场',
          entityId: s.entity_id,
          fix: dc === 'door' || dc === 'window' ? '确认并关闭门窗' : '立即排查，必要时远程断电',
          auto: dc === 'door' || dc === 'window'
            ? '门窗打开且空调运行 5 分钟 → 自动关闭空调并推送'
            : '烟雾/燃气/漏水触发 → 自动断电并推送紧急通知',
        }
      : undefined,
  };
}

/** 从 HA 全量 states 提取电视看板需要的环境 / 家电 / 安防 / 告警 */
export function snapshotDevices(states: HaState[], now = Date.now()): DeviceSnapshot {
  const environment: EnvReading[] = [];
  const appliances: ApplianceState[] = [];
  const security: SecurityItem[] = [];
  const alerts: DeviceAlert[] = [];
  const offline: OfflineDevice[] = [];
  let unavailable = 0;

  for (const s of states) {
    const domain = s.entity_id.split('.')[0];
    if (['automation', 'scene', 'script', 'person', 'zone', 'sun', 'weather', 'update'].includes(domain)) continue;
    if (s.state === 'unavailable' || s.state === 'unknown') {
      unavailable++;
      // 记录名字：电视上要能看出“哪台设备离线”，只给数量没法排查
      offline.push({ entityId: s.entity_id, name: nameOf(s), domain });
      continue;
    }
    if (s.state === '') continue;

    const env = envReading(s);
    if (env) environment.push(env);

    const dev = applianceOf(s);
    if (dev) appliances.push(dev);

    const sec = securityOf(s);
    if (sec) {
      security.push(sec.item);
      if (sec.alert) alerts.push(sec.alert);
    }

    const dc = String(s.attributes?.device_class ?? '');
    const v = num(s);
    if (dc === 'battery' && v !== null && v <= 20) {
      alerts.push({
        severity: v <= 10 ? 'high' : 'mid',
        title: `${nameOf(s)} 电量 ${Math.round(v)}%`,
        detail: '尽快更换电池',
        entityId: s.entity_id,
        fix: '更换电池，避免设备离线',
        auto: '设备电量低于 20% → 推送更换提醒',
      });
    }
    if (v !== null && CONSUMABLE_WORDS.test(nameOf(s)) && v <= 10) {
      alerts.push({
        severity: 'mid',
        title: `${nameOf(s)} 仅剩 ${Math.round(v)}%`,
        detail: '准备更换耗材',
        entityId: s.entity_id,
        fix: '采购并更换耗材',
        auto: '耗材剩余低于 10% → 推送更换提醒',
      });
    }
  }

  environment.sort((a, b) => levelRank(b.level) - levelRank(a.level));
  appliances.sort((a, b) => Number(b.on) - Number(a.on));
  alerts.sort((a, b) => levelRank(b.severity) - levelRank(a.severity));
  offline.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  return {
    environment: environment.slice(0, 8),
    appliances: appliances.slice(0, 8),
    security: security.slice(0, 8),
    alerts,
    offline: offline.slice(0, 8),
    unavailable,
    total: states.length,
    updatedAt: now,
  };
}

function levelRank(level: 'ok' | 'warn' | 'bad' | 'high' | 'mid' | 'low'): number {
  return ({ bad: 4, high: 3, warn: 2, mid: 1, low: 0, ok: 0 } as Record<string, number>)[level] ?? 0;
}
