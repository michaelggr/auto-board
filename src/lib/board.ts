import type { DB } from '@/lib/db';
import type { Advice } from '@/lib/advice';
import { buildAdvice } from '@/lib/advice';
import type { DeviceSnapshot, HaState } from '@/lib/devices';
import { snapshotDevices } from '@/lib/devices';
import { analyzeEnergy, extractEnergySensors, fetchEnergyStats } from '@/lib/energy';
import type { EnergySnapshot } from '@/lib/energy';
import { fetchHaStates } from '@/lib/haStates';
import type { TaskBuckets } from '@/lib/taskView';
import { bucketTasks } from '@/lib/taskView';
import { fetchTickTick } from '@/lib/ticktick';
import type { MusicData, MusicPick } from '@/lib/music';
import { fetchDailyMusic } from '@/lib/music';
import { getConfig } from '@/lib/config';
import { localDateKey } from '@/lib/time';
import { getGeekSession } from '@/collector/geek/session';

/** AI 分析结论：由 tv-dashboard skill 调用任意模型产出，再回写到 auto-board */
export interface AiAnalysis {
  date: string;
  headline: string;
  summary: string;
  focus: string[];
  advice: { level: Advice['level']; title: string; detail?: string; auto?: string }[];
  deviceNotes?: string[];
  /** AI 可选覆盖规则推荐：给出今天更想推的那首歌 */
  music?: { artist: string; title: string; reason?: string };
  generatedAt: number;
}

export interface BoardData {
  generatedAt: number;
  dateLabel: string;
  weekdayLabel: string;
  greeting: string;
  tasks: TaskBuckets & { ok: boolean; error?: string };
  devices: DeviceSnapshot;
  energy: EnergySnapshot;
  automation: {
    todayTotal: number;
    bySource: { source: string; count: number }[];
    haConnected: boolean;
    geekStatus: string;
    gapBuckets24h: Record<string, number>;
  };
  advice: Advice[];
  ai: AiAnalysis | null;
  music: { ok: boolean; error?: string; pick: MusicPick | null };
  tv: { refreshSec: number; tokenRequired: boolean; playable: boolean };
}

function greetingOf(hour: number): string {
  if (hour >= 5 && hour < 9) return '早上好';
  if (hour >= 9 && hour < 12) return '上午好';
  if (hour >= 12 && hour < 14) return '中午好';
  if (hour >= 14 && hour < 18) return '下午好';
  if (hour >= 18 && hour < 23) return '晚上好';
  return '夜深了';
}

function dayLabels(now: number): { dateLabel: string; weekdayLabel: string } {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: getConfig().tz, month: 'numeric', day: 'numeric', weekday: 'long',
  }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { dateLabel: `${get('month')}月${get('day')}日`, weekdayLabel: get('weekday') };
}

/** 规则建议 + 数据可用性校正：滴答未配置时不能显示“今天没有任务”这种误导结论 */
function composeAdvice(
  tasks: TaskBuckets,
  devices: DeviceSnapshot,
  automation: { haConnected: boolean; geekStatus: string },
  tick: { ok: boolean; error?: string },
  energy?: EnergySnapshot,
): Advice[] {
  const base = buildAdvice(tasks, devices, automation, energy);
  if (tick.ok) return base;
  const rest = base.filter((a) => a.source !== 'task');
  return rest.length > 0
    ? rest
    : [{ level: 'low', title: '任务数据暂不可用', detail: tick.error, source: 'system' }];
}

/** 手写校验：AI 产物是不可信外部输入，字段缺失/超长一律拒绝，避免电视页被脏数据搞崩 */
export function parseAiAnalysis(raw: unknown): AiAnalysis | null {
  const o = raw as Record<string, any>;
  if (!o || typeof o !== 'object') return null;
  const date = typeof o.date === 'string' ? o.date : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const headline = String(o.headline ?? '').slice(0, 60).trim();
  if (!headline) return null;
  const advice = Array.isArray(o.advice)
    ? o.advice
        .filter((a: any) => a && typeof a.title === 'string' && a.title.trim())
        .slice(0, 8)
        .map((a: any) => ({
          level: (['high', 'mid', 'low'].includes(a.level) ? a.level : 'mid') as Advice['level'],
          title: String(a.title).slice(0, 60),
          detail: a.detail ? String(a.detail).slice(0, 160) : undefined,
          auto: typeof a.auto === 'string' && a.auto.trim() ? String(a.auto).slice(0, 120) : undefined,
        }))
    : [];
  const music =
    o.music && typeof o.music.artist === 'string' && o.music.artist.trim() &&
    typeof o.music.title === 'string' && o.music.title.trim()
      ? {
          artist: String(o.music.artist).slice(0, 80),
          title: String(o.music.title).slice(0, 80),
          reason: o.music.reason ? String(o.music.reason).slice(0, 120) : undefined,
        }
      : undefined;
  return {
    date,
    headline,
    summary: String(o.summary ?? '').slice(0, 400),
    focus: Array.isArray(o.focus) ? o.focus.filter((x: any) => typeof x === 'string').slice(0, 6).map((x: string) => x.slice(0, 60)) : [],
    advice,
    deviceNotes: Array.isArray(o.deviceNotes) ? o.deviceNotes.filter((x: any) => typeof x === 'string').slice(0, 6).map((x: string) => x.slice(0, 120)) : [],
    music,
    generatedAt: Number.isFinite(o.generatedAt) ? Number(o.generatedAt) : Date.now(),
  };
}

/** 写入 AI 分析（kv 单值，仅保留当天；过零点自动失效） */
export function saveAiAnalysis(db: DB, raw: unknown): { ok: boolean; analysis?: AiAnalysis; error?: string } {
  const analysis = parseAiAnalysis(raw);
  if (!analysis) return { ok: false, error: 'analysis 格式不合法：至少需要 YYYY-MM-DD 的 date 和 headline' };
  db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run('tv_analysis', JSON.stringify(analysis));
  return { ok: true, analysis };
}

function readAiAnalysis(db: DB, today: string): AiAnalysis | null {
  const row = db.prepare(`SELECT v FROM kv WHERE k='tv_analysis'`).get() as { v: string } | undefined;
  if (!row) return null;
  try {
    const analysis = parseAiAnalysis(JSON.parse(row.v));
    // 昨天的分析不能显示在今天的大屏上（电视是常开的）
    return analysis && analysis.date === today ? analysis : null;
  } catch {
    return null;
  }
}

/** 自动化运行摘要：今日触发数 + 连接状态 + 断档（电视页底部状态条） */
function automationSummary(db: DB, now: number): BoardData['automation'] {
  const bySource = db.prepare(
    `SELECT source, COALESCE(SUM(count), 0) AS count FROM agg_daily WHERE date = ? GROUP BY source`,
  ).all(localDateKey(now)) as { source: string; count: number }[];
  const gaps = db.prepare(
    `SELECT source, COUNT(*) AS c FROM agg_hourly WHERE incomplete = 1 AND hour_bucket >= ? GROUP BY source`,
  ).all(now - 86_400_000) as { source: string; c: number }[];
  const haWs = (globalThis as { __abHaWs?: { isConnected(): boolean } }).__abHaWs;
  return {
    todayTotal: bySource.reduce((sum, s) => sum + s.count, 0),
    bySource,
    haConnected: haWs?.isConnected() ?? false,
    geekStatus: getGeekSession().status,
    gapBuckets24h: Object.fromEntries(gaps.map((r) => [r.source, r.c])),
  };
}

/** 超时兜底：慢查询不阻塞电视页，先给瞬时值，后台结果下次命中缓存 */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    const done = (v: T) => { clearTimeout(timer); resolve(v); };
    p.then(done, () => done(fallback));
  });
}

/**
 * 取用电快照：统计查询走 HA WebSocket，首次可能较慢，
 * 最多等 3 秒；超时先返回瞬时功率，后台完成的结果会进缓存供下次使用。
 */
async function energySnapshotOf(states: HaState[], now: number): Promise<EnergySnapshot> {
  const sensors = extractEnergySensors(states);
  if (sensors.power.length === 0 && sensors.energy.length === 0) return analyzeEnergy(sensors, null, now);
  const stats = await withTimeout(fetchEnergyStats(sensors, now), 3000, null);
  return analyzeEnergy(sensors, stats, now);
}

/** 汇总一次电视看板所需的全部数据；单源失败不影响整块看板 */
export async function getBoardData(db: DB, now = Date.now()): Promise<BoardData> {
  const [tick, ha, music] = await Promise.all([fetchTickTick(), fetchHaStates(), fetchDailyMusic(now)]);
  const tasks = bucketTasks(tick.tasks, tick.projects, now);
  const devices = snapshotDevices(ha.states, now);
  const energy = await energySnapshotOf(ha.states, now);
  const automation = automationSummary(db, now);
  const cfg = getConfig();

  return {
    generatedAt: now,
    ...dayLabels(now),
    greeting: greetingOf(new Date(now).getHours()),
    tasks: { ...tasks, ok: tick.ok, error: tick.error },
    devices,
    energy,
    automation,
    advice: composeAdvice(tasks, devices, {
      haConnected: automation.haConnected,
      geekStatus: automation.geekStatus,
    }, tick, energy),
    ai: readAiAnalysis(db, localDateKey(now)),
    // 最近播放列表只给 skill 用，电视界面只需要最终推荐
    music: { ok: music.ok, error: music.error, pick: music.pick },
    tv: {
      refreshSec: cfg.tvRefreshSec,
      tokenRequired: Boolean(cfg.tvToken),
      playable: true,   // 音频改由电视/投影直接播放，不再依赖 HA 音箱
    },
  };
}

/** 解析今天该播的那首：AI 推荐优先，其次 B 站排行榜 / 本地库随机 */
export async function resolveMusicPick(
  db: DB,
  now = Date.now(),
): Promise<{ artist: string; title: string; reason?: string; image?: string; bvid?: string } | null> {
  const ai = readAiAnalysis(db, localDateKey(now));
  if (ai?.music) return { artist: ai.music.artist, title: ai.music.title, reason: ai.music.reason };
  const music = await fetchDailyMusic(now);
  return music.pick;
}

/** 给 tv-dashboard skill 的原始上下文：比板面数据更全，供外部 AI 分析 */
export interface TvContext {
  generatedAt: number;
  date: string;
  time: string;
  tasks: {
    ok: boolean;
    error?: string;
    openCount: number;
    items: {
      id: string;
      title: string;
      project: string;
      priority: number;
      dueDate?: string;
      tags?: string[];
      checklist?: { title: string; done: boolean }[];
    }[];
  };
  devices: DeviceSnapshot;
  /** 用电快照：功率异常 / 能耗突增，供 AI 结合分析 */
  energy: EnergySnapshot;
  automation: BoardData['automation'];
  draftAdvice: Advice[];
  /** 听歌历史 + 规则推荐，供 AI 参考或改写 */
  music: MusicData;
  outputSchema: Record<string, unknown>;
}

const CONTEXT_TASK_LIMIT = 50;

export async function getTvContext(db: DB, now = Date.now()): Promise<TvContext> {
  const [tick, ha, music] = await Promise.all([fetchTickTick(), fetchHaStates(), fetchDailyMusic(now)]);
  const projectName = new Map(tick.projects.map((p) => [p.id, p.name] as const));
  const items = tick.tasks
    .filter((t) => t.status !== 2)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'))
    .slice(0, CONTEXT_TASK_LIMIT)
    .map((t) => ({
      id: t.id,
      title: t.title,
      project: projectName.get(t.projectId) ?? '收件箱',
      priority: t.priority ?? 0,
      dueDate: t.dueDate,
      tags: t.tags,
      checklist: (t.items ?? []).map((i) => ({ title: i.title, done: i.status === 1 })),
    }));
  const devices = snapshotDevices(ha.states, now);
  const energy = await energySnapshotOf(ha.states, now);
  const automation = automationSummary(db, now);

  return {
    generatedAt: now,
    date: localDateKey(now),
    time: new Date(now).toLocaleString('zh-CN', { hour12: false }),
    tasks: { ok: tick.ok, error: tick.error, openCount: items.length, items },
    devices,
    energy,
    automation,
    draftAdvice: composeAdvice(bucketTasks(tick.tasks, tick.projects, now), devices, {
      haConnected: automation.haConnected,
      geekStatus: automation.geekStatus,
    }, tick, energy),
    music,
    outputSchema: {
      date: 'YYYY-MM-DD，必须等于 context.date',
      headline: '一句话结论，30 字以内',
      summary: '2-3 句话说明今天的重点安排与理由',
      focus: ['最多 3 件今天必须推进的事，按优先级'],
      advice: [{ level: 'high|mid|low', title: '可立即执行的建议', detail: '补充说明（可选）' }],
      deviceNotes: ['设备侧值得今天知道的信息，例如滤芯、电量、异常'],
      music: { artist: '推荐歌曲的艺术家', title: '推荐歌曲名', reason: '一句话推荐理由，结合最近听歌记录' },
    },
  };
}
