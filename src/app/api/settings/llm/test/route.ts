import { requireAuth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getSetting } from '@/lib/runtimeSettings';

export const dynamic = 'force-dynamic';

// POST /api/settings/llm/test —— 保存前测一次连通性（OpenAI 兼容 /chat/completions）
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: { baseUrl?: string; apiKey?: string; model?: string } = {};
  try { body = await req.json(); } catch { /* 使用已保存配置 */ }

  const cfg = getConfig();
  const baseUrl = body.baseUrl?.trim() || getSetting('llm:base_url') || cfg.llmBaseUrl;
  const apiKey = body.apiKey?.trim() || getSetting('llm:api_key') || cfg.llmApiKey;
  const model = body.model?.trim() || getSetting('llm:model') || cfg.llmModel;

  if (!baseUrl || !apiKey || !model) {
    return Response.json({ error: '请先填写接口地址、API Key 和模型名称' }, { status: 400 });
  }

  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: '回复 ok' }],
        max_tokens: 8,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();

    if (!res.ok) {
      // 按状态码给出可操作的提示，同时附上服务端原文便于排查
      const hint = res.status === 401 || res.status === 403
        ? 'API Key 无效或无权限'
        : res.status === 404
          ? '接口地址不对（一般填到 /v1 结尾，不要带 /chat/completions）'
          : res.status === 429
            ? '请求过于频繁或额度不足'
            : `接口返回 ${res.status}`;
      return Response.json({ error: `${hint}：${text.slice(0, 200)}` }, { status: 502 });
    }

    let data: {
      model?: string;
      choices?: { message?: { content?: string } }[];
    } | null = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
    if (!data?.choices?.[0]?.message) {
      return Response.json({ error: '接口连通，但返回结构不是 OpenAI 兼容格式（检查模型名称）' }, { status: 502 });
    }
    return Response.json({
      ok: true,
      model: data.model ?? model,
      latencyMs: Date.now() - started,
    });
  } catch (err) {
    const msg = err instanceof Error
      ? (err.name === 'TimeoutError' ? '请求超时（20 秒）' : err.message)
      : '连接失败';
    return Response.json({ error: msg }, { status: 502 });
  }
}
