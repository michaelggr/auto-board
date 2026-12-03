import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  parseSongs,
  pickLocalSong,
  buildStreamUrl,
  findLocalTrack,
  findArtistFallback,
} from '@/lib/navidrome';

describe('parseSongs', () => {
  it('映射 Subsonic 字段并过滤缺失项', () => {
    const songs = parseSongs([
      { id: '1', title: 'Creep', artist: 'Radiohead', album: 'Pablo Honey', suffix: 'flac' },
      { id: '', title: 'x', artist: 'y' },
      { id: '2', title: '', artist: 'y' },
    ]);
    expect(songs).toEqual([
      { id: '1', title: 'Creep', artist: 'Radiohead', album: 'Pablo Honey', suffix: 'flac' },
    ]);
  });

  it('非数组返回空数组', () => {
    expect(parseSongs(undefined)).toEqual([]);
  });
});

describe('pickLocalSong', () => {
  const songs = [
    { id: 'a', title: 'Creep (Live)', artist: 'Radiohead' },
    { id: 'b', title: 'Creep', artist: 'Radiohead' },
    { id: 'c', title: 'Creep', artist: 'Some Cover' },
  ];

  it('原版优先于 Live 版本', () => {
    expect(pickLocalSong(songs, 'Radiohead', 'Creep')?.id).toBe('b');
  });

  it('没有匹配时返回 null', () => {
    expect(pickLocalSong(songs, 'Adele', 'Hello')).toBeNull();
  });
});

describe('Navidrome 播放链路', () => {
  const saved = process.env;

  afterEach(() => {
    process.env = saved;
    vi.unstubAllGlobals();
  });

  function configure() {
    process.env = {
      ...saved,
      NAVIDROME_URL: 'http://nav.local:4533',
      NAVIDROME_USER: 'demo',
      NAVIDROME_PASSWORD: 'secret',
      NAVIDROME_FORMAT: 'mp3',
    };
  }

  it('stream 地址带 token 认证与转码格式，且不暴露明文密码', () => {
    configure();
    const url = buildStreamUrl('song-1');
    expect(url).toContain('http://nav.local:4533/rest/stream.view');
    expect(url).toContain('id=song-1');
    expect(url).toContain('format=mp3');
    expect(url).toContain('u=demo');
    expect(url).toMatch(/[?&]t=[0-9a-f]{32}/);   // md5 token
    expect(url).toMatch(/[?&]s=[0-9a-f]+/);      // 随机 salt
    expect(url).not.toContain('secret');         // 不能出现明文密码
  });

  it('本地库命中推荐曲目时返回 local', async () => {
    configure();
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({
        'subsonic-response': {
          status: 'ok',
          searchResult3: { song: [{ id: '1', title: 'Glory Box', artist: 'Portishead', suffix: 'flac' }] },
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const track = await findLocalTrack('Portishead', 'Glory Box');

    expect(track?.source).toBe('local');
    expect(track?.song.id).toBe('1');
    expect(track?.streamUrl).toContain('/rest/stream.view');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/rest/search3.view');
  });

  it('本地没有时换同艺术家，排除同名曲目', async () => {
    configure();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        'subsonic-response': {
          status: 'ok',
          topSongs: {
            song: [
              { id: 'same', title: 'Glory Box', artist: 'Portishead' },
              { id: 'other', title: 'Roads', artist: 'Portishead' },
            ],
          },
        },
      }),
    })));

    const track = await findArtistFallback('Portishead', 'Glory Box');

    expect(track?.source).toBe('artist');
    expect(track?.song.id).toBe('other');
  });
});
