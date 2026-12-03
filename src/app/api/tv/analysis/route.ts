import { requireAuth, requireTvAuth } from '@/lib/auth';
import { saveAiAnalysis } from '@/lib/board';
import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

/**
 * 写接口鉴权：配置了 TV 令牌（环境变量或设置页）用 TV 令牌；否则退回主看板令牌。
 * 不允许“未配置任何令牌就免认证写库”，避免局域网内任意设备篡改大屏。
 */
function requireWriteAuth(req: Request): Response | null {
  return getConfig().tvToken ? requireTvAuth(req) : requireAuth(req);
}

// POST /api/tv/analysis —— AI 分析结论回写（skill 调完模型后调用）
export async function POST(req: Request) {
  const denied = requireWriteAuth(req);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const result = saveAiAnalysis(getDb(), body);
  return Response.json(result, { status: result.ok ? 200 : 400 });
}
// GET /api/tv/analysis —— 查看当前生效的分析（调试用）
export async function GET(req: Request) {
  const denied = requireWriteAuth(req);
  if (denied) return denied;
  const row = getDb().prepare(`SELECT v FROM kv WHERE k='tv_analysis'`).get() as { v: string } | undefined;
  return Response.json(row ? JSON.parse(row.v) : null);
}
