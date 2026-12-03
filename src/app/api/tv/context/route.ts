import { requireTvAuth } from '@/lib/auth';
import { getTvContext } from '@/lib/board';
import { getDb } from '@/lib/db';

// GET /api/tv/context —— 给 tv-dashboard skill 的原始上下文（任务 + 设备 + 自动化）
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = requireTvAuth(req);
  if (denied) return denied;
  return Response.json(await getTvContext(getDb()));
}
