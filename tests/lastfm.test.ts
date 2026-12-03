import { describe, it, expect } from 'vitest';
import { parseRecentTracks, choosePick, type RecentTrack } from '@/lib/lastfm';

describe('parseRecentTracks', () => {
  it('解析艺术家、专辑、封面与正在播放标记', () => {
    const tracks = parseRecentTracks({
      recenttracks: {
        track: [
          {
            artist: { '#text': 'Radiohead' },
            name: 'Creep',
            album: { '#text': 'Pablo Honey' },
            image: [{ size: 'small', '#text': 'small.jpg' }, { size: 'large', '#text': 'large.jpg' }],
            date: { uts: '1796000000' },
            '@attr': { nowplaying: 'true' },
          },
        ],
      },
    });

    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      artist: 'Radiohead',
      title: 'Creep',
      album: 'Pablo Honey',
      image: 'large.jpg',
      nowPlaying: true,
    });
    expect(tracks[0].playedAt).toBe(1796000000000);
  });

  it('过滤空艺术家或空曲名', () => {
    const tracks = parseRecentTracks({
      recenttracks: { track: [{ artist: { '#text': '  ' }, name: 'x' }, { artist: { '#text': 'A' }, name: '' }] },
    });
    expect(tracks).toEqual([]);
  });

  it('响应结构异常时返回空数组，不抛错', () => {
    expect(parseRecentTracks(null)).toEqual([]);
    expect(parseRecentTracks({ recenttracks: {} })).toEqual([]);
  });
});

describe('choosePick', () => {
  const recent: RecentTrack[] = [
    { artist: 'Radiohead', title: 'Creep', nowPlaying: false },
    { artist: 'Radiohead', title: 'Karma Police', nowPlaying: false },
    { artist: 'Portishead', title: 'Roads', nowPlaying: false },
  ];

  it('从相似艺术家的热门曲目里挑最近没听过的', () => {
    const pick = choosePick(
      recent,
      [{ name: 'Portishead', match: 0.9 }, { name: 'Radiohead', match: 0.8 }],
      { Portishead: [{ name: 'Roads' }, { name: 'Glory Box' }] },
    );

    expect(pick).toMatchObject({ artist: 'Portishead', title: 'Glory Box' });
    expect(pick?.reason).toContain('Radiohead');
  });

  it('相似艺术家全部听过时返回 null', () => {
    const pick = choosePick(
      recent,
      [{ name: 'Portishead', match: 0.9 }],
      { Portishead: [{ name: 'Roads' }] },
    );
    expect(pick).toBeNull();
  });

  it('跳过与种子相同的艺术家', () => {
    const pick = choosePick(
      recent,
      [{ name: 'Radiohead', match: 0.95 }],
      { Radiohead: [{ name: 'Lucky' }] },
    );
    expect(pick).toBeNull();
  });

  it('没有听歌记录时返回 null', () => {
    expect(choosePick([], [{ name: 'A', match: 1 }], { A: [{ name: 'B' }] })).toBeNull();
  });
});
