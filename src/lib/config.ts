import { getSetting } from '@/lib/runtimeSettings';

// env 解析：全部惰性、全部可选。HA/网关缺失时对应半边停采，不阻塞另一侧。
// 优先级：运行时设置（kv，设置页写入）> 环境变量 > 默认值。
export interface Config {
  host: string;
  port: number;
  tz: string;
  haUrl?: string;
  haToken?: string;
  gatewayUrl?: string;
  autoCode: boolean;
  dbPath: string;
  dataDir: string;
  /** 滴答清单开放 API：国外版 ticktick.com / 国内版 dida365.com */
  ticktickToken?: string;
  ticktickBaseUrl: string;
  /** TV 大屏独立访问令牌：留空则 /tv 与 /api/tv 免鉴权（仅限局域网只读） */
  tvToken?: string;
  /** TV 页面自动刷新秒数 */
  tvRefreshSec: number;
  /** 试听播放：HA 里的音箱实体，留空则看板不显示播放按钮 */
  tvSpeakerEntity?: string;
  /** HA 播放服务，小爱可用 xiaomi_miot.play_url，其他音箱默认 media_player.play_media */
  tvSpeakerService: string;
  /** iTunes 搜索地区（影响试听版权可用性） */
  itunesCountry: string;
  /** iTunes 地址，可指向反代 */
  itunesBaseUrl: string;
  /** Navidrome（Subsonic 协议）音乐库：三项都配才启用本地播放 */
  navidromeUrl?: string;
  navidromeUser?: string;
  navidromePassword?: string;
  /** 推给音箱的转码格式（flac 库建议 mp3），留空则原格式直出 */
  navidromeFormat: string;
  /** B 站音源：默认启用，BILIBILI_ENABLED=0 关闭 */
  bilibiliEnabled: boolean;
  /** 可选：浏览器 cookie，提高搜索成功率 */
  bilibiliCookie?: string;
  /** 音箱访问 auto-board 的地址；不配则从请求 Host 推断 */
  publicBaseUrl?: string;
  /** 米家云端授权文件路径（扫码授权后由 xgg-core 写入） */
  mijiaAuthFile: string;
  /** 中枢网关 DID，用于云端取码与地址发现 */
  mijiaGatewayDid: string;
  /** 内置大模型分析：OpenAI 兼容接口，四项齐了才真正启用 */
  llmEnabled: boolean;
  llmBaseUrl?: string;
  llmApiKey?: string;
  llmModel?: string;
}

export function getConfig(): Config {
  const dbPath = process.env.DB_PATH || './data/auto-board.db';
  return {
    host: process.env.HOST || '127.0.0.1',
    port: parseInt(process.env.PORT || '3423', 10),
    tz: process.env.TZ || 'Asia/Shanghai',
    haUrl: getSetting('ha:url') ?? (process.env.HA_URL || undefined),
    haToken: getSetting('ha:token') ?? (process.env.HA_TOKEN || undefined),
    gatewayUrl: getSetting('gateway:url') ?? (process.env.GATEWAY_URL || undefined),
    autoCode: process.env.GATEWAY_AUTO_CODE === '1',
    dbPath,
    dataDir: dbPath.slice(0, dbPath.lastIndexOf('/')) || './data',
    ticktickToken: getSetting('ticktick:access_token') ?? (process.env.TICKTICK_TOKEN || undefined),
    // 国内滴答清单默认 dida365；TICKTICK_BASE_URL 可覆盖为 https://api.ticktick.com/open/v1
    ticktickBaseUrl: getSetting('ticktick:base_url') ?? (process.env.TICKTICK_BASE_URL || 'https://api.dida365.com/open/v1'),
    tvToken: getSetting('auth:tv_token') ?? (process.env.TV_TOKEN || undefined),
    tvRefreshSec: Math.max(15, parseInt(process.env.TV_REFRESH_SEC || '60', 10) || 60),
    tvSpeakerEntity: getSetting('play:speaker_entity') ?? (process.env.TV_SPEAKER_ENTITY || undefined),
    tvSpeakerService: getSetting('play:speaker_service') ?? (process.env.TV_SPEAKER_SERVICE || 'media_player.play_media'),
    itunesCountry: process.env.ITUNES_COUNTRY || 'CN',
    itunesBaseUrl: process.env.ITUNES_BASE_URL || 'https://itunes.apple.com',
    navidromeUrl: getSetting('navidrome:url') ?? (process.env.NAVIDROME_URL || undefined),
    navidromeUser: getSetting('navidrome:user') ?? (process.env.NAVIDROME_USER || undefined),
    navidromePassword: getSetting('navidrome:password') ?? (process.env.NAVIDROME_PASSWORD || undefined),
    navidromeFormat: getSetting('navidrome:format') ?? (process.env.NAVIDROME_FORMAT || 'mp3'),
    // 运行时开关优先：设置页可写入 bilibili:enabled=0 关闭
    bilibiliEnabled:
      getSetting('bilibili:enabled') !== undefined
        ? getSetting('bilibili:enabled') !== '0'
        : process.env.BILIBILI_ENABLED !== '0',
    bilibiliCookie: getSetting('bilibili:cookie') ?? (process.env.BILIBILI_COOKIE || undefined),
    publicBaseUrl: getSetting('play:public_base_url') ?? (process.env.PUBLIC_BASE_URL || undefined),
    mijiaAuthFile: getSetting('mijia:auth_file') ?? (process.env.MIJIA_AUTH_FILE || '/data/mijia-auth.json'),
    mijiaGatewayDid: getSetting('mijia:gateway_did') ?? (process.env.MIJIA_GATEWAY_DID || '1184711570'),
    // 大模型分析：默认开启开关，但地址/密钥/模型齐了才会真正触发调用
    llmEnabled:
      getSetting('llm:enabled') !== undefined
        ? getSetting('llm:enabled') !== '0'
        : process.env.LLM_ENABLED !== '0',
    llmBaseUrl: getSetting('llm:base_url') ?? (process.env.LLM_BASE_URL || undefined),
    llmApiKey: getSetting('llm:api_key') ?? (process.env.LLM_API_KEY || undefined),
    llmModel: getSetting('llm:model') ?? (process.env.LLM_MODEL || undefined),
  };
}
