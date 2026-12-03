import { requireTvAuth } from '@/lib/auth';
import { analyzeNow, isLlmConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

/**
 * POST /api/tv/analyze —— 触发一次大模型分析。
 * ?async=1：立即返回，后台生成（电视页面打开时用，不阻塞）；
 * 不带参数：等待分析完成（HA 自动化在起床时调用，拿到结果再开电视）。
 * 鉴权与 /api/tv 一致：未配置 TV_TOKEN 时局域网免鉴权。
 */
export async function POST(req: Request) {
  const denied = requireTvAuth(req);
  if (denied) return denied;

  if (!isLlmConfigured()) {
    return Response.json({ ok: false, status: 'disabled', error: '未配置大模型（地址 / Key / 模型）' }, { status: 400 });
  }

  if (new URL(req.url).searchParams.get('async') === '1') {
    void analyzeNow();   // 内部已捕获异常，不会产生未处理拒绝
    return Response.json({ ok: true, status: 'running' });
  }

  const result = await analyzeNow();
  return Response.json(result, { status: result.ok || result.status === 'running' ? 200 : 502 });
}
