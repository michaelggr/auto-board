import { describe, it, expect, afterEach, vi } from 'vitest';
import { pickBestMatch, playOnSpeaker } from '@/lib/player';

describe('pickBestMatch', () => {
  it('优先选曲名与艺术家都匹配的原曲', () => {
    const preview = pickBestMatch(
      [
        { trackName: 'Creep', artistName: 'Some Cover Band', previewUrl: 'cover' },
        { trackName: 'Creep (Acoustic)', artistName: 'Radiohead', previewUrl: 'acoustic' },
        { trackName: 'Creep', artistName: 'Radiohead', previewUrl: 'original' },
      ],
      'Radiohead',
      'Creep',
    );
    expect(preview?.url).toBe('original');
  });

  it('跳过没有 previewUrl 的结果', () => {
    const preview = pickBestMatch(
      [
        { trackName: 'Creep', artistName: 'Radiohead' },
        { trackName: 'Creep', artistName: 'Radiohead', previewUrl: 'ok' },
      ],
      'Radiohead',
      'Creep',
    );
    expect(preview?.url).toBe('ok');
  });

  it('完全无关的结果不会被选中', () => {
    const preview = pickBestMatch(
      [{ trackName: 'Yesterday', artistName: 'The Beatles', previewUrl: 'x' }],
      'Radiohead',
      'Creep',
    );
    expect(preview).toBeNull();
  });

  it('空结果返回 null', () => {
    expect(pickBestMatch([], 'A', 'B')).toBeNull();
  });
});

describe('playOnSpeaker', () => {
  const saved = process.env;

  afterEach(() => {
    process.env = saved;
    vi.unstubAllGlobals();
  });

  it('play_media 服务使用 media_content_id 推流', async () => {
    process.env = {
      ...saved,
      HA_URL: 'http://ha.local',
      HA_TOKEN: 't',
      TV_SPEAKER_ENTITY: 'media_player.xiaoai',
      TV_SPEAKER_SERVICE: 'media_player.play_media',
    };
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push([url, init]);
      return { ok: true, text: async () => '' };
    }));

    const r = await playOnSpeaker('https://audio.example/preview.m4a');

    expect(r.ok).toBe(true);
    expect(calls[0][0]).toBe('http://ha.local/api/services/media_player/play_media');
    expect(JSON.parse(calls[0][1].body)).toMatchObject({
      entity_id: 'media_player.xiaoai',
      media_content_id: 'https://audio.example/preview.m4a',
      media_content_type: 'music',
    });
  });

  it('小爱 play_url 服务改用 url 参数', async () => {
    process.env = {
      ...saved,
      HA_URL: 'http://ha.local',
      HA_TOKEN: 't',
      TV_SPEAKER_ENTITY: 'media_player.xiaoai',
      TV_SPEAKER_SERVICE: 'xiaomi_miot.play_url',
    };
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push([url, init]);
      return { ok: true, text: async () => '' };
    }));

    await playOnSpeaker('https://audio.example/preview.m4a');

    expect(calls[0][0]).toBe('http://ha.local/api/services/xiaomi_miot/play_url');
    expect(JSON.parse(calls[0][1].body)).toMatchObject({
      entity_id: 'media_player.xiaoai',
      url: 'https://audio.example/preview.m4a',
    });
  });

  it('未配置音箱实体时不发请求', async () => {
    process.env = { ...saved, HA_URL: 'http://ha.local', HA_TOKEN: 't' };
    delete process.env.TV_SPEAKER_ENTITY;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const r = await playOnSpeaker('https://audio.example/preview.m4a');

    expect(r.ok).toBe(false);
    expect(r.error).toContain('TV_SPEAKER_ENTITY');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
