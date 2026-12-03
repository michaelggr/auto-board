import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/bilibili', () => ({ BILI_UA: 'test-ua' }));
vi.mock('@/lib/navidrome', () => ({
  isNavidromeConfigured: () => true,
  randomLocalSong: async () => ({ id: 's1', title: '本地随机歌', artist: '本地歌手' }),
}));

import { fetchDailyMusic, parseRanking, pickDailyTrack } from '@/lib/music';

const g = globalThis as { __abMusicRank?: unknown };

beforeEach(() => {
  delete g.__abMusicRank;   // 清排行榜缓存，避免测试间相互影响
  vi.unstubAllGlobals();
});

describe('B 站音乐排行榜', () => {
  it('解析榜单并过滤 60 秒以下的短视频', () => {
    const tracks = parseRanking({
      data: {
        list: [
          { bvid: 'BV1', title: '夜曲', owner: { name: 'UP主' }, pic: 'http://i0.hdslb.com/a.jpg', duration: 269, stat: { view: 1234 } },
          { bvid: 'BV2', title: '15 秒片段', owner: { name: 'x' }, pic: '', duration: 15, stat: { view: 1 } },
          { title: '缺 bvid 的条目' },
        ],
      },
    });
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ bvid: 'BV1', artist: 'UP主', play: 1234 });
    expect(tracks[0].cover).toBe('https://i0.hdslb.com/a.jpg');  // http 统一升级为 https
  });

  it('空响应安全返回', () => {
    expect(parseRanking({})).toEqual([]);
    expect(parseRanking(null)).toEqual([]);
  });

  it('同一天选同一首', () => {
    const tracks = Array.from({ length: 20 }, (_, i) => ({
      bvid: `BV${i}`, title: `歌${i}`, artist: 'a', duration: 200, play: 0,
    }));
    const first = pickDailyTrack(tracks, '2026-12-03');
    const second = pickDailyTrack(tracks, '2026-12-03');
    expect(first?.track.bvid).toBe(second?.track.bvid);
    expect(first?.rank).toBeGreaterThanOrEqual(1);
    expect(pickDailyTrack([], '2026-12-03')).toBeNull();
  });
});

describe('每日推荐歌', () => {
  it('B 站榜单可用时优先返回排行榜曲目', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        code: 0,
        data: { list: [{ bvid: 'BV9', title: '晴天', owner: { name: '周同学' }, pic: 'https://i0.hdslb.com/b.jpg', duration: 269, stat: { view: 9 } }] },
      }),
    })));
    const data = await fetchDailyMusic(Date.now());
    expect(data.source).toBe('bilibili');
    expect(data.pick).toMatchObject({ title: '晴天', artist: '周同学', bvid: 'BV9' });
  });

  it('B 站不可用时回退本地音乐库随机', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const data = await fetchDailyMusic(Date.now());
    expect(data.source).toBe('local');
    expect(data.pick?.title).toBe('本地随机歌');
  });
});
