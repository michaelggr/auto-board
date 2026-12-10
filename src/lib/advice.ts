import type { DeviceSnapshot } from '@/lib/devices';
import type { EnergySnapshot } from '@/lib/energy';
import type { TaskBuckets } from '@/lib/taskView';

export interface Advice {
  level: 'high' | 'mid' | 'low';
  title: string;
  detail?: string;
  source: 'task' | 'device' | 'system' | 'ai';
  /** 建议固化成自动化的描述（电视页显示为“自动化：…”） */
  auto?: string;
}

const RANK: Record<Advice['level'], number> = { high: 0, mid: 1, low: 2 };
const MAX_ADVICE = 6;

function findEnv(devices: DeviceSnapshot, kind: string): number | null {
  const hit = devices.environment.find((e) => e.kind === kind);
  if (!hit) return null;
  const n = Number.parseFloat(hit.value);
  return Number.isFinite(n) ? n : null;
}

function hasAirConditionerOn(devices: DeviceSnapshot): boolean {
  return devices.appliances.some((a) => a.on && /空调/.test(a.name));
}
function hasOpenDoorOrWindow(devices: DeviceSnapshot): boolean {
  return devices.security.some((s) => s.open && /门磁|窗磁/.test(s.kind));
}

/** 规则建议：任务 + 设备事实 + 用电 → 可执行的早间建议（AI 未介入时的兜底） */
export function buildAdvice(
  tasks: TaskBuckets,
  devices: DeviceSnapshot,
  automation: { haConnected: boolean; geekStatus: string },
  energy?: EnergySnapshot,
): Advice[] {
  const out: Advice[] = [];

  if (tasks.overdue.length > 0) {
    out.push({
      level: 'high',
      title: `有 ${tasks.overdue.length} 项任务已逾期`,
      detail: tasks.overdue.slice(0, 2).map((t) => t.title).join(' / '),
      source: 'task',
    });
  }
  const highTasks = [...tasks.today, ...tasks.upcoming].filter((t) => t.priority >= 5);
  if (highTasks.length > 0) {
    out.push({ level: 'high', title: `优先处理 ${highTasks.length} 项高优先级任务`, detail: highTasks.slice(0, 2).map((t) => t.title).join(' / '), source: 'task' });
  }
  if (tasks.openCount === 0 && tasks.overdue.length === 0) {
    out.push({ level: 'low', title: '今天没有未完成的任务', detail: '可以安排复盘或提前推进长期目标', source: 'task' });
  } else if (tasks.today.length > 5) {
    out.push({ level: 'mid', title: `今天任务较多（${tasks.today.length} 项）`, detail: '建议先挑 3 件最重要的完成', source: 'task' });
  }

  // 设备侧 / 用电侧异常：复用快照告警，只取最严重的 3 条避免刷屏；带上修复与自动化建议
  for (const a of [...(energy?.alerts ?? []), ...devices.alerts].slice(0, 3)) {
    out.push({
      level: a.severity === 'high' ? 'high' : 'mid',
      title: a.title,
      detail: a.detail ?? a.fix,
      source: 'device',
      auto: a.auto,
    });
  }

  const temp = findEnv(devices, '温度');
  const humidity = findEnv(devices, '湿度');
  const pm25 = findEnv(devices, 'PM2.5');
  const co2 = findEnv(devices, 'CO₂');
  const acOn = hasAirConditionerOn(devices);

  if (temp !== null && temp >= 28 && !acOn) {
    out.push({ level: 'mid', title: `室温 ${Math.round(temp)}°C 偏高`, detail: '出门前可提前开空调降温', source: 'device' });
  } else if (temp !== null && temp <= 16 && !acOn) {
    out.push({ level: 'mid', title: `室温仅 ${Math.round(temp)}°C`, detail: '注意保暖，可提前开暖气', source: 'device' });
  }
  if (pm25 !== null && pm25 > 75) {
    out.push({
      level: 'high', title: `PM2.5 已达 ${Math.round(pm25)}`, detail: '关窗并开启空气净化器', source: 'device',
      auto: 'PM2.5 超过 75 → 自动关闭窗户并开启空气净化器',
    });
  }
  if (co2 !== null && co2 > 1200) {
    out.push({ level: 'mid', title: `CO₂ 偏高（${Math.round(co2)} ppm）`, detail: '开窗通风 10 分钟', source: 'device' });
  }
  if (humidity !== null && humidity < 35) {
    out.push({ level: 'mid', title: `空气偏干（湿度 ${Math.round(humidity)}%）`, detail: '开启加湿器或多喝水', source: 'device' });
  } else if (humidity !== null && humidity > 70) {
    out.push({ level: 'mid', title: `湿度过高（${Math.round(humidity)}%）`, detail: '开启除湿或通风', source: 'device' });
  }
  if (acOn && hasOpenDoorOrWindow(devices)) {
    out.push({
      level: 'high', title: '门窗未关，空调仍在运行', detail: '关闭门窗可避免能耗浪费', source: 'device',
      auto: '门窗打开且空调运行 5 分钟 → 自动关闭空调并推送提醒',
    });
  }
  // 离线设备给出具体名字，比“N 个不可用”更容易排查
  if (devices.unavailable > 0) {
    const names = devices.offline.slice(0, 3).map((d) => d.name).join('、');
    out.push({
      level: 'mid',
      title: devices.unavailable === 1 ? `设备不可用：${names || '1 个设备'}` : `${devices.unavailable} 个设备不可用`,
      detail: names ? `${names}${devices.unavailable > 3 ? ' 等' : ''}` : '可在 Home Assistant 中检查离线原因',
      source: 'system',
      auto: '设备离线超过 30 分钟 → 推送通知',
    });
  }
  if (!automation.haConnected) {
    out.push({ level: 'mid', title: 'Home Assistant 未连接', detail: '设备数据可能不是最新', source: 'system' });
  }
  // 只在完全没有建议时才给“一切正常”，避免和“今天没有任务”重复
  if (out.length === 0) {
    out.push({ level: 'low', title: '设备与任务状态一切正常', detail: '祝你今天顺利', source: 'system' });
  }

  return out.sort((a, b) => RANK[a.level] - RANK[b.level]).slice(0, MAX_ADVICE);
}
