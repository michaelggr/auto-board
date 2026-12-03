import { describe, it, expect } from 'vitest';
import { compactContext, parseLlmJson } from '@/lib/llm';

describe('parseLlmJson（大模型输出解析）', () => {
  it('解析纯 JSON', () => {
    expect(parseLlmJson('{"date":"2026-12-03","headline":"测试"}')).toEqual({ date: '2026-12-03', headline: '测试' });
  });

  it('去掉 ```json 代码块包裹', () => {
    const text = '```json\n{"date":"2026-12-03","headline":"测试"}\n```';
    expect(parseLlmJson(text)).toEqual({ date: '2026-12-03', headline: '测试' });
  });

  it('从前后解释文字中截取 JSON', () => {
    const text = '好的，分析如下：\n{"date":"2026-12-03","headline":"测试"}\n希望有帮助';
    expect(parseLlmJson(text)).toEqual({ date: '2026-12-03', headline: '测试' });
  });

  it('没有 JSON 时抛错', () => {
    expect(() => parseLlmJson('抱歉，我无法完成')).toThrow('不是 JSON');
  });
});

describe('compactContext（控制上下文体积）', () => {
  it('任务/告警/候选按上限截断', () => {
    const ctx = {
      date: '2026-12-03',
      tasks: { openCount: 50, items: Array.from({ length: 50 }, (_, i) => ({ id: i })) },
      devices: {
        environment: [{ name: '客厅' }],
        appliances: Array.from({ length: 30 }, (_, i) => ({ name: i })),
        alerts: Array.from({ length: 20 }, (_, i) => ({ title: i })),
      },
      draftAdvice: Array.from({ length: 20 }, (_, i) => ({ title: i })),
      music: { candidates: Array.from({ length: 20 }, (_, i) => ({ title: i })) },
    };
    const out = compactContext(ctx) as any;
    expect(out.date).toBe('2026-12-03');
    expect(out.tasks.openCount).toBe(50);
    expect(out.tasks.items).toHaveLength(30);
    expect(out.devices.appliances).toHaveLength(20);
    expect(out.devices.alerts).toHaveLength(15);
    expect(out.draftAdvice).toHaveLength(10);
    expect(out.music.candidates).toHaveLength(10);
  });

  it('缺字段时返回空数组而不是报错', () => {
    const out = compactContext({}) as any;
    expect(out.tasks.items).toEqual([]);
    expect(out.devices.alerts).toEqual([]);
    expect(out.music.candidates).toEqual([]);
  });
});
