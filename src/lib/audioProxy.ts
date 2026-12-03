import crypto from 'crypto';
import { getSigningSecret } from '@/lib/auth';

const TTL_SEC = 7200;   // B 站音频直链本身约 2 小时过期，签名与它对齐

/**
 * 给音频代理链接签名：B 站直链必须带 Referer，不能直接给音箱，
 * 所以由 auto-board 代理转发；签名防止链接被当成开放代理滥用。
 */
export function signAudioUrl(raw: string, ttlSec = TTL_SEC, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSec;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(`${raw}|${exp}`).digest('hex').slice(0, 32);
  const u = Buffer.from(raw, 'utf8').toString('base64url');
  return `u=${u}&exp=${exp}&sig=${sig}`;
}

/** 校验并还原出上游音频地址；非法或过期返回 null */
export function verifyAudioUrl(
  u: string | null,
  exp: string | null,
  sig: string | null,
  now = Date.now(),
): string | null {
  if (!u || !exp || !sig) return null;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum * 1000 < now) return null;

  let raw: string;
  try {
    raw = Buffer.from(u, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!/^https?:\/\//.test(raw)) return null;

  const expect = crypto.createHmac('sha256', getSigningSecret()).update(`${raw}|${expNum}`).digest('hex').slice(0, 32);
  if (expect.length !== sig.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(sig))) return null;
  } catch {
    return null;
  }
  return raw;
}
