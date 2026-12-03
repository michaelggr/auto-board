import crypto from 'crypto';
import { requireAuth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getSetting } from '@/lib/runtimeSettings';

export const dynamic = 'force-dynamic';

// POST /api/settings/navidrome/test —— Subsonic ping，支持先测后存
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: { url?: string; user?: string; password?: string } = {};
  try { body = await req.json(); } catch { /* 使用已保存配置 */ }

  const cfg = getConfig();
  const url = body.url?.trim() || getSetting('navidrome:url') || cfg.navidromeUrl;
  const user = body.user?.trim() || getSetting('navidrome:user') || cfg.navidromeUser;
  const password = body.password || getSetting('navidrome:password') || cfg.navidromePassword;
  if (!url || !user || !password) {
    return Response.json({ error: '请填写地址、用户名和密码' }, { status: 400 });
  }

  // Subsonic 认证：t = md5(password + salt)
  const salt = crypto.randomBytes(8).toString('hex');
  const token = crypto.createHash('md5').update(`${password}${salt}`).digest('hex');
  const qs = new URLSearchParams({
    u: user,
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'auto-board',
    f: 'json',
  });
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/ping.view?${qs}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => null) as {
      'subsonic-response'?: { status?: string; version?: string; error?: { message?: string } };
    } | null;
    const sub = data?.['subsonic-response'];
    if (!res.ok || !sub || sub.status === 'failed') {
      return Response.json(
        { error: sub?.error?.message ?? `Navidrome 返回 ${res.status}` },
        { status: 502 },
      );
    }
    return Response.json({ ok: true, version: sub.version ?? null });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '连接 Navidrome 失败' },
      { status: 502 },
    );
  }
}
