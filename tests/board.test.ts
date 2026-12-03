import { describe, it, expect } from 'vitest';
import { parseAiAnalysis } from '@/lib/board';

const valid = {
  date: '2026-12-03',
  headline: '上午先交方案',
  summary: '今天有两项高优先级任务。',
  focus: ['交方案', '处理报销'],
  advice: [{ level: 'high', title: '关窗开净化器', detail: 'PM2.5 86' }],
  deviceNotes: ['净水器滤芯剩余 8%'],
};

describe('parseAiAnalysis', () => {
  it('合法输入原样保留核心字段', () => {
    const a = parseAiAnalysis(valid)!;
    expect(a.date).toBe('2026-12-03');
    expect(a.headline).toBe('上午先交方案');
    expect(a.focus).toHaveLength(2);
    expect(a.advice[0]).toMatchObject({ level: 'high', title: '关窗开净化器' });
  });

  it('缺少 headline 或日期格式错误时拒绝', () => {
    expect(parseAiAnalysis({ ...valid, headline: '' })).toBeNull();
    expect(parseAiAnalysis({ ...valid, date: '12/03' })).toBeNull();
    expect(parseAiAnalysis(null)).toBeNull();
  });

  it('非法 level 降级为 mid，超量 advice 截断', () => {
    const advice = Array.from({ length: 12 }, (_, i) => ({ level: 'unknown', title: `建议${i}` }));
    const a = parseAiAnalysis({ ...valid, advice })!;
    expect(a.advice).toHaveLength(8);
    expect(a.advice.every((x) => x.level === 'mid')).toBe(true);
  });

  it('超长文本被截断，避免撑爆大屏', () => {
    const a = parseAiAnalysis({ ...valid, headline: '长'.repeat(200), summary: '长'.repeat(1000) })!;
    expect(a.headline.length).toBeLessThanOrEqual(60);
    expect(a.summary.length).toBeLessThanOrEqual(400);
  });

  it('没有 generatedAt 时自动补当前时间', () => {
    const a = parseAiAnalysis(valid)!;
    expect(a.generatedAt).toBeGreaterThan(0);
  });
});
