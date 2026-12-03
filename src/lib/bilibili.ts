import crypto from 'crypto';
import { getConfig } from '@/lib/config';
import { normName } from '@/lib/match';

export const BILI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// wbi 签名混淆表（B 站前端公开算法）
const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];
const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');

export interface BiliVideo {
  bvid: string;
  title: string;
  duration: number;
  author: string;
  play: number;
}
export interface BiliTrack {
  bvid: string;
  videoTitle: string;
  audioUrl: string;
  quality: number;
}

const g = globalThis as {
  __abBiliCookie?: { at: number; cookie: string };
  __abBiliMixin?: { at: number; key: string };
};

/** 首页拿 buvid3 等匿名 cookie：没有它搜索接口会直接返回错误页 */
async function getCookie(): Promise<string> {
  const configured = getConfig().bilibiliCookie;
  if (configured) return configured;
  const cached = g.__abBiliCookie;
  if (cached && Date.now() - cached.at < 3_600_000) return cached.cookie;

  const res = await fetch('https://www.bilibili.com', {
    headers: { 'user-agent': BILI_UA },
    signal: AbortSignal.timeout(10_000),
  });
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_]+=)/);
  const cookie = list.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  g.__abBiliCookie = { at: Date.now(), cookie };
  return cookie;
}

/** 从 nav 接口取 wbi 密钥并混淆出 mixin key（未登录也会返回） */
async function getMixinKey(cookie: string): Promise<string> {
  const cached = g.__abBiliMixin;
  if (cached && Date.now() - cached.at < 3_600_000) return cached.key;
  const json = await biliFetch('https://api.bilibili.com/x/web-interface/nav', cookie);
  const img = String(json?.data?.wbi_img?.img_url ?? '');
  const sub = String(json?.data?.wbi_img?.sub_url ?? '');
  const keyOf = (u: string) => (u.split('/').pop() ?? '').split('.')[0];
  const raw = keyOf(img) + keyOf(sub);
  if (!raw) throw new Error('B 站 wbi 密钥获取失败');
  const key = MIXIN_TAB.slice(0, 32).map((i) => raw[i] ?? '').join('');
  g.__abBiliMixin = { at: Date.now(), key };
  return key;
}

async function biliFetch(url: string, cookie: string): Promise<any> {
  const res = await fetch(url, {
    headers: { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com', cookie },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`B 站接口 → ${res.status}`);
  return res.json();
}

/** 参数排序 + wts + w_rid 签名 */
export function signedQuery(params: Record<string, string>, mixin: string, wts = Math.floor(Date.now() / 1000)): string {
  const all: Record<string, string> = { ...params, wts: String(wts) };
  const base = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(all[k].replace(/[!'()*]/g, ''))}`)
    .join('&');
  return `${base}&w_rid=${md5(base + mixin)}`;
}

function cleanTitle(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseDuration(v: unknown): number {
  if (typeof v === 'number') return v;
  const s = String(v ?? '');
  if (/^\d+$/.test(s)) return Number(s);
  const [m, sec] = s.split(':').map(Number);
  return (m || 0) * 60 + (sec || 0);
}

export async function searchBiliVideos(keyword: string): Promise<BiliVideo[]> {
  const cookie = await getCookie();
  const mixin = await getMixinKey(cookie);
  const qs = signedQuery({ search_type: 'video', keyword, page: '1' }, mixin);
  const json = await biliFetch(`https://api.bilibili.com/x/web-interface/wbi/search/type?${qs}`, cookie);
  if (json?.code !== 0) throw new Error(`B 站搜索失败：${json?.message ?? json?.code}`);
  const list = Array.isArray(json?.data?.result) ? json.data.result : [];
  return list
    .filter((v: any) => v?.bvid)
    .map((v: any) => ({
      bvid: String(v.bvid),
      title: cleanTitle(String(v.title ?? '')),
      duration: parseDuration(v.duration),
      author: cleanTitle(String(v.author ?? '')),
      play: Number(v.play ?? 0),
    }));
}

const BAD_TITLE = /翻唱|cover|伴奏|纯音乐|鬼畜|教程|钢琴版|吉他版|remix|\bdj\b|电台|直播回放|合集|reaction|整活/i;
const GOOD_TITLE = /无损|hi-?res|高音质|官方|音质|原版|完整版/i;

/**
 * 从搜索结果里挑最适合当“歌”的视频（纯函数，便于单测）：
 * 标题必须含曲名，排除翻唱/伴奏/鬼畜，质量词和播放量加分。
 */
export function pickBestVideo(videos: BiliVideo[], artist: string, title: string): BiliVideo | null {
  const wantTitle = normName(title);
  const wantArtist = normName(artist);
  if (!wantTitle) return null;

  let best: { score: number; video: BiliVideo } | null = null;
  for (const v of videos) {
    const vt = normName(v.title);
    if (!vt.includes(wantTitle)) continue;
    let score = 3;
    if (wantArtist && vt.includes(wantArtist)) score += 2;
    if (GOOD_TITLE.test(v.title)) score += 2;
    if (BAD_TITLE.test(v.title)) score -= 5;
    if (v.duration >= 90 && v.duration <= 600) score += 1;
    else if (v.duration > 0 && v.duration < 60) score -= 3;   // 短视频片段通常不是完整歌曲
    score += Math.min(2, Math.log10(Math.max(v.play, 1)) / 3);
    if (!best || score > best.score) best = { score, video: v };
  }
  return best && best.score > 0 ? best.video : null;
}

/** bvid → cid → dash 音频直链（取最高码率） */
export async function resolveBiliAudio(bvid: string): Promise<{ audioUrl: string; quality: number } | null> {
  const cookie = await getCookie();
  const view = await biliFetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, cookie);
  if (view?.code !== 0) throw new Error(`B 站视频信息失败：${view?.message ?? view?.code}`);
  const cid = view?.data?.pages?.[0]?.cid ?? view?.data?.cid;
  if (!cid) return null;

  const pu = await biliFetch(
    `https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&fnval=16&fourk=1`,
    cookie,
  );
  if (pu?.code !== 0) throw new Error(`B 站音频解析失败：${pu?.message ?? pu?.code}`);
  const audios = Array.isArray(pu?.data?.dash?.audio) ? pu.data.dash.audio : [];
  if (audios.length === 0) return null;
  const best = [...audios].sort((a: any, b: any) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0];
  const url = best.baseUrl ?? best.base_url;
  if (!url) return null;
  return { audioUrl: String(url), quality: Number(best.id ?? 0) };
}

/** 完整链路：先用“艺术家 歌名”搜，再用歌名搜，命中后解析音频直链 */
export async function findBiliTrack(artist: string, title: string): Promise<BiliTrack | null> {
  if (!getConfig().bilibiliEnabled) return null;
  const queries = Array.from(new Set([`${artist} ${title}`.trim(), title.trim()]));
  for (const keyword of queries) {
    if (!keyword) continue;
    const videos = await searchBiliVideos(keyword);
    const best = pickBestVideo(videos, artist, title);
    if (!best) continue;
    const audio = await resolveBiliAudio(best.bvid);
    if (audio) return { bvid: best.bvid, videoTitle: best.title, ...audio };
  }
  return null;
}
