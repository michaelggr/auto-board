import { verifyAudioUrl } from '@/lib/audioProxy';
import { BILI_UA } from '@/lib/bilibili';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tv/audio —— B 站音频代理。
 * 上游 CDN 校验 Referer，音箱直接请求会 403，所以由这里补上 Referer 并透传 Range。
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const target = verifyAudioUrl(
    url.searchParams.get('u'),
    url.searchParams.get('exp'),
    url.searchParams.get('sig'),
  );
  if (!target) return new Response('forbidden', { status: 403 });

  const range = req.headers.get('range');
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers: {
        'user-agent': BILI_UA,
        referer: 'https://www.bilibili.com',
        ...(range ? { range } : {}),
      },
    });
  } catch {
    return new Response('upstream unreachable', { status: 502 });
  }
  if (!upstream.ok && upstream.status !== 206) {
    return new Response(`upstream ${upstream.status}`, { status: 502 });
  }

  const headers = new Headers();
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  // 上游可能是 video/mp4 或 application/octet-stream；内容是纯音频 fMP4，统一标成 audio/mp4 便于音箱识别
  const contentType = headers.get('content-type') ?? '';
  if (!contentType.startsWith('audio/')) headers.set('content-type', 'audio/mp4');
  headers.set('cache-control', 'no-store');

  return new Response(upstream.body, { status: upstream.status, headers });
}
