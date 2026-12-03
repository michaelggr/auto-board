import { getConfig } from '@/lib/config';
import { pickBest } from '@/lib/match';

export interface Preview {
  url: string;
  trackName: string;
  artistName: string;
  album?: string;
  artwork?: string;
}
export interface PlayResult {
  ok: boolean;
  error?: string;
  via?: string;
  preview?: Preview;
}

interface ItunesTrack {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
}

const PREVIEW_TTL = 24 * 60 * 60_000;
const previewCache = new Map<string, { at: number; preview: Preview | null }>();

/**
 * 从 iTunes 搜索结果里挑最匹配的一首（纯函数，便于单测）。
 * 只考虑带 previewUrl 的结果，匹配规则复用 match.ts。
 */
export function pickBestMatch(results: ItunesTrack[], artist: string, title: string): Preview | null {
  const usable = results.filter((r) => r.previewUrl && r.trackName && r.artistName);
  const hit = pickBest(usable, { artist, title }, (r) => ({
    title: r.trackName!,
    artist: r.artistName!,
  }));
  if (!hit) return null;
  return {
    url: hit.previewUrl!,
    trackName: hit.trackName!,
    artistName: hit.artistName!,
    album: hit.collectionName,
    artwork: hit.artworkUrl100,
  };
}

/** iTunes 搜索 30 秒试听（无需 API key）；结果缓存一天，避免电视反复点播打接口 */
export async function findPreview(artist: string, title: string): Promise<Preview | null> {
  const { itunesBaseUrl, itunesCountry } = getConfig();
  const key = `${artist}|${title}|${itunesCountry}`;
  const cached = previewCache.get(key);
  if (cached && Date.now() - cached.at < PREVIEW_TTL) return cached.preview;

  const base = itunesBaseUrl.replace(/\/$/, '');
  const qs = new URLSearchParams({
    term: `${artist} ${title}`,
    entity: 'song',
    limit: '8',
    country: itunesCountry,
  });
  const res = await fetch(`${base}/search?${qs}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`iTunes 搜索 → ${res.status}`);
  const data = await res.json();
  const preview = pickBestMatch(Array.isArray(data?.results) ? data.results : [], artist, title);
  previewCache.set(key, { at: Date.now(), preview });
  return preview;
}

/** 调用 HA 服务把试听推到音箱；兼容 play_media 与 xiaomi_miot.play_url 两种参数 */
export async function playOnSpeaker(url: string): Promise<PlayResult> {
  const { haUrl, haToken, tvSpeakerEntity, tvSpeakerService } = getConfig();
  if (!tvSpeakerEntity) return { ok: false, error: '未配置 TV_SPEAKER_ENTITY' };
  if (!haUrl || !haToken) return { ok: false, error: '未配置 HA_URL / HA_TOKEN' };

  // play_media 用 media_content_*，小米的 play_url 等自定义服务直接用 url
  const payload = tvSpeakerService.endsWith('play_media')
    ? { entity_id: tvSpeakerEntity, media_content_id: url, media_content_type: 'music' }
    : { entity_id: tvSpeakerEntity, url };
  const path = `/api/services/${tvSpeakerService.replace('.', '/')}`;

  const res = await fetch(`${haUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${haToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { ok: false, error: `HA ${tvSpeakerService} → ${res.status} ${text.slice(0, 120)}` };
  }
  return { ok: true, via: `${tvSpeakerService} → ${tvSpeakerEntity}` };
}
