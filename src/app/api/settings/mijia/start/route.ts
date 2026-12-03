import { requireAuth } from '@/lib/auth';
import { runMijiaCli, qrDataUrl } from '@/lib/mijiaLogin';

export const dynamic = 'force-dynamic';

// POST /api/settings/mijia/start —— 生成扫码登录二维码
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let restart = false;
  try {
    const body = await req.json();
    restart = Boolean(body?.restart);
  } catch { /* 空 body 视为普通开始 */ }

  try {
    const result = await runMijiaCli('start', { restart });
    if (result.authenticated) return Response.json({ authenticated: true });
    if (!result.qrUrl) {
      return Response.json({ error: '云端未返回二维码' }, { status: 502 });
    }
    return Response.json({
      authenticated: false,
      qrDataUrl: await qrDataUrl(result.qrUrl),
      expiresAt: result.expiresAt,
      reused: Boolean(result.reused),
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '授权启动失败' },
      { status: 502 },
    );
  }
}
