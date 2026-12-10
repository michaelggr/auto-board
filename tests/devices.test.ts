import { describe, it, expect } from 'vitest';
import { snapshotDevices, type HaState } from '@/lib/devices';

function state(entity_id: string, value: string, attributes: Record<string, any> = {}): HaState {
  return { entity_id, state: value, attributes };
}

describe('snapshotDevices', () => {
  it('环境读数按阈值分级', () => {
    const snap = snapshotDevices([
      state('sensor.temp', '30.5', { device_class: 'temperature', friendly_name: '客厅温度' }),
      state('sensor.hum', '20', { device_class: 'humidity', friendly_name: '客厅湿度' }),
      state('sensor.pm', '90', { device_class: 'pm25', friendly_name: '客厅PM2.5' }),
      state('sensor.co2', '1500', { device_class: 'carbon_dioxide', friendly_name: '客厅CO2' }),
    ]);
    const byKind = Object.fromEntries(snap.environment.map((e) => [e.kind, e.level]));

    expect(byKind['温度']).toBe('warn');   // 30.5 高于舒适区但未到危险线
    expect(byKind['湿度']).toBe('bad');    // 20% 低于硬下限 25
    expect(byKind['PM2.5']).toBe('bad');
    expect(byKind['CO₂']).toBe('bad');
  });

  it('门磁打开产生安防告警，门窗关闭不告警', () => {
    const snap = snapshotDevices([
      state('binary_sensor.door', 'on', { device_class: 'door', friendly_name: '入户门' }),
      state('binary_sensor.window', 'off', { device_class: 'window', friendly_name: '客厅窗' }),
    ]);

    expect(snap.security).toHaveLength(2);
    expect(snap.security[0]).toMatchObject({ name: '入户门', open: true });
    expect(snap.alerts.some((a) => a.title.includes('入户门'))).toBe(true);
    expect(snap.alerts.some((a) => a.title.includes('客厅窗'))).toBe(false);
  });

  it('低电量、未上锁、离线设备进入告警', () => {
    const snap = snapshotDevices([
      state('sensor.batt', '12', { device_class: 'battery', friendly_name: '书房温湿度计' }),
      state('lock.front', 'unlocked', { friendly_name: '大门锁' }),
      state('sensor.offline', 'unavailable', { friendly_name: '阳台传感器' }),
    ]);

    expect(snap.unavailable).toBe(1);
    expect(snap.offline[0]).toMatchObject({ name: '阳台传感器', domain: 'sensor' });
    expect(snap.alerts.some((a) => a.title.includes('电量 12%'))).toBe(true);
    expect(snap.alerts.some((a) => a.title.includes('未上锁'))).toBe(true);
  });

  it('空调运行状态与目标温度被提取', () => {
    const snap = snapshotDevices([
      state('climate.living', 'cool', { friendly_name: '客厅空调', current_temperature: 26, temperature: 24 }),
    ]);
    expect(snap.appliances[0]).toMatchObject({ name: '客厅空调', on: true, label: '制冷' });
    expect(snap.appliances[0].detail).toContain('26');
  });

  it('无关域与空状态被忽略', () => {
    const snap = snapshotDevices([
      state('automation.test', 'on', { friendly_name: '自动化' }),
      state('sensor.empty', '', { friendly_name: '空' }),
    ]);
    expect(snap.environment).toHaveLength(0);
    expect(snap.appliances).toHaveLength(0);
  });
});
