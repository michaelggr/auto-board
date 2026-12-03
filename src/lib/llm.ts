import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';
import { getTvContext, saveAiAnalysis } from '@/lib/board';

/**
 * 内置大模型分析：OpenAI 兼容 /chat/completions。
 * 由 /api/tv/analyze 触发，结果写入 kv，电视页面下一轮刷新即可看到。
 */
export interface AnalyzeResult {
  ok: boolean;
  status: 'done' | 'running' | 'disabled' | 'error';
  error?: string;
}

/** 同一进程内只跑一个分析任务：多个页面同时打开时共享同一次调用，避免重复花钱 */
const g = globalThis as { __abLlmRun?: Promise<AnalyzeResult> | null };

export function isLlmConfigured(): boolean {
  const cfg = getConfig();
  return Boolean(cfg.llmEnabled && cfg.llmBaseUrl && cfg.llmApiKey && cfg.llmModel);
}

/** 提示词：只允许依据事实下结论，输出严格 JSON */
export function buildMessages(context: unknown): { role: string; content: string }[] {
  return [
    {
      role: 'system',
      content: [
        '你是家庭电视看板的内容编辑。根据给定的 JSON 事实，输出今天最该展示的内容。',
        '规则：',
        '1. 只使用 JSON 里的事实，不要编造设备、任务或数据。',
        '2. 任务顺序：逾期优先，其次 priority=5，再次今天到期。',
        '3. devices.alerts 里 level=high 的必须写进 advice。',
        '4. 环境建议：PM2.5>75 关窗开净化器；CO2>1200 通风；湿度<35 加湿；室温>=28 且空调关闭可建议开空调。',
        '5. focus 最多 3 条；advice 最多 6 条，每条一句话，适合电视远看。',
        '6. music 从 music.candidates 里挑一首，artist/title 用候选原值，reason 一句话；没有候选就不输出 music。',
        '7. date 必须等于 context.date。',
        '只输出 JSON，不要 markdown 代码块，不要额外说明。',
        '结构：{"date":"YYYY-MM-DD","headline":"不超过30字","summary":"2-3句",',
        '"focus":["..."],"advice":[{"level":"high|mid|low","title":"...","detail":"..."}],',
        '"deviceNotes":["..."],"music":{"artist":"...","title":"...","reason":"..."}}',
      ].join('\n'),
    },
    { role: 'user', content: JSON.stringify(context) },
  ];
}

/** 兼容模型偶尔套 ```json 代码块或前后带解释文字的情况 */
export function parseLlmJson(text: string): unknown {
  const trimmed = String(text ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('大模型返回内容不是 JSON');
    return JSON.parse(trimmed.slice(start, end + 1));
  }
}

/** 控制上下文体积：任务/告警/候选各截一段，避免长提示词拖慢分析 */
export function compactContext(ctx: any): unknown {
  const pick = (arr: unknown, n: number) => (Array.isArray(arr) ? arr.slice(0, n) : []);
  return {
    date: ctx?.date,
    tasks: {
      openCount: ctx?.tasks?.openCount,
      items: pick(ctx?.tasks?.items, 30),
    },
    devices: {
      environment: ctx?.devices?.environment,
      appliances: pick(ctx?.devices?.appliances, 20),
      alerts: pick(ctx?.devices?.alerts, 15),
    },
    automation: ctx?.automation,
    draftAdvice: pick(ctx?.draftAdvice, 10),
    music: { candidates: pick(ctx?.music?.candidates, 10) },
  };
}

async function runAnalysis(): Promise<AnalyzeResult> {
  const cfg = getConfig();
  const db = getDb();
  const context = compactContext(await getTvContext(db));

  const res = await fetch(`${cfg.llmBaseUrl!.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cfg.llmApiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.llmModel,
      messages: buildMessages(context),
      temperature: 0.3,
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`大模型接口 → ${res.status}`);

  const data = (await res.json().catch(() => null)) as any;
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('大模型没有返回内容');

  const analysis = parseLlmJson(content) as Record<string, unknown>;
  // 以本地日期为准，防止模型把日期写错导致大屏不显示
  analysis.date = (context as { date?: string }).date;
  const saved = saveAiAnalysis(db, analysis);
  if (!saved.ok) throw new Error(saved.error ?? '分析结果格式不合法');
  return { ok: true, status: 'done' };
}

/** 触发一次分析；已有任务在跑时直接复用，不重复调用 */
export async function analyzeNow(): Promise<AnalyzeResult> {
  if (!isLlmConfigured()) {
    return { ok: false, status: 'disabled', error: '未配置大模型（地址 / Key / 模型）' };
  }
  if (g.__abLlmRun) return g.__abLlmRun;

  g.__abLlmRun = runAnalysis()
    .catch((e): AnalyzeResult => ({
      ok: false,
      status: 'error',
      error: e instanceof Error ? e.message : '大模型分析失败',
    }))
    .finally(() => { g.__abLlmRun = null; });
  return g.__abLlmRun;
}
