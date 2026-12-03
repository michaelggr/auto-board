import { getConfig } from '@/lib/config';
import { localDateKey } from '@/lib/time';

export interface RecentTrack {
  artist: string;
  title: string;
  album?: string;
  image?: string;
  playedAt?: number;
  nowPlaying: boolean;
}
export interface MusicPick {
  artist: string;
  title: string;
  album?: string;
  image?: string;
  reason: string;
  /** 推荐依据：最近最常听的艺术家 */
  seed?: string;
}
export interface MusicData {
  ok: boolean;
  error?: string;
  recent: RecentTrack[];
  pick: MusicPick | null;
}
export interface SimilarArtist { name: string; match: number }

// 最近播放 5 分钟缓存；推荐结果按天缓存，避免电视每轮刷新都换歌
const RECENT_TTL = 5 * 60_000;
const g = globalThis as {
  __abLfmRecent?: { key: string; at: number; tracks: RecentTrack[] };
  __abLfmPick?: { key: string; pick: MusicPick | null; seed?: string };
};

function pickImage(images: any[] | undefined): string | undefined {
  if (!Array.isArray(images)) return undefined;
  const bySize = (s: string) => images.find((i) => i?.size === s)?.['#text'];
  return bySize('extralarge') || bySize('large') || bySize('medium') || undefined;
}

/** Last.fm recenttracks 响应 → 精简曲目（导出便于单测） */
export function parseRecentTracks(raw: any): RecentTrack[] {
  const list = raw?.recenttracks?.track;
  if (!Array.isArray(list)) return [];
  return list
    .map((t: any): RecentTrack => ({
      artist: String(t?.artist?.['#text'] ?? t?.artist?.name ?? '').trim(),
      title: String(t?.name ?? '').trim(),
      album: String(t?.album?.['#text'] ?? '').trim() || undefined,
      image: pickImage(t?.image),
      playedAt: t?.date?.uts ? Number(t.date.uts) * 1000 : undefined,
      nowPlaying: t?.['@attr']?.nowplaying === 'true',
    }))
    .filter((t) => t.artist && t.title);
}

function countArtists(recent: RecentTrack[]): { seed: string; freq: Map<string, number> } {
  const freq = new Map<string, number>();
  for (const t of recent) freq.set(t.artist, (freq.get(t.artist) ?? 0) + 1);
  // 频次相同取最近出现的那位（recent 是按时间倒序的）
  let seed = '';
  for (const t of recent) {
    if (!seed || (freq.get(t.artist) ?? 0) > (freq.get(seed) ?? 0)) seed = t.artist;
  }
  return { seed, freq };
}

/**
 * 纯推荐逻辑：从相似艺术家的热门曲目里挑一首最近没听过的。
 * 排除集合用 "艺术家|曲名" 小写去重，避免推荐刚播过的歌。
 */
export function choosePick(
  recent: RecentTrack[],
  similar: SimilarArtist[],
  topTracks: Record<string, { name: string }[]>,
): MusicPick | null {
  if (recent.length === 0) return null;
  const { seed } = countArtists(recent);
  const heard = new Set(recent.map((t) => `${t.artist.toLowerCase()}|${t.title.toLowerCase()}`));

  for (const artist of [...similar].sort((a, b) => b.match - a.match)) {
    if (!artist.name || artist.name.toLowerCase() === seed.toLowerCase()) continue;
    const tracks = topTracks[artist.name] ?? [];
    const track = tracks.find((t) => t.name && !heard.has(`${artist.name.toLowerCase()}|${t.name.toLowerCase()}`));
    if (!track) continue;
    return {
      artist: artist.name,
      title: track.name,
      reason: `你最近常听 ${seed}，试试 ${artist.name} 的这首`,
      seed,
    };
  }
  return null;
}

async function lfm(method: string, params: Record<string, string>): Promise<any> {
  const { lastfmBaseUrl, lastfmApiKey } = getConfig();
  const qs = new URLSearchParams({ method, api_key: lastfmApiKey!, format: 'json', ...params });
  const base = lastfmBaseUrl.endsWith('/') ? lastfmBaseUrl : `${lastfmBaseUrl}/`;
  const res = await fetch(`${base}?${qs}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Last.fm ${method} → ${res.status}`);
  const data = await res.json();
  if (data?.error) throw new Error(`Last.fm: ${data.message ?? data.error}`);
  return data;
}

async function loadRecent(user: string): Promise<RecentTrack[]> {
  const key = `${user}|${getConfig().lastfmApiKey}`;
  const cached = g.__abLfmRecent;
  if (cached && cached.key === key && Date.now() - cached.at < RECENT_TTL) return cached.tracks;
  const data = await lfm('user.getrecenttracks', { user, limit: '50' });
  const tracks = parseRecentTracks(data);
  g.__abLfmRecent = { key, at: Date.now(), tracks };
  return tracks;
}

/** 取相似艺术家 → 各自热门曲目 → 选一首没听过的 */
async function buildPick(recent: RecentTrack[]): Promise<MusicPick | null> {
  const { seed } = countArtists(recent);
  if (!seed) return null;
  const similarRaw = await lfm('artist.getsimilar', { artist: seed, limit: '10' });
  const similar: SimilarArtist[] = (similarRaw?.similarartists?.artist ?? [])
    .map((a: any) => ({ name: String(a?.name ?? ''), match: Number(a?.match ?? 0) }))
    .filter((a: SimilarArtist) => a.name);

  const top = similar.slice(0, 3);
  const results = await Promise.all(
    top.map((a) =>
      lfm('artist.gettoptracks', { artist: a.name, limit: '10' })
        .then((d) => (d?.toptracks?.track ?? []).map((t: any) => ({ name: String(t?.name ?? '') })))
        .catch(() => [] as { name: string }[]),
    ),
  );
  const topTracks: Record<string, { name: string }[]> = {};
  top.forEach((a, i) => { topTracks[a.name] = results[i]; });
  return choosePick(recent, similar, topTracks);
}

/** 看板音乐数据入口：任何失败都只降级，不影响整块电视看板 */
export async function fetchMusic(): Promise<MusicData> {
  const { lastfmApiKey, lastfmUser } = getConfig();
  if (!lastfmApiKey || !lastfmUser) {
    return { ok: false, error: '未配置 LASTFM_API_KEY / LASTFM_USER', recent: [], pick: null };
  }
  try {
    const recent = await loadRecent(lastfmUser);
    if (recent.length === 0) {
      return { ok: false, error: 'Last.fm 最近没有听歌记录', recent: [], pick: null };
    }
    const dayKey = `${lastfmUser}|${localDateKey(Date.now())}`;
    if (g.__abLfmPick?.key === dayKey) {
      return { ok: true, recent, pick: g.__abLfmPick.pick };
    }
    const pick = await buildPick(recent);
    g.__abLfmPick = { key: dayKey, pick };
    return { ok: true, recent, pick };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Last.fm 请求失败', recent: [], pick: null };
  }
}
