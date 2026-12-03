import fs from 'node:fs';
import { requireAuth, setBoardToken } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';
import { getSetting, saveSettings } from '@/lib/runtimeSettings';
import { getTickTickStatus } from '@/lib/ticktickOAuth';
import { isLlmConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

// GET /api/settings —— 只返回「是否已配置」和非敏感展示，密钥永不出现在响应里
export async function GET(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const cfg = getConfig();
  let mijiaConfigured = false;
  try { mijiaConfigured = fs.existsSync(cfg.mijiaAuthFile); } catch { /* 视为未授权 */ }

  return Response.json({
    mijia: { configured: mijiaConfigured, authFile: cfg.mijiaAuthFile },
    ticktick: getTickTickStatus(),
    navidrome: {
      configured: Boolean(cfg.navidromeUrl && cfg.navidromeUser && cfg.navidromePassword),
      url: cfg.navidromeUrl ?? null,
      user: cfg.navidromeUser ?? null,
    },
    play: {
      speakerEntity: cfg.tvSpeakerEntity ?? null,
      speakerService: cfg.tvSpeakerService,
      publicBaseUrl: cfg.publicBaseUrl ?? null,
    },
    auth: {
      boardTokenCustomized: Boolean(getSetting('auth:board_token')),
      tvTokenConfigured: Boolean(cfg.tvToken),
    },
    ha: {
      // direct=true 表示已改用显式地址+长期令牌直连；否则走 Supervisor 注入
      direct: Boolean(getSetting('ha:url') && getSetting('ha:token')),
      url: getSetting('ha:url') ?? null,
    },
    llm: {
      enabled: cfg.llmEnabled,
      configured: isLlmConfigured(),
      baseUrl: cfg.llmBaseUrl ?? null,
      model: cfg.llmModel ?? null,
    },
  });
}

interface SettingsBody {
  navidrome?: { url?: string | null; user?: string | null; password?: string | null };
  play?: { speakerEntity?: string | null; speakerService?: string | null; publicBaseUrl?: string | null };
  boardToken?: string | null;
  tvToken?: string | null;
  ha?: { url?: string | null; token?: string | null };
  llm?: { enabled?: boolean; baseUrl?: string | null; apiKey?: string | null; model?: string | null };
}

/**
 * 字段语义：undefined = 前端没提供，保持原值；null/空白 = 显式清除。
 * 这样「留空沿用已保存密钥」才不会误删已有配置。
 */
const field = (v: unknown): string | null | undefined =>
  v === undefined ? undefined : (typeof v === 'string' && v.trim() ? v.trim() : null);

function putField(patch: Record<string, string | null>, key: string, value: unknown): void {
  const parsed = field(value);
  if (parsed !== undefined) patch[key] = parsed;
}

// PUT /api/settings —— 保存设置；未提供的字段保持不变
export async function PUT(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: SettingsBody;
  try { body = await req.json() as SettingsBody; }
  catch { return Response.json({ error: '请求体不是合法 JSON' }, { status: 400 }); }

  const patch: Record<string, string | null> = {};
  if (body.navidrome) {
    putField(patch, 'navidrome:url', body.navidrome.url);
    putField(patch, 'navidrome:user', body.navidrome.user);
    putField(patch, 'navidrome:password', body.navidrome.password);
  }
  if (body.play) {
    putField(patch, 'play:speaker_entity', body.play.speakerEntity);
    putField(patch, 'play:speaker_service', body.play.speakerService);
    putField(patch, 'play:public_base_url', body.play.publicBaseUrl);
  }
  if (body.tvToken !== undefined) putField(patch, 'auth:tv_token', body.tvToken);
  if (body.ha) {
    putField(patch, 'ha:url', body.ha.url);
    putField(patch, 'ha:token', body.ha.token);
  }
  if (body.llm) {
    if (body.llm.enabled !== undefined) patch['llm:enabled'] = body.llm.enabled ? '1' : '0';
    putField(patch, 'llm:base_url', body.llm.baseUrl);
    putField(patch, 'llm:api_key', body.llm.apiKey);
    putField(patch, 'llm:model', body.llm.model);
  }

  // 主看板令牌：仅当传入非空字符串时轮转，避免误清空导致锁死
  const nextBoardToken = field(body.boardToken);
  if (nextBoardToken) patch['auth:board_token'] = nextBoardToken;

  saveSettings(getDb(), patch);
  if (nextBoardToken) setBoardToken(nextBoardToken);   // 立即生效；新令牌仅在本次响应回传

  return Response.json({ ok: true, ...(nextBoardToken ? { boardToken: nextBoardToken } : {}) });
}
