import { requireTvAuth } from '@/lib/auth';
import { getBoardData } from '@/lib/board';
import { getDb } from '@/lib/db';

// GET /api/tv —— 电视大屏数据（只读，TV_TOKEN 可选）
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = requireTvAuth(req);
  if (denied) return denied;
  return Response.json(await getBoardData(getDb()));
}
