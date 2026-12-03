import { requireTvAuth } from '@/lib/auth';
import { signAudioUrl } from '@/lib/audioProxy';
import { findBiliTrack, resolveBiliAudio } from '@/lib/bilibili';
import { resolveMusicPick } from '@/lib/board';
import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';
import { findArtistFallback, findLocalTrack, isNavidromeConfigured } from '@/lib/navidrome';
import { findPreview, playOnSpeaker } from '@/lib/player';

export const dynamic = 'force-dynamic';

type PlaySource = 'bilibili' | 'local' | 'artist' | 'preview';

/** 音箱能访问到的 auto-board 地址：优先 PUBLIC_BASE_URL，其次按电视请求的 Host 推断 */
function publicBase(req: Request): string {
  const { publicBaseUrl } = getConfig();
  if (publicBaseUrl) return publicBaseUrl.replace(/\/$/, '');
  const host = req.headers.get('host');
  if (!host) return '';
  const proto = req.headers.get('x-forwarded-proto') ?? 'http';
  return `${proto}://${host}`;
}

// POST /api/tv/play —— B 站优先，其次 Navidrome 本地库，最后 iTunes 试听
export async function POST(req: Request) {
  const denied = requireTvAuth(req);
  if (denied) return denied;

  const pick = await resolveMusicPick(getDb());
  if (!pick) {
    return Response.json({ ok: false, error: '今天还没有可播放的推荐歌曲' }, { status: 400 });
  }

  let url = '';
  let source: PlaySource | null = null;
  let playing = { artist: pick.artist, title: pick.title };
  const errors: string[] = [];
  let extra: Record<string, unknown> = {};

  // 1) B 站：排行榜条目自带 bvid 直接解析；AI 推荐则按歌名搜索
  if (getConfig().bilibiliEnabled) {
    try {
      const audio = pick.bvid
        ? await resolveBiliAudio(pick.bvid)
        : await findBiliTrack(pick.artist, pick.title);
      if (audio) {
        const base = publicBase(req);
        if (!base) throw new Error('无法确定音箱访问地址，请配置 PUBLIC_BASE_URL');
        url = `${base}/api/tv/audio?${signAudioUrl(audio.audioUrl)}`;
        source = 'bilibili';
        extra = { bvid: pick.bvid ?? undefined, quality: audio.quality };
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'B 站解析失败');
    }
  }

  // 2) Navidrome 本地库：整曲优先，找不到再换同艺术家
  if (!url && isNavidromeConfigured()) {
    try {
      const local = await findLocalTrack(pick.artist, pick.title);
      if (local) {
        url = local.streamUrl;
        source = local.source;
        playing = { artist: local.song.artist, title: local.song.title };
      } else {
        const alt = await findArtistFallback(pick.artist, pick.title);
        if (alt) {
          url = alt.streamUrl;
          source = alt.source;
          playing = { artist: alt.song.artist, title: alt.song.title };
        }
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'Navidrome 请求失败');
    }
  }

  // 3) 最后兜底：iTunes 30 秒试听
  if (!url) {
    try {
      const preview = await findPreview(pick.artist, pick.title);
      if (preview) {
        url = preview.url;
        source = 'preview';
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'iTunes 请求失败');
    }
  }

  if (!url) {
    return Response.json(
      {
        ok: false,
        error: `没有找到《${pick.title}》的可播放音频${errors.length ? `：${errors.join('；')}` : ''}`,
      },
      { status: 404 },
    );
  }

  try {
    const played = await playOnSpeaker(url);
    return Response.json(
      {
        ok: played.ok,
        error: played.error,
        via: played.via,
        source,
        playing,
        substituted: playing.title !== pick.title || playing.artist !== pick.artist,
        ...extra,
      },
      { status: played.ok ? 200 : 502 },
    );
  } catch (e) {
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : '播放失败' },
      { status: 500 },
    );
  }
}
