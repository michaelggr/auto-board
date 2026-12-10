import { describe, it, expect } from 'vitest';
import { buildAdvice } from '@/lib/advice';
import type { DeviceSnapshot, EnvReading } from '@/lib/devices';
import type { TaskBuckets, TaskItem } from '@/lib/taskView';

const emptyTasks: TaskBuckets = { overdue: [], today: [], upcoming: [], openCount: 0, doneToday: 0 };

function devices(over: Partial<DeviceSnapshot> = {}): DeviceSnapshot {
  return { environment: [], appliances: [], security: [], alerts: [], offline: [], unavailable: 0, total: 0, updatedAt: 0, ...over };
}
function env(kind: string, value: string, level: EnvReading['level'] = 'ok'): EnvReading {
  return { entityId: `sensor.${kind}`, name: kind, kind, value, unit: '', level };
}
function item(title: string, priority = 0): TaskItem {
  return { id: title, title, projectName: '工作', due: null, dueLabel: '今天', priority, overdue: false, tags: [] };
}
const healthy = { haConnected: true, geekStatus: 'connected' };

describe('buildAdvice', () => {
  it('一切正常时给出低优先级安抚提示', () => {
    const advice = buildAdvice(emptyTasks, devices(), healthy);
    expect(advice).toHaveLength(1);
    expect(advice[0].level).toBe('low');
  });

  it('逾期任务置顶为高优先级', () => {
    const tasks: TaskBuckets = {
      ...emptyTasks,
      openCount: 2,
      overdue: [{ ...item('报销单'), overdue: true }],
      today: [item('交方案', 5)],
    };
    const advice = buildAdvice(tasks, devices(), healthy);
    expect(advice[0].level).toBe('high');
    expect(advice[0].title).toContain('逾期');
    expect(advice.some((a) => a.title.includes('高优先级'))).toBe(true);
  });

  it('空调开着且门窗未关时提醒能耗', () => {
    const advice = buildAdvice(emptyTasks, devices({
      appliances: [{ entityId: 'climate.a', name: '客厅空调', domain: 'climate', label: '制冷', on: true }],
      security: [{ entityId: 'binary_sensor.d', name: '入户门', kind: '门磁', open: true, label: '门磁触发' }],
    }), healthy);
    const hit = advice.find((a) => a.title.includes('门窗未关'));
    expect(hit?.level).toBe('high');
  });

  it('PM2.5 超标与 CO₂ 偏高给出通风建议', () => {
    const advice = buildAdvice(emptyTasks, devices({
      environment: [env('PM2.5', '90', 'bad'), env('CO₂', '1500', 'bad')],
    }), healthy);
    expect(advice.some((a) => a.title.includes('PM2.5') && a.level === 'high')).toBe(true);
    expect(advice.some((a) => a.title.includes('CO₂'))).toBe(true);
  });

  it('设备离线与 HA 断连进入系统提示', () => {
    const advice = buildAdvice(emptyTasks, devices({ unavailable: 2 }), { ...healthy, haConnected: false });
    expect(advice.some((a) => a.title.includes('不可用'))).toBe(true);
    expect(advice.some((a) => a.title.includes('Home Assistant'))).toBe(true);
  });

  it('离线设备给出具体名字与自动化建议', () => {
    const advice = buildAdvice(emptyTasks, devices({
      unavailable: 1,
      offline: [{ entityId: 'sensor.off', name: '阳台温湿度计', domain: 'sensor' }],
    }), healthy);
    const hit = advice.find((a) => a.title.includes('不可用'));
    expect(hit?.title).toContain('阳台温湿度计');
    expect(hit?.auto).toContain('离线超过 30 分钟');
  });

  it('用电告警带修复建议，门窗开空调运行带自动化建议', () => {
    const advice = buildAdvice(emptyTasks, devices({
      appliances: [{ entityId: 'climate.a', name: '客厅空调', domain: 'climate', label: '制冷', on: true }],
      security: [{ entityId: 'binary_sensor.d', name: '入户门', kind: '门磁', open: true, label: '门磁触发' }],
    }), healthy, {
      power: [], energy: [],
      totalPowerW: 3200, totalPowerName: '客厅插座',
      todayKwh: null, avg7dKwh: null, energyName: null,
      alerts: [{
        severity: 'high', title: '客厅插座 功率 3200 W',
        fix: '检查大功率电器', auto: '单路功率超过阈值持续 10 分钟 → 自动断电并推送提醒',
      }],
      updatedAt: 0,
    });

    const power = advice.find((a) => a.title.includes('功率'));
    expect(power?.detail).toBe('检查大功率电器');
    expect(power?.auto).toContain('自动断电');

    const ac = advice.find((a) => a.title.includes('门窗未关'));
    expect(ac?.auto).toContain('自动关闭空调');
  });

  it('建议数量有上限，避免电视刷屏', () => {
    const advice = buildAdvice(
      { ...emptyTasks, openCount: 10, overdue: [item('a'), item('b'), item('c')], today: [item('d', 5), item('e', 5)] },
      devices({
        unavailable: 1,
        environment: [env('PM2.5', '90', 'bad'), env('温度', '31', 'warn'), env('湿度', '20', 'bad')],
        alerts: [
          { severity: 'high', title: '电池低' },
          { severity: 'high', title: '滤芯到期' },
          { severity: 'mid', title: '设备离线' },
          { severity: 'mid', title: '门磁触发' },
        ],
      }),
      healthy,
    );
    expect(advice.length).toBeLessThanOrEqual(6);
    expect(advice[0].level).toBe('high');
  });
});
