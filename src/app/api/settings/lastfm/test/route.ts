import { requireAuth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getSetting } from '@/lib/runtimeSettings';

export const dynamic = 'force-dynamic';

// POST /api/settings/lastfm/test —— 支持「先测后存」：优先用请求里的值，其次用已保存的
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: { apiKey?: string; user?: string } = {};
  try { body = await req.json(); } catch { /* 使用已保存配置 */ }

  const cfg = getConfig();
  const apiKey = body.apiKey?.trim() || getSetting('lastfm:api_key') || cfg.lastfmApiKey;
  const user = body.user?.trim() || getSetting('lastfm:user') || cfg.lastfmUser;
  if (!apiKey || !user) {
    return Response.json({ error: '请填写 API Key 和用户名' }, { status: 400 });
  }

  const qs = new URLSearchParams({
    method: 'user.getinfo',
    user,
    api_key: apiKey,
    format: 'json',
  });
  try {
    const res = await fetch(`${cfg.lastfmBaseUrl}?${qs}`, { signal: AbortSignal.timeout(10_000) });
    const data = await res.json().catch(() => null) as {
      user?: { name?: string; playcount?: string };
      message?: string;
      error?: number;
    } | null;
    if (!res.ok || !data?.user) {
      return Response.json(
        { error: data?.message ?? `Last.fm 返回 ${res.status}` },
        { status: 502 },
      );
    }
    return Response.json({
      ok: true,
      user: data.user.name ?? user,
      playcount: Number(data.user.playcount ?? 0),
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '连接 Last.fm 失败' },
      { status: 502 },
    );
  }
}
