import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import {
  getAllSettings, getSetting, saveSettings, setConfigStore,
} from '@/lib/runtimeSettings';
import { getConfig } from '@/lib/config';
import { setBoardToken } from '@/lib/auth';
import { qrDataUrl } from '@/lib/mijiaLogin';

// ticktickOAuth 内部调用 getDb()，测试里把它指到内存库
const hoisted = vi.hoisted(() => ({ db: null as any }));
vi.mock('@/lib/db', () => ({ getDb: () => hoisted.db }));

import {
  consumeState, createState, disconnectTickTick, exchangeCode, getTickTickStatus,
} from '@/lib/ticktickOAuth';

let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);');
  hoisted.db = db;
  setConfigStore(db);            // 注入运行时配置读取器
});

afterEach(() => {
  db.close();
  delete process.env.TV_SPEAKER_ENTITY;
  delete process.env.TICKTICK_TOKEN;
  delete process.env.HA_URL;
  delete process.env.HA_TOKEN;
});

describe('runtimeSettings（运行时配置）', () => {
  it('写入后立即可读，空串/null 删除', () => {
    saveSettings(db, { 'navidrome:user': 'alice' });
    expect(getSetting('navidrome:user')).toBe('alice');
    saveSettings(db, { 'navidrome:user': '' });
    expect(getSetting('navidrome:user')).toBeUndefined();
    saveSettings(db, { 'navidrome:user': 'bob' });
    saveSettings(db, { 'navidrome:user': null });
    expect(getSetting('navidrome:user')).toBeUndefined();
  });

  it('getAllSettings 去掉 cfg: 前缀', () => {
    saveSettings(db, { 'navidrome:url': 'http://nas:4533' });
    expect(getAllSettings()['navidrome:url']).toBe('http://nas:4533');
  });

  it('getConfig 优先级：运行时 > 环境变量；删除后回退环境变量', () => {
    process.env.TV_SPEAKER_ENTITY = 'media_player.env';
    expect(getConfig().tvSpeakerEntity).toBe('media_player.env');
    saveSettings(db, { 'play:speaker_entity': 'media_player.kv' });
    expect(getConfig().tvSpeakerEntity).toBe('media_player.kv');
    saveSettings(db, { 'play:speaker_entity': null });
    expect(getConfig().tvSpeakerEntity).toBe('media_player.env');
  });

  it('滴答令牌：运行时设置覆盖环境变量', () => {
    process.env.TICKTICK_TOKEN = 'env-token';
    saveSettings(db, { 'ticktick:access_token': 'kv-token' });
    expect(getConfig().ticktickToken).toBe('kv-token');
  });

  it('HA 直连：运行时地址与令牌覆盖 Supervisor 注入', () => {
    process.env.HA_URL = 'http://supervisor/core';
    process.env.HA_TOKEN = 'sup-token';
    saveSettings(db, { 'ha:url': 'http://ha:8123', 'ha:token': 'long-lived' });
    expect(getConfig().haUrl).toBe('http://ha:8123');
    expect(getConfig().haToken).toBe('long-lived');
    // 清除后回退 Supervisor
    saveSettings(db, { 'ha:url': null, 'ha:token': null });
    expect(getConfig().haUrl).toBe('http://supervisor/core');
  });
});

describe('ticktickOAuth（state 与令牌交换）', () => {
  beforeEach(() => {
    saveSettings(db, {
      'ticktick:client_id': 'cid',
      'ticktick:client_secret': 'secret',
    });
  });

  it('state 一次性：第二次校验返回 null', () => {
    const state = createState('http://nas:3423/api/settings/ticktick/callback');
    expect(consumeState(state)?.redirectUri).toBe('http://nas:3423/api/settings/ticktick/callback');
    expect(consumeState(state)).toBeNull();       // 重放被拒
  });

  it('state 过期返回 null', () => {
    saveSettings(db, {
      'ticktick:oauth_state': JSON.stringify({ state: 's1', redirectUri: 'http://x/cb', exp: Date.now() - 1 }),
    });
    expect(consumeState('s1')).toBeNull();
  });

  it('exchangeCode 成功后写入 access_token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ access_token: 'at-123', expires_in: 3600 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));
    await exchangeCode('code-1', 'http://nas:3423/api/settings/ticktick/callback');
    expect(getSetting('ticktick:access_token')).toBe('at-123');
    expect(getTickTickStatus().configured).toBe(true);
    vi.unstubAllGlobals();
  });

  it('disconnect 清空令牌但保留应用信息', () => {
    saveSettings(db, { 'ticktick:access_token': 'at' });
    disconnectTickTick();
    expect(getSetting('ticktick:access_token')).toBeUndefined();
    expect(getSetting('ticktick:client_id')).toBe('cid');
    expect(getTickTickStatus().configured).toBe(false);
  });
});

describe('auth 令牌轮转', () => {
  it('setBoardToken 后新令牌立即生效', async () => {
    const { requireAuth } = await import('@/lib/auth');
    const g = globalThis as Record<string, unknown>;
    g.__abToken = 'old';
    setBoardToken('new-token');
    const req = new Request('http://nas:3423/api/settings', { headers: { 'x-auth-token': 'new-token' } });
    expect(requireAuth(req)).toBeNull();
  });
});

describe('米家二维码', () => {
  it('qrDataUrl 返回 PNG data URL', async () => {
    const url = await qrDataUrl('https://example.com/qr');
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
  });
});
