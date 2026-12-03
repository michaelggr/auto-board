import crypto from 'crypto';
import { getDb } from '@/lib/db';
import { getSetting, saveSettings } from '@/lib/runtimeSettings';

// 滴答开放平台 OAuth（国内版 dida365；国际版需改域名，v1 只支持国内）
const AUTH_BASE = 'https://dida365.com/oauth/authorize';
const TOKEN_URL = 'https://dida365.com/oauth/token';
const SCOPES = 'tasks:read tasks:write';
const STATE_TTL = 10 * 60_000;

/** 回调地址：优先设置页配置的 public_base_url，否则按请求推断 */
export function buildRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/settings/ticktick/callback`;
}

export function buildAuthUrl(clientId: string, state: string, redirectUri: string): string {
  const qs = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    scope: SCOPES,
    redirect_uri: redirectUri,
    state,
  });
  return `${AUTH_BASE}?${qs.toString()}`;
}

/** state 一次性存 kv，10 分钟过期；callback 校验后立即删除，防重放 */
export function createState(redirectUri: string): string {
  const state = crypto.randomBytes(16).toString('hex');
  saveSettings(getDb(), {
    'ticktick:oauth_state': JSON.stringify({ state, redirectUri, exp: Date.now() + STATE_TTL }),
  });
  return state;
}

export function consumeState(state: string): { redirectUri: string } | null {
  const raw = getSetting('ticktick:oauth_state');
  if (!raw) return null;
  saveSettings(getDb(), { 'ticktick:oauth_state': null });   // 先删再校验，天然防重放
  let parsed: { state: string; redirectUri: string; exp: number };
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (parsed.state !== state || parsed.exp < Date.now()) return null;
  return { redirectUri: parsed.redirectUri };
}

export async function exchangeCode(code: string, redirectUri: string): Promise<void> {
  const clientId = getSetting('ticktick:client_id');
  const clientSecret = getSetting('ticktick:client_secret');
  if (!clientId || !clientSecret) throw new Error('请先填写滴答 Client ID 和 Client Secret');

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!res.ok || !data?.access_token) {
    throw new Error(`滴答换取令牌失败：${data?.error_description ?? data?.error ?? res.status}`);
  }
  saveSettings(getDb(), {
    'ticktick:access_token': String(data.access_token),
    'ticktick:expires_at': data.expires_in ? String(Date.now() + Number(data.expires_in) * 1000) : null,
    'ticktick:refresh_token': data.refresh_token ? String(data.refresh_token) : null,
  });
}

export function disconnectTickTick(): void {
  saveSettings(getDb(), {
    'ticktick:access_token': null,
    'ticktick:refresh_token': null,
    'ticktick:expires_at': null,
    'ticktick:oauth_state': null,
  });
}

export function getTickTickStatus(): { configured: boolean; clientConfigured: boolean; expiresAt: number | null } {
  const token = getSetting('ticktick:access_token');
  const exp = getSetting('ticktick:expires_at');
  return {
    configured: Boolean(token),
    clientConfigured: Boolean(getSetting('ticktick:client_id') && getSetting('ticktick:client_secret')),
    expiresAt: exp ? Number(exp) : null,
  };
}
