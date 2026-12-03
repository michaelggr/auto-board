import { consumeState, exchangeCode } from '@/lib/ticktickOAuth';

export const dynamic = 'force-dynamic';

// 回调由浏览器直接跳转，带不了自定义请求头，因此不走 requireAuth；改用一次性 state 校验
function back(req: Request, query: string): Response {
  return Response.redirect(new URL(`/settings?${query}`, req.url), 302);
}

// GET /api/settings/ticktick/callback —— 滴答授权回调
export async function GET(req: Request) {
  const url = new URL(req.url);
  const error = url.searchParams.get('error');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? '';

  if (error) return back(req, `ticktick=error&message=${encodeURIComponent(error)}`);
  if (!code) return back(req, 'ticktick=error&message=缺少授权码');

  const ctx = consumeState(state);
  if (!ctx) return back(req, 'ticktick=error&message=授权状态已过期，请重新发起');

  try {
    await exchangeCode(code, ctx.redirectUri);
    return back(req, 'ticktick=ok');
  } catch (err) {
    const message = err instanceof Error ? err.message : '授权失败';
    return back(req, `ticktick=error&message=${encodeURIComponent(message)}`);
  }
}
