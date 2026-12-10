import { describe, it, expect } from 'vitest';
import { analyzeEnergy, extractEnergySensors, type EnergyReading, type EnergyStats } from '@/lib/energy';
import type { HaState } from '@/lib/devices';

function st(entity_id: string, value: string, attributes: Record<string, any> = {}): HaState {
  return { entity_id, state: value, attributes };
}
function reading(entityId: string, name: string, value: number): EnergyReading {
  return { entityId, name, value, unit: 'W', scale: 1 };
}

describe('extractEnergySensors', () => {
  it('识别功率与电量传感器，并统一换算到 W / kWh', () => {
    const { power, energy } = extractEnergySensors([
      st('sensor.p1', '2.3', { device_class: 'power', unit_of_measurement: 'kW', friendly_name: '客厅插座' }),
      st('sensor.p2', '120', { device_class: 'power', unit_of_measurement: 'W', friendly_name: '路由器' }),
      st('sensor.e1', '5230', { device_class: 'energy', unit_of_measurement: 'Wh', friendly_name: '总电量' }),
      st('sensor.e2', '12.5', { device_class: 'energy', unit_of_measurement: 'kWh', friendly_name: '空调电量' }),
    ]);

    expect(power.map((p) => [p.name, p.value])).toEqual([['客厅插座', 2300], ['路由器', 120]]);
    expect(energy.find((e) => e.entityId === 'sensor.e1')?.value).toBeCloseTo(5.23);
  });

  it('离线实体与非数值读数被忽略', () => {
    const { power, energy } = extractEnergySensors([
      st('sensor.off', 'unavailable', { device_class: 'power', unit_of_measurement: 'W' }),
      st('sensor.bad', 'unknown', { device_class: 'energy', unit_of_measurement: 'kWh' }),
      st('sensor.temp', '24', { device_class: 'temperature', unit_of_measurement: '°C' }),
    ]);
    expect(power).toHaveLength(0);
    expect(energy).toHaveLength(0);
  });
});

describe('analyzeEnergy', () => {
  it('功率超过自身历史峰值 1.6 倍时告警', () => {
    const stats: EnergyStats = { powerP95: { 'sensor.p': 1000 }, dailyKwh: {}, todayKwh: {} };
    const snap = analyzeEnergy({ power: [reading('sensor.p', '客厅插座', 3200)], energy: [] }, stats);

    expect(snap.alerts).toHaveLength(1);
    expect(snap.alerts[0].title).toContain('3200 W');
    expect(snap.alerts[0].severity).toBe('high');
    expect(snap.alerts[0].auto).toContain('自动断电');
  });

  it('没有历史统计时用 3kW 绝对阈值兜底，待机功率不告警', () => {
    const snap = analyzeEnergy({ power: [reading('sensor.p', '插座', 3100)], energy: [] }, null);
    expect(snap.alerts).toHaveLength(1);

    const idle = analyzeEnergy({ power: [reading('sensor.p', '插座', 500)], energy: [] }, null);
    expect(idle.alerts).toHaveLength(0);
  });

  it('今日用电超过近 7 天日均 1.25 倍时提示能耗突增', () => {
    const energy: EnergyReading[] = [{
      entityId: 'sensor.e', name: '全屋用电', value: 100, unit: 'kWh', scale: 1,
    }];
    const stats: EnergyStats = {
      powerP95: {},
      todayKwh: { 'sensor.e': 8 },
      dailyKwh: { 'sensor.e': [4, 4, 4, 4, 4, 4, 4] },
    };
    const snap = analyzeEnergy({ power: [], energy }, stats);

    expect(snap.todayKwh).toBe(8);
    expect(snap.avg7dKwh).toBe(4);
    expect(snap.alerts.some((a) => a.title.includes('今日用电'))).toBe(true);
  });

  it('统计缺失时今日用电为空，避免把累计读数当今日用量', () => {
    const energy: EnergyReading[] = [{
      entityId: 'sensor.e', name: '全屋用电', value: 12345, unit: 'kWh', scale: 1,
    }];
    const snap = analyzeEnergy({ power: [], energy }, null);

    expect(snap.todayKwh).toBeNull();
    expect(snap.alerts).toHaveLength(0);
  });

  it('有总表时优先展示总功率，而不是单路最大负载', () => {
    const snap = analyzeEnergy({
      power: [reading('sensor.plug', '电暖器', 2500), reading('sensor.total', '全屋总功率', 1800)],
      energy: [],
    }, null);
    expect(snap.totalPowerName).toBe('全屋总功率');
    expect(snap.totalPowerW).toBe(1800);
  });
});
