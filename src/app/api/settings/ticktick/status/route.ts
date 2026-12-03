import { requireAuth } from '@/lib/auth';
import { getTickTickStatus } from '@/lib/ticktickOAuth';

export const dynamic = 'force-dynamic';

// GET /api/settings/ticktick/status —— 授权状态（不回显 token）
export async function GET(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;
  return Response.json(getTickTickStatus());
}
