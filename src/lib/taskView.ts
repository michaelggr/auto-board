import type { TickProject, TickTask } from '@/lib/ticktick';
import { parseTickDate } from '@/lib/ticktick';
import { localDayStart } from '@/lib/time';

export interface TaskItem {
  id: string;
  title: string;
  projectName: string;
  due: number | null;
  dueLabel: string;
  priority: number;
  overdue: boolean;
  tags: string[];
  /** 子任务完成进度（滴答 checklist） */
  progress?: { done: number; total: number };
}
export interface TaskBuckets {
  overdue: TaskItem[];
  today: TaskItem[];
  upcoming: TaskItem[];
  openCount: number;
  doneToday: number;
}

const DAY = 86_400_000;
const MAX_PER_GROUP = 6;   // 电视一屏放不下更多，超出用 openCount 提示

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}
function fmtDay(ms: number, todayStart: number): string {
  const diff = Math.round((localDayStart(ms) - todayStart) / DAY);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  return new Date(ms).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function toItem(task: TickTask, projectName: string, todayStart: number): TaskItem {
  const due = parseTickDate(task.dueDate ?? task.startDate);
  const done = (task.items ?? []).filter((i) => i.status === 1).length;
  const total = (task.items ?? []).length;
  let dueLabel = '无日期';
  if (due !== null) {
    const dayDiff = Math.round((localDayStart(due) - todayStart) / DAY);
    // 只给今天/明天带具体时刻，远期任务精确到天即可（电视远看不追细节）
    dueLabel = dayDiff > 1 ? fmtDay(due, todayStart) : `${fmtDay(due, todayStart)} ${fmtTime(due)}`;
    if (due < Date.now() && dayDiff <= 0) dueLabel = `逾期 · ${fmtDay(due, todayStart)}`;
  }
  return {
    id: task.id,
    title: task.title,
    projectName,
    due,
    dueLabel,
    priority: task.priority ?? 0,
    overdue: due !== null && due < todayStart,
    tags: task.tags ?? [],
    progress: total > 0 ? { done, total } : undefined,
  };
}

/** 优先级高在前，其次按截止时间早在前，无日期垫底 */
function sortItems(a: TaskItem, b: TaskItem): number {
  if (b.priority !== a.priority) return b.priority - a.priority;
  return (a.due ?? Number.MAX_SAFE_INTEGER) - (b.due ?? Number.MAX_SAFE_INTEGER);
}

/**
 * 把滴答原始任务切成电视需要的三组：
 * 逾期 / 今天 / 未来 3 天。无日期任务只有高优先级才进“今天”，避免噪音。
 */
export function bucketTasks(tasks: TickTask[], projects: TickProject[], now = Date.now()): TaskBuckets {
  const todayStart = localDayStart(now);
  const tomorrowStart = todayStart + DAY;
  const horizon = todayStart + 3 * DAY;
  const projectName = new Map(projects.map((p) => [p.id, p.name] as const));

  const overdue: TaskItem[] = [];
  const today: TaskItem[] = [];
  const upcoming: TaskItem[] = [];
  let openCount = 0;
  let doneToday = 0;

  for (const t of tasks) {
    if (t.status === 2) {
      const done = parseTickDate((t as TickTask & { completedTime?: string }).completedTime);
      if (done !== null && done >= todayStart) doneToday++;
      continue;
    }
    openCount++;
    const item = toItem(t, projectName.get(t.projectId) ?? '收件箱', todayStart);
    const due = item.due;
    if (due === null) {
      if (item.priority >= 5) today.push(item);   // 高优先级无日期 → 今日重点
    } else if (due < todayStart) {
      overdue.push(item);
    } else if (due < tomorrowStart) {
      today.push(item);
    } else if (due < horizon) {
      upcoming.push(item);
    }
  }

  return {
    overdue: overdue.sort(sortItems).slice(0, MAX_PER_GROUP),
    today: today.sort(sortItems).slice(0, MAX_PER_GROUP),
    upcoming: upcoming.sort(sortItems).slice(0, MAX_PER_GROUP),
    openCount,
    doneToday,
  };
}
