import { requireTvAuth } from '@/lib/auth';
import { signAudioUrl } from '@/lib/audioProxy';
import { findBiliTrack, resolveBiliAudio } from '@/lib/bilibili';
import { resolveMusicPick } from '@/lib/board';
import { getConfig } from '@/lib/config';
import { getDb } from '@/lib/db';
import { findArtistFallback, findLocalTrack, isNavidromeConfigured } from '@/lib/navidrome';
import { findPreview } from '@/lib/player';

export const dynamic = 'force-dynamic';

// GET /api/tv/track —— 返回当天推荐曲的音频地址，供电视页面直接播放（不经过 HA 音箱）
export async function GET(req: Request) {
  const denied = requireTvAuth(req);
  if (denied) return denied;

  const pick = await resolveMusicPick(getDb());
  if (!pick) {
    return Response.json({ ok: false, error: '今天还没有可播放的推荐歌曲' }, { status: 404 });
  }

  const errors: string[] = [];

  // 1) B 站优先：返回相对路径，电视上的 WebView 经本地转发即可免代理播放
  if (getConfig().bilibiliEnabled) {
    try {
      const audio = pick.bvid
        ? await resolveBiliAudio(pick.bvid)
        : await findBiliTrack(pick.artist, pick.title);
      if (audio) {
        return Response.json({
          ok: true,
          url: `/api/tv/audio?${signAudioUrl(audio.audioUrl)}`,
          source: 'bilibili',
          playing: { artist: pick.artist, title: pick.title },
          bvid: pick.bvid,
        });
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'B 站解析失败');
    }
  }

  // 2) 本地库：整曲优先，找不到再换同艺术家（返回绝对地址）
  if (isNavidromeConfigured()) {
    try {
      const local = await findLocalTrack(pick.artist, pick.title);
      if (local) {
        return Response.json({ ok: true, url: local.streamUrl, source: local.source, playing: { artist: local.song.artist, title: local.song.title } });
      }
      const alt = await findArtistFallback(pick.artist, pick.title);
      if (alt) {
        return Response.json({ ok: true, url: alt.streamUrl, source: alt.source, playing: { artist: alt.song.artist, title: alt.song.title } });
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'Navidrome 请求失败');
    }
  }

  // 3) 最后兜底：iTunes 30 秒试听
  try {
    const preview = await findPreview(pick.artist, pick.title);
    if (preview) {
      return Response.json({ ok: true, url: preview.url, source: 'preview', playing: { artist: pick.artist, title: pick.title } });
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'iTunes 请求失败');
  }

  return Response.json(
    { ok: false, error: `没有找到《${pick.title}》的可播放音频${errors.length ? `：${errors.join('；')}` : ''}` },
    { status: 404 },
  );
}
