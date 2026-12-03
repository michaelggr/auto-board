import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getGeekSession } from './session';
import { getDb } from '@/lib/db';
import { getConfig } from '@/lib/config';
import { syncGeekList } from './sync';

const INTERVAL_MS = 60_000;
const FIRST_DELAY_MS = 5_000;

interface AutoLoginState {
  busy: boolean;
  lastError?: string;
  lastAttempt?: number;
  timer?: NodeJS.Timeout;
}

const g = globalThis as { __abGeekAutoLogin?: AutoLoginState };

/** 授权文件与网关 DID 都从运行时配置读取：设置页扫码后可立即生效，无需重启 */
function authContext(): { authFile: string; gatewayDid: string } {
  const cfg = getConfig();
  return { authFile: cfg.mijiaAuthFile, gatewayDid: cfg.mijiaGatewayDid };
}

interface ConnectInfo {
  passcode: string;
  /** 云端下发的网关地址；可能为空，此时回退 GATEWAY_URL */
  url: string;
}

/** 子进程取码 + 网关地址：xgg-core 是 ESM，放独立脚本里跑，避免打进 Next bundle */
function fetchConnectInfo(): Promise<ConnectInfo> {
  const script = path.join(process.cwd(), 'scripts', 'fetch-passcode.mjs');
  const { authFile, gatewayDid } = authContext();
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [script],
      {
        timeout: 25_000,
        maxBuffer: 64 * 1024,
        env: { ...process.env, MIJIA_AUTH_FILE: authFile, MIJIA_GATEWAY_DID: gatewayDid },
      },
      (err, stdout, stderr) => {
        if (err) { reject(new Error(String(stderr || err.message).slice(0, 300))); return; }
        const raw = stdout.trim();
        try {
          const parsed = JSON.parse(raw) as Partial<ConnectInfo>;
          resolve({ passcode: String(parsed.passcode ?? ''), url: String(parsed.url ?? '') });
        } catch {
          resolve({ passcode: raw, url: '' });   // 兼容旧脚本只输出 6 位码
        }
      },
    );
  });
}

async function tryAutoLogin(): Promise<void> {
  const state = g.__abGeekAutoLogin;
  if (!state || state.busy) return;
  const session = getGeekSession();
  if (session.status !== 'disconnected') return;      // 已连/正在连都不抢
  const { authFile } = authContext();
  if (!fs.existsSync(authFile)) {
    setError(state, `未找到云端授权文件 ${authFile}`);
    return;
  }
  state.busy = true;
  state.lastAttempt = Date.now();
  try {
    const info = await fetchConnectInfo();
    if (!/^\d{6}$/.test(info.passcode)) throw new Error('云端未返回有效登录码');
    // 优先手动配置（内网直连最稳），否则用云端自动发现的网关地址
    const { gatewayUrl } = getConfig();
    const target = gatewayUrl || info.url;
    if (!target) throw new Error('云端未返回网关地址，请配置 gateway_url');
    await session.connect(info.passcode, target);
    state.lastError = undefined;
    console.log(`[auto-login] 极客版会话已自动重连（网关 ${target}）`);
    try { await syncGeekList(getDb(), session); } catch { /* 清单同步失败交给定时任务 */ }
  } catch (err) {
    setError(state, String(err).slice(0, 300));
  } finally {
    state.busy = false;
  }
}

/** 设置页扫码授权成功后调用：断开旧会话并立即重连，不用等 60s 轮询 */
export async function triggerGeekRelogin(): Promise<void> {
  const session = getGeekSession();
  if (session.status === 'connected') await session.close();
  await tryAutoLogin();
}

/** 错误信息变化才打日志，避免每 60s 刷屏 */
function setError(state: AutoLoginState, msg: string): void {
  if (state.lastError !== msg) console.warn('[auto-login]', msg);
  state.lastError = msg;
}

/** 常驻自动取码：断线后最多 60s 自动重连；授权文件缺失时退回人工输码 */
export function startGeekAutoLogin(): void {
  if (g.__abGeekAutoLogin) return;
  const state: AutoLoginState = { busy: false };
  g.__abGeekAutoLogin = state;
  setTimeout(() => {
    void tryAutoLogin();
    state.timer = setInterval(() => void tryAutoLogin(), INTERVAL_MS);
    state.timer.unref?.();               // 不阻止进程退出
  }, FIRST_DELAY_MS);
}

export function getAutoLoginState(): { enabled: boolean; lastError?: string; lastAttempt?: number } {
  const s = g.__abGeekAutoLogin;
  return { enabled: !!s, lastError: s?.lastError, lastAttempt: s?.lastAttempt };
}
