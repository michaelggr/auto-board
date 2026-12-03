import { requireAuth } from '@/lib/auth';
import { runMijiaCli } from '@/lib/mijiaLogin';

export const dynamic = 'force-dynamic';

// 同一时间只允许一个等待任务，避免前端并发轮询把子进程堆起来
const g = globalThis as { __abMijiaBusy?: boolean };

// POST /api/settings/mijia/complete —— 单次等待扫码结果（前端串行重试）
export async function POST(req: Request) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let waitMs = 8000;
  try {
    const body = await req.json();
    if (typeof body?.waitMs === 'number') {
      waitMs = Math.min(20_000, Math.max(2_000, body.waitMs));
    }
  } catch { /* 使用默认等待时长 */ }

  if (g.__abMijiaBusy) {
    return Response.json({ authenticated: false, status: 'pending', busy: true });
  }
  g.__abMijiaBusy = true;
  try {
    const result = await runMijiaCli('complete', { waitMs });
    if (result.authenticated) {
      // 授权文件已由 xgg-core 写入；异步触发极客会话重连，不阻塞本次响应
      void import('@/collector/geek/autologin')
        .then(({ triggerGeekRelogin }) => triggerGeekRelogin())
        .catch(() => undefined);
      return Response.json({ authenticated: true });
    }
    return Response.json({
      authenticated: false,
      status: 'pending',
      expiresAt: result.expiresAt ?? null,
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : '等待扫码失败' },
      { status: 502 },
    );
  } finally {
    g.__abMijiaBusy = false;
  }
}
