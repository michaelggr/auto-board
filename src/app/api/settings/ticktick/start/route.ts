import { requireAuth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';
import { getSetting, saveSettings } from '@/lib/runtimeSettings';
import { buildAuthUrl, buildRedirectUri, createState } from '@/lib/ticktickOAuth';

export const dynamic = 'force-dynamic';

/** 回调地址的 origin：优先设置页的 public_base_url，否则按请求头推断 */
function requestOrigin(req: Request): string {
  const cfg = getConfig();
  if (cfg.publicBaseUrl) return cfg.publicBaseUrl.replace(/\/$/, '');
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

// POST /api/settings/ticktick/start —— 保存 Client ID/Secret 并返回授权跳转地址
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: { clientId?: string; clientSecret?: string } = {};
  try { body = await req.json(); } catch { /* 允许空 body，使用已保存的应用信息 */ }

  const patch: Record<string, string | null> = {};
  if (body.clientId) patch['ticktick:client_id'] = body.clientId.trim();
  if (body.clientSecret) patch['ticktick:client_secret'] = body.clientSecret.trim();
  if (Object.keys(patch).length) saveSettings(getDb(), patch);

  const clientId = getSetting('ticktick:client_id');
  if (!clientId) {
    return Response.json({ error: '请先填写滴答应用的 Client ID' }, { status: 400 });
  }

  const redirectUri = buildRedirectUri(requestOrigin(req));
  const state = createState(redirectUri);
  return Response.json({ authUrl: buildAuthUrl(clientId, state, redirectUri), redirectUri });
}
