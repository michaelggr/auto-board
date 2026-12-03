import fs from 'node:fs';
import { getAutoLoginState } from '@/collector/geek/autologin';
import { getGeekSession } from '@/collector/geek/session';
import { requireAuth } from '@/lib/auth';
import { getConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

// GET /api/settings/mijia/status —— 授权文件与极客会话状态
export async function GET(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const cfg = getConfig();
  const session = getGeekSession();
  let configured = false;
  try { configured = fs.existsSync(cfg.mijiaAuthFile); } catch { /* 路径异常按未授权处理 */ }

  return Response.json({
    configured,
    authFile: cfg.mijiaAuthFile,
    gatewayDid: cfg.mijiaGatewayDid,
    gatewayUrl: cfg.gatewayUrl ?? null,
    geek: { status: session.status, lastError: session.lastError ?? null },
    autoLogin: getAutoLoginState(),
  });
}
