import crypto from 'crypto';
import { getConfig } from '@/lib/config';
import { getSetting } from '@/lib/runtimeSettings';

const g = globalThis as { __abToken?: string };

/**
 * 启动时确定访问令牌并打进容器日志（用户复制到前端遮罩）。
 * 优先级：设置页保存的令牌 > BOARD_TOKEN 环境变量 > 每次启动随机。
 * 幂等：多次调用返回同一令牌。
 */
export function initToken(): string {
  if (!g.__abToken) {
    g.__abToken = getSetting('auth:board_token') || process.env.BOARD_TOKEN || crypto.randomBytes(16).toString('hex');
    console.log('========================================');
    console.log(`[auto-board] 访问令牌: ${g.__abToken}`);
    console.log('（从容器日志复制，粘贴到网页遮罩；也可在设置页修改）');
    console.log('========================================');
  }
  return g.__abToken;
}

/** 设置页修改令牌后立即生效（无需重启） */
export function setBoardToken(token: string): void {
  g.__abToken = token;
}

/**
 * API 认证门。返回 null = 放行；返回 Response = 拒绝（route 直接 return 它）。
 * - X-Auth-Token 必须与令牌一致（否则 401）
 * - 带 Origin 的请求，其 host 必须与请求 Host 一致（否则 403，防局域网恶意页面跨站调用）
 */
export function requireAuth(req: Request): Response | null {
  const token = g.__abToken;
  if (!token) return Response.json({ error: 'token 未初始化' }, { status: 500 });
  if (req.headers.get('x-auth-token') !== token) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.get('host')) {
        return Response.json({ error: 'forbidden' }, { status: 403 });
      }
    } catch {
      return Response.json({ error: 'forbidden' }, { status: 403 });
    }
  }
  return null;
}

/**
 * TV 大屏鉴权：与主看板令牌分离。
 * - 未配置 TV_TOKEN：放行（只读、局域网，由 HOST 绑定内网 IP 兜底）
 * - 配置后：接受 X-TV-Token 头或 ?token= 查询参数（电视浏览器可直接粘 URL）
 */
export function requireTvAuth(req: Request): Response | null {
  const expected = getConfig().tvToken;
  if (!expected) return null;
  const url = new URL(req.url);
  const got = req.headers.get('x-tv-token') ?? url.searchParams.get('token');
  if (got !== expected) return Response.json({ error: 'unauthorized' }, { status: 401 });
  return null;
}

/** 音频代理签名密钥：优先 TV_TOKEN，其次启动令牌，最后固定值 */
export function getSigningSecret(): string {
  return getConfig().tvToken || g.__abToken || process.env.BOARD_TOKEN || 'auto-board';
}
