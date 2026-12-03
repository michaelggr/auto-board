import { requireAuth } from '@/lib/auth';
import { disconnectTickTick } from '@/lib/ticktickOAuth';

export const dynamic = 'force-dynamic';

// POST /api/settings/ticktick/disconnect —— 清除授权
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;
  disconnectTickTick();
  return Response.json({ ok: true });
}
