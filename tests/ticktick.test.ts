import { describe, it, expect } from 'vitest';
import { parseTickDate, type TickTask, type TickProject } from '@/lib/ticktick';
import { bucketTasks } from '@/lib/taskView';

const projects: TickProject[] = [
  { id: 'work', name: '工作' },
  { id: 'life', name: '生活' },
];
const now = new Date(2026, 11, 3, 10, 0, 0).getTime();   // 2026-12-03 10:00 本地

function task(over: Partial<TickTask>): TickTask {
  return { id: 't', projectId: 'work', title: '任务', priority: 0, status: 0, ...over };
}

describe('parseTickDate', () => {
  it('滴答带 +0800（无冒号）的时间可以解析', () => {
    expect(parseTickDate('2026-12-03T09:00:00.000+0800')).toBe(Date.parse('2026-12-03T09:00:00.000+08:00'));
  });

  it('纯日期按本地 0 点，不按 UTC', () => {
    expect(parseTickDate('2026-12-03')).toBe(new Date(2026, 11, 3).getTime());
  });

  it('空值与非法值返回 null', () => {
    expect(parseTickDate(undefined)).toBeNull();
    expect(parseTickDate('not-a-date')).toBeNull();
  });
});

describe('bucketTasks', () => {
  it('逾期 / 今天 / 未来三天分组正确', () => {
    const buckets = bucketTasks([
      task({ id: 'a', title: '逾期', dueDate: '2026-12-01T09:00:00.000+0800' }),
      task({ id: 'b', title: '今天', dueDate: '2026-12-03T18:00:00.000+0800' }),
      task({ id: 'c', title: '未来', dueDate: '2026-12-05T09:00:00.000+0800' }),
    ], projects, now);

    expect(buckets.overdue.map((t) => t.title)).toEqual(['逾期']);
    expect(buckets.today.map((t) => t.title)).toEqual(['今天']);
    expect(buckets.upcoming.map((t) => t.title)).toEqual(['未来']);
    expect(buckets.openCount).toBe(3);
  });

  it('高优先级无日期进入今天，低优先级无日期只计数不展示', () => {
    const buckets = bucketTasks([
      task({ id: 'p5', title: '高优无日期', priority: 5 }),
      task({ id: 'p1', title: '低优无日期', priority: 1 }),
    ], projects, now);

    expect(buckets.today.map((t) => t.title)).toEqual(['高优无日期']);
    expect(buckets.openCount).toBe(2);
  });

  it('今日任务按优先级降序，项目名回填', () => {
    const buckets = bucketTasks([
      task({ id: 'low', title: '低', priority: 1, dueDate: '2026-12-03T09:00:00.000+0800' }),
      task({ id: 'high', title: '高', priority: 5, dueDate: '2026-12-03T20:00:00.000+0800' }),
    ], projects, now);

    expect(buckets.today.map((t) => t.title)).toEqual(['高', '低']);
    expect(buckets.today[0].projectName).toBe('工作');
  });

  it('已完成任务不计未完成数，今日完成的单独计数', () => {
    const buckets = bucketTasks([
      task({ id: 'done', status: 2, completedTime: '2026-12-03T08:00:00.000+0800' } as Partial<TickTask>),
      task({ id: 'open' }),
    ], projects, now);

    expect(buckets.openCount).toBe(1);
    expect(buckets.doneToday).toBe(1);
  });
});
