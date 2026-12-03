import crypto from 'crypto';
import { getConfig } from '@/lib/config';
import { normName, pickBest } from '@/lib/match';

export interface LocalSong {
  id: string;
  title: string;
  artist: string;
  album?: string;
  suffix?: string;
}
export interface LocalTrack {
  song: LocalSong;
  streamUrl: string;
  /** local=推荐曲目本身，artist=同艺术家兜底 */
  source: 'local' | 'artist';
}

export function isNavidromeConfigured(): boolean {
  const c = getConfig();
  return Boolean(c.navidromeUrl && c.navidromeUser && c.navidromePassword);
}

/** Subsonic token 认证：t = md5(password + salt)，避免明文密码出现在 URL 里 */
function authParams(withJson = true): Record<string, string> {
  const { navidromeUser, navidromePassword } = getConfig();
  const salt = crypto.randomBytes(8).toString('hex');
  const token = crypto.createHash('md5').update(`${navidromePassword}${salt}`).digest('hex');
  return {
    u: navidromeUser!,
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'auto-board',
    ...(withJson ? { f: 'json' } : {}),
  };
}

async function call(method: string, params: Record<string, string>): Promise<any> {
  const { navidromeUrl } = getConfig();
  const qs = new URLSearchParams({ ...authParams(), ...params });
  const base = navidromeUrl!.replace(/\/$/, '');
  const res = await fetch(`${base}/rest/${method}.view?${qs}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Navidrome ${method} → ${res.status}`);
  const data = await res.json();
  const sub = data?.['subsonic-response'];
  if (!sub || sub.status === 'failed') {
    throw new Error(`Navidrome: ${sub?.error?.message ?? '请求失败'}`);
  }
  return sub;
}

/** Subsonic song 数组 → 精简结构（导出便于单测） */
export function parseSongs(raw: any): LocalSong[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s: any): LocalSong => ({
      id: String(s?.id ?? ''),
      title: String(s?.title ?? '').trim(),
      artist: String(s?.artist ?? s?.albumArtist ?? '').trim(),
      album: String(s?.album ?? '').trim() || undefined,
      suffix: String(s?.suffix ?? '').trim() || undefined,
    }))
    .filter((s) => s.id && s.title && s.artist);
}

export function pickLocalSong(songs: LocalSong[], artist: string, title: string): LocalSong | null {
  return pickBest(songs, { artist, title }, (s) => ({ title: s.title, artist: s.artist }));
}

/**
 * 生成给音箱播放的直链。
 * format=mp3 会让 Navidrome 用 ffmpeg 把 flac 等格式实时转码，兼容小爱。
 */
export function buildStreamUrl(songId: string): string {
  const { navidromeUrl, navidromeFormat } = getConfig();
  const qs = new URLSearchParams({ ...authParams(false), id: songId });
  if (navidromeFormat) qs.set('format', navidromeFormat);
  return `${navidromeUrl!.replace(/\/$/, '')}/rest/stream.view?${qs}`;
}

/** 在本地库搜索推荐曲目 */
export async function findLocalTrack(artist: string, title: string): Promise<LocalTrack | null> {
  const sub = await call('search3', {
    query: `${artist} ${title}`,
    songCount: '10',
    artistCount: '0',
    albumCount: '0',
  });
  const hit = pickLocalSong(parseSongs(sub?.searchResult3?.song), artist, title);
  return hit ? { song: hit, streamUrl: buildStreamUrl(hit.id), source: 'local' } : null;
}

/** 本地没有推荐曲目时，换同艺术家的其他歌（排除同名曲目） */
export async function findArtistFallback(artist: string, excludeTitle: string): Promise<LocalTrack | null> {  let sub: any;
  try {
    sub = await call('getTopSongs', { artist, count: '10' });
  } catch {
    // 部分 Subsonic 服务不实现 getTopSongs，退回按艺术家搜索
    sub = await call('search3', { query: artist, songCount: '20', artistCount: '0', albumCount: '0' });
  }
  const exclude = normName(excludeTitle);
  const songs = parseSongs(sub?.topSongs?.song ?? sub?.searchResult3?.song)
    .filter((s) => normName(s.title) !== exclude);
  const hit = songs[0];
  if (!hit) return null;
  return {
    song: { ...hit, artist: hit.artist || artist },
    streamUrl: buildStreamUrl(hit.id),
    source: 'artist',
  };
}

/** 音乐库随机取一首（B 站排行榜不可用时的兜底） */
export async function randomLocalSong(): Promise<LocalSong | null> {
  const sub = await call('getRandomSongs', { size: '1', type: 'music' });
  const songs = parseSongs(sub?.randomSongs?.song);
  return songs[0] ?? null;
}
