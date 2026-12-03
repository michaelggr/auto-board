import { describe, it, expect } from 'vitest';
import { pickBestVideo, signedQuery, type BiliVideo } from '@/lib/bilibili';

function video(over: Partial<BiliVideo>): BiliVideo {
  return { bvid: 'bv', title: '', duration: 240, author: 'up', play: 1000, ...over };
}

describe('signedQuery', () => {
  it('参数按字典序排序并附带 wts 与 w_rid', () => {
    const q = signedQuery({ search_type: 'video', keyword: '晴天' }, 'mixin', 1700000000);
    const [first, second] = q.split('&');
    expect(first.startsWith('keyword=')).toBe(true);
    expect(second.startsWith('search_type=')).toBe(true);
    expect(q).toContain('wts=1700000000');
    expect(q).toMatch(/w_rid=[0-9a-f]{32}/);
  });

  it('过滤 B 站签名规范里不允许的字符', () => {
    const q = signedQuery({ keyword: "a!'()*b" }, 'mixin', 1);
    expect(q.startsWith('keyword=ab&')).toBe(true);
  });
});

describe('pickBestVideo', () => {
  const videos: BiliVideo[] = [
    video({ bvid: 'good', title: '【无损音质】晴天 - 周杰伦', play: 1_000_000 }),
    video({ bvid: 'cover', title: '晴天 翻唱 cover', play: 5_000_000 }),
    video({ bvid: 'tutorial', title: '晴天 吉他教程', play: 100 }),
    video({ bvid: 'short', title: '晴天 15秒片段', duration: 15, play: 999_999 }),
    video({ bvid: 'other', title: '七里香 - 周杰伦', play: 9_999_999 }),
  ];

  it('优先原生高质量版本，不选翻唱/教程/片段', () => {
    expect(pickBestVideo(videos, '周杰伦', '晴天')?.bvid).toBe('good');
  });

  it('标题不含曲名的不参与匹配', () => {
    expect(pickBestVideo(videos, '周杰伦', '稻香')).toBeNull();
  });

  it('空列表或空曲名返回 null', () => {
    expect(pickBestVideo([], 'A', 'B')).toBeNull();
    expect(pickBestVideo(videos, '周杰伦', '')).toBeNull();
  });
});
