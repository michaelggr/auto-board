import { BILI_UA } from '@/lib/bilibili';
import { isNavidromeConfigured, randomLocalSong } from '@/lib/navidrome';
import { localDateKey } from '@/lib/time';

export interface RankTrack {
  bvid: string;
  title: string;
  artist: string;
  cover?: string;
  duration: number;
  play: number;
}

export interface MusicPick {
  artist: string;
  title: string;
  reason: string;
  image?: string;
  /** B 站视频 ID：播放时直接解析音频，避免再用标题搜索 */
  bvid?: string;
}

export interface MusicData {
  ok: boolean;
  error?: string;
  source: 'bilibili' | 'local' | null;
  /** 排行榜前几首，给 skill 的 AI 作为候选参考 */
  candidates: RankTrack[];
  pick: MusicPick | null;
}

const RANK_URL = 'https://api.bilibili.com/x/web-interface/ranking/v2?rid=3&type=all';
const RANK_TTL = 30 * 60_000;   // 排行榜半小时缓存，电视刷新不会反复打接口
const g = globalThis as { __abMusicRank?: { at: number; tracks: RankTrack[] } };

/** 解析排行榜响应（纯函数，便于单测）；过滤 60 秒以下的短视频片段 */
export function parseRanking(json: any): RankTrack[] {
  const list = Array.isArray(json?.data?.list) ? json.data.list : [];
  return list
    .filter((v: any) => v?.bvid && v?.title)
    .map((v: any): RankTrack => ({
      bvid: String(v.bvid),
      title: String(v.title).trim(),
      artist: String(v.owner?.name ?? '').trim() || 'B 站音乐',
      cover: typeof v.pic === 'string' ? v.pic.replace(/^http:/, 'https:') : undefined,
      duration: Number(v.duration ?? 0),
      play: Number(v.stat?.view ?? 0),
    }))
    .filter((t: RankTrack) => t.duration >= 60);
}

export async function fetchMusicRanking(): Promise<RankTrack[]> {
  const cached = g.__abMusicRank;
  if (cached && Date.now() - cached.at < RANK_TTL) return cached.tracks;
  const res = await fetch(RANK_URL, {
    headers: { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`B 站排行榜 → ${res.status}`);
  const json = await res.json();
  if (json?.code !== 0) throw new Error(`B 站排行榜：${json?.message ?? json?.code}`);
  const tracks = parseRanking(json);
  g.__abMusicRank = { at: Date.now(), tracks };
  return tracks;
}

/** 按日期确定性挑一首：同一天多次刷新不换歌，换天自动换 */
export function pickDailyTrack(
  tracks: RankTrack[],
  dateKey: string,
): { track: RankTrack; rank: number } | null {
  if (!tracks.length) return null;
  let hash = 7;
  for (const ch of dateKey) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const rank = hash % tracks.length;
  return { track: tracks[rank], rank: rank + 1 };
}

/** B 站排行榜优先；不可用时从极空间音乐库随机取一首 */
export async function fetchDailyMusic(now = Date.now()): Promise<MusicData> {
  let error: string | undefined;

  // 1) B 站音乐排行榜（每日一首）
  try {
    const tracks = await fetchMusicRanking();
    const hit = pickDailyTrack(tracks, localDateKey(now));
    if (hit) {
      return {
        ok: true,
        source: 'bilibili',
        candidates: tracks.slice(0, 10),
        pick: {
          artist: hit.track.artist,
          title: hit.track.title,
          reason: `B 站音乐排行榜第 ${hit.rank} 位`,
          image: hit.track.cover,
          bvid: hit.track.bvid,
        },
      };
    }
    error = 'B 站排行榜暂无可用歌曲';
  } catch (e) {
    error = e instanceof Error ? e.message : 'B 站排行榜请求失败';
  }

  // 2) 本地音乐库随机兜底
  if (isNavidromeConfigured()) {
    try {
      const song = await randomLocalSong();
      if (song) {
        return {
          ok: true,
          source: 'local',
          candidates: [],
          pick: { artist: song.artist, title: song.title, reason: '极空间音乐库随机推荐' },
        };
      }
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : '音乐库随机失败');
    }
  }

  return { ok: false, error, source: null, candidates: [], pick: null };
}
