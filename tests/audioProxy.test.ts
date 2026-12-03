import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { signAudioUrl, verifyAudioUrl } from '@/lib/audioProxy';

describe('音频代理签名', () => {
  const saved = process.env.TV_TOKEN;

  beforeEach(() => {
    process.env.TV_TOKEN = 'test-tv-token';
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.TV_TOKEN;
    else process.env.TV_TOKEN = saved;
  });

  const raw = 'https://cn.example.bilivideo.com/audio.m4s?e=abc&deadline=123';

  function parse(qs: string) {
    const p = new URLSearchParams(qs);
    return { u: p.get('u'), exp: p.get('exp'), sig: p.get('sig') };
  }

  it('签名后可校验还原原始地址', () => {
    const { u, exp, sig } = parse(signAudioUrl(raw));
    expect(verifyAudioUrl(u, exp, sig)).toBe(raw);
  });

  it('过期链接返回 null', () => {
    const { u, exp, sig } = parse(signAudioUrl(raw, 60, Date.now() - 120_000));
    expect(verifyAudioUrl(u, exp, sig)).toBeNull();
  });

  it('篡改签名返回 null', () => {
    const { u, exp } = parse(signAudioUrl(raw));
    expect(verifyAudioUrl(u, exp, '0'.repeat(32))).toBeNull();
  });

  it('缺少参数或非法地址返回 null', () => {
    expect(verifyAudioUrl(null, null, null)).toBeNull();
    const badU = Buffer.from('file:///etc/passwd').toString('base64url');
    expect(verifyAudioUrl(badU, '9999999999', 'x')).toBeNull();
  });
});
