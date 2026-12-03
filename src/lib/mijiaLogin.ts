import { execFile } from 'node:child_process';
import path from 'node:path';
import QRCode from 'qrcode';

export type MijiaAction = 'start' | 'complete' | 'status' | 'logout';

export interface MijiaResult {
  authenticated?: boolean;
  status?: string;
  qrUrl?: string;
  loginUrl?: string;
  expiresAt?: string;
  reused?: boolean;
}

/**
 * 调用 scripts/mijia-auth.mjs（ESM 子进程）。
 * complete 会阻塞到扫码完成或超时，所以超时时间比 start 长。
 */
export function runMijiaCli(
  action: MijiaAction,
  opts: { restart?: boolean; waitMs?: number } = {},
): Promise<MijiaResult> {
  const script = path.join(process.cwd(), 'scripts', 'mijia-auth.mjs');
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [script, action],
      {
        timeout: action === 'complete' ? 30_000 : 25_000,
        maxBuffer: 64 * 1024,
        env: {
          ...process.env,
          MIJIA_RESTART: opts.restart ? '1' : '0',
          MIJIA_WAIT_MS: String(opts.waitMs ?? 8000),
        },
      },
      (err, stdout, stderr) => {
        if (err) { reject(new Error(String(stderr || err.message).slice(0, 300))); return; }
        try { resolve(JSON.parse(stdout.trim()) as MijiaResult); }
        catch { reject(new Error('授权脚本返回格式错误')); }
      },
    );
  });
}

/** 二维码内容 → data URL，供设置页 <img> 直接展示 */
export function qrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, { width: 280, margin: 1 });
}
