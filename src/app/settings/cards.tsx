'use client';
import { useCallback, useEffect, useState } from 'react';
import { useStatus } from '@/components/Status';

/** 与 GET /api/settings 的响应结构对齐（密钥不会出现在这里） */
export interface SettingsState {
  mijia: { configured: boolean; authFile: string };
  ticktick: { configured: boolean; clientConfigured: boolean; expiresAt: number | null };
  navidrome: { configured: boolean; url: string | null; user: string | null };
  play: { speakerEntity: string | null; speakerService: string; publicBaseUrl: string | null };
  auth: { boardTokenCustomized: boolean; tvTokenConfigured: boolean };
  ha: { direct: boolean; url: string | null };
  llm: { enabled: boolean; configured: boolean; baseUrl: string | null; model: string | null };
}

type Api = ReturnType<typeof useStatus>['api'];
type Changed = () => void | Promise<void>;

const labelStyle: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)',
};
const rowStyle: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };
const okStyle: React.CSSProperties = { color: 'var(--ok)', fontSize: 12 };
const errStyle: React.CSSProperties = { color: 'var(--danger)', fontSize: 12 };

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        {hint && <span className="card-hint">{hint}</span>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={labelStyle}>{label}{children}</label>;
}

/** 通用保存：拼 PUT /api/settings，返回是否成功 */
async function save(api: Api, patch: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const res = await api('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
  const data = await res.json().catch(() => ({}));
  return res.ok ? { ok: true } : { ok: false, error: data?.error ?? `保存失败（${res.status}）` };
}

/** 米家：扫码授权，前端串行轮询等待结果 */
export function MijiaCard({ initial, onChanged }: { initial: SettingsState['mijia']; onChanged: Changed }) {
  const { api } = useStatus();
  const [qr, setQr] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const res = await api('/api/settings/mijia/start', { method: 'POST', body: JSON.stringify({ restart: true }) });
      const data = await res.json();
      if (!res.ok) { setErr(data.error ?? '启动失败'); return; }
      if (data.authenticated) { setMsg('已授权'); await onChanged(); return; }
      setQr(data.qrDataUrl);
      setExpiresAt(data.expiresAt ?? null);
    } finally { setBusy(false); }
  };

  // 有二维码时轮询；complete 请求本身会等待数秒，所以串行 setTimeout 而非 setInterval
  useEffect(() => {
    if (!qr) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      try {
        const res = await api('/api/settings/mijia/complete', { method: 'POST', body: JSON.stringify({ waitMs: 6000 }) });
        const data = await res.json().catch(() => ({}));
        if (stopped) return;
        if (data.authenticated) {
          setQr(null); setMsg('扫码成功，授权文件已生成，正在重连极客版'); await onChanged(); return;
        }
        if (expiresAt && Date.parse(expiresAt) < Date.now()) {
          setQr(null); setErr('二维码已过期，请重新扫码'); return;
        }
        timer = setTimeout(tick, 1500);
      } catch {
        if (!stopped) timer = setTimeout(tick, 3000);
      }
    };
    timer = setTimeout(tick, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [qr, expiresAt, api, onChanged]);

  return (
    <Card title="米家账号" hint={initial.configured ? '已授权' : '未授权'}>
      <p className="card-hint">扫码后自动生成授权文件，极客版会话会自动重连，无需重启应用。</p>
      {qr ? (
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <img src={qr} alt="米家登录二维码" width={200} height={200} style={{ borderRadius: 10, background: '#fff', padding: 6 }} />
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            <p>用米家 App 扫描二维码并确认登录</p>
            {expiresAt && <p>有效期至 {new Date(expiresAt).toLocaleTimeString()}</p>}
            <button className="btn btn-sm" onClick={() => { setQr(null); setErr(''); }}>取消</button>
          </div>
        </div>
      ) : (
        <div style={rowStyle}>
          <button className="btn btn-primary" onClick={start} disabled={busy}>
            {busy ? '正在获取二维码…' : initial.configured ? '重新扫码授权' : '扫码授权'}
          </button>
        </div>
      )}
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
      <p className="card-hint">授权文件：{initial.authFile}</p>
    </Card>
  );
}

/** 滴答：保存应用信息后跳转 OAuth，回调自动回填 */
export function TickTickCard({ initial, onChanged }: { initial: SettingsState['ticktick']; onChanged: Changed }) {
  const { api } = useStatus();
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const authorize = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const res = await api('/api/settings/ticktick/start', {
        method: 'POST',
        body: JSON.stringify({ clientId, clientSecret }),
      });
      const data = await res.json();
      if (!res.ok) { setErr(data.error ?? '启动授权失败'); return; }
      setRedirectUri(data.redirectUri ?? '');
      if (data.authUrl) window.location.href = data.authUrl;   // 跳转滴答授权页
    } finally { setBusy(false); }
  };

  const disconnect = async () => {
    await api('/api/settings/ticktick/disconnect', { method: 'POST' });
    setMsg('已断开，请重新授权');
    await onChanged();
  };

  return (
    <Card title="滴答清单" hint={initial.configured ? '已连接' : '未连接'}>
      <p className="card-hint">在滴答开放平台创建应用后，填入 Client ID 和 Secret，点击授权会自动回填令牌。</p>
      <div style={rowStyle}>
        <a className="btn btn-sm" href="https://developer.dida365.com/manage" target="_blank" rel="noreferrer">
          打开滴答开放平台
        </a>
      </div>
      <Field label={`Client ID${initial.clientConfigured ? '（已保存，留空沿用）' : ''}`}>
        <input className="input" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID" />
      </Field>
      <Field label={`Client Secret${initial.clientConfigured ? '（已保存，留空沿用）' : ''}`}>
        <input className="input" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="Client Secret" />
      </Field>
      <div style={rowStyle}>
        <button className="btn btn-primary" onClick={authorize} disabled={busy}>
          {busy ? '正在跳转…' : initial.configured ? '重新授权' : '保存并去授权'}
        </button>
        {initial.configured && <button className="btn btn-sm" onClick={disconnect}>断开</button>}
      </div>
      {redirectUri && <p className="card-hint">回调地址（需在滴答后台登记）：{redirectUri}</p>}
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}

/** 极空间 Navidrome */
export function NavidromeCard({ initial, onChanged }: { initial: SettingsState['navidrome']; onChanged: Changed }) {
  const { api } = useStatus();
  const [url, setUrl] = useState(initial.url ?? '');
  const [user, setUser] = useState(initial.user ?? '');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const test = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const res = await api('/api/settings/navidrome/test', {
        method: 'POST', body: JSON.stringify({ url, user, password: password || undefined }),
      });
      const data = await res.json();
      if (!res.ok) { setErr(data.error ?? '测试失败'); return; }
      setMsg(`连接成功，Subsonic 版本 ${data.version ?? '未知'}`);
    } finally { setBusy(false); }
  };

  const persist = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await save(api, {
        navidrome: { url, user, password: password || undefined },
      });
      if (!r.ok) { setErr(r.error ?? '保存失败'); return; }
      setMsg('已保存');
      await onChanged();
    } finally { setBusy(false); }
  };

  return (
    <Card title="极空间音乐库" hint={initial.configured ? '已配置' : '未配置'}>
      <Field label="地址">
        <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.0.14:4533" />
      </Field>
      <Field label="用户名">
        <input className="input" value={user} onChange={(e) => setUser(e.target.value)} placeholder="Navidrome 用户名" />
      </Field>
      <Field label={`密码${initial.configured ? '（已保存，留空沿用）' : ''}`}>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码" />
      </Field>
      <div style={rowStyle}>
        <button className="btn" onClick={test} disabled={busy}>测试连接</button>
        <button className="btn btn-primary" onClick={persist} disabled={busy}>保存</button>
      </div>
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}

/** 播放：音箱实体、服务、对外地址 */
export function PlayCard({ initial, onChanged }: { initial: SettingsState['play']; onChanged: Changed }) {
  const { api } = useStatus();
  const [speakerEntity, setSpeakerEntity] = useState(initial.speakerEntity ?? '');
  const [speakerService, setSpeakerService] = useState(initial.speakerService);
  const [publicBaseUrl, setPublicBaseUrl] = useState(initial.publicBaseUrl ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const persist = async () => {
    setErr(''); setMsg('');
    const r = await save(api, { play: { speakerEntity, speakerService, publicBaseUrl } });
    if (!r.ok) { setErr(r.error ?? '保存失败'); return; }
    setMsg('已保存');
    await onChanged();
  };

  return (
    <Card title="播放" hint={initial.speakerEntity ? '已配置' : '未配置'}>
      <Field label="音箱实体">
        <input className="input" value={speakerEntity} onChange={(e) => setSpeakerEntity(e.target.value)} placeholder="media_player.xiaoai_speaker" />
      </Field>
      <Field label="HA 播放服务">
        <input className="input" value={speakerService} onChange={(e) => setSpeakerService(e.target.value)} placeholder="media_player.play_media" />
      </Field>
      <Field label="应用对外地址（电视经 HA 面板打开时必填）">
        <input className="input" value={publicBaseUrl} onChange={(e) => setPublicBaseUrl(e.target.value)} placeholder="http://192.168.0.14:3423" />
      </Field>
      <div style={rowStyle}>
        <button className="btn btn-primary" onClick={persist}>保存</button>
      </div>
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}

/** Home Assistant 直连：默认走 Supervisor 注入，仅 401 时才需要手填 */
export function HACard({ initial, onChanged }: { initial: SettingsState['ha']; onChanged: Changed }) {
  const { api } = useStatus();
  const [url, setUrl] = useState(initial.url ?? '');
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const persist = async () => {
    setErr(''); setMsg('');
    // 地址留空 = 恢复 Supervisor：同时清掉直连令牌，避免只清一半导致 HA 半边停采
    const ha = url.trim()
      ? { url, token: token || undefined }
      : { url: null, token: null };
    const r = await save(api, { ha });
    if (!r.ok) { setErr(r.error ?? '保存失败'); return; }
    setMsg('已保存，采集器会自动用新配置重连');
    await onChanged();
  };

  return (
    <Card title="Home Assistant" hint={initial.direct ? '直连模式' : 'Supervisor 自动连接'}>
      <p className="card-hint">
        默认由 Supervisor 自动注入地址和令牌，不需要填写。仅当容器日志出现 HA 401 时，才改填下面的直连地址和长期访问令牌。
      </p>
      <Field label="HA 地址（留空 = 回到 Supervisor）">
        <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.0.10:8123" />
      </Field>
      <Field label={`长期访问令牌${initial.direct ? '（已保存，留空沿用）' : ''}`}>
        <input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="eyJhbGciOi..." />
      </Field>
      <div style={rowStyle}>
        <button className="btn btn-primary" onClick={persist}>保存</button>
      </div>
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}

/** 大模型分析：OpenAI 兼容接口，打开看板时自动分析当天内容 */
export function LlmCard({ initial, onChanged }: { initial: SettingsState['llm']; onChanged: Changed }) {
  const { api } = useStatus();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(initial.model ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  // 保存前先验证一次：地址/Key/模型是否真的能通
  const test = async () => {
    setTesting(true); setErr(''); setMsg('');
    try {
      const res = await api('/api/settings/llm/test', {
        method: 'POST',
        body: JSON.stringify({
          baseUrl: baseUrl.trim() || undefined,
          apiKey: apiKey.trim() || undefined,   // 留空则用已保存的 Key
          model: model.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data?.error ?? `连接失败（${res.status}）`); return; }
      setMsg(`连接正常：${data.model ?? model}，耗时 ${data.latencyMs ?? '?'} ms`);
    } finally { setTesting(false); }
  };

  const persist = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await save(api, {
        llm: {
          enabled,
          baseUrl: baseUrl.trim() || null,
          apiKey: apiKey.trim() || undefined,   // 留空沿用已保存密钥
          model: model.trim() || null,
        },
      });
      if (!r.ok) { setErr(r.error ?? '保存失败'); return; }
      setApiKey('');
      setMsg('已保存，打开电视看板时会自动分析');
      await onChanged();
    } finally { setBusy(false); }
  };

  return (
    <Card title="大模型分析" hint={initial.configured ? '已配置' : '未配置'}>
      <p className="card-hint">
        填 OpenAI 兼容接口（DeepSeek、通义、智谱、月之暗面等）。配置后打开电视看板会自动分析当天任务与设备数据；不配置则使用规则建议。分析在服务端完成，不需要电脑常开。
      </p>
      <label style={{ ...rowStyle, fontSize: 12 }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        打开看板时自动分析
      </label>
      <Field label="接口地址">
        <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" />
      </Field>
      <Field label={`API Key${initial.configured ? '（已保存，留空沿用）' : ''}`}>
        <input className="input" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." />
      </Field>
      <Field label="模型名称">
        <input className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="deepseek-chat" />
      </Field>
      <div style={rowStyle}>
        <button className="btn" onClick={test} disabled={testing || busy}>
          {testing ? '测试中…' : '测试连接'}
        </button>
        <button className="btn btn-primary" onClick={persist} disabled={busy || testing}>{busy ? '保存中…' : '保存'}</button>
      </div>
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}

/** 访问令牌 */
export function TokenCard({ initial, onChanged }: { initial: SettingsState['auth']; onChanged: Changed }) {
  const { api, setToken } = useStatus();
  const [boardToken, setBoardToken] = useState('');
  const [tvToken, setTvToken] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const saveBoard = async () => {
    setErr(''); setMsg('');
    if (boardToken.trim().length < 8) { setErr('令牌至少 8 位'); return; }
    const res = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ boardToken }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data?.error ?? '保存失败'); return; }
    if (data.boardToken) setToken(data.boardToken);   // 本机立即切换到新令牌
    setBoardToken('');
    setMsg('主看板令牌已更新，本页已自动切换');
    await onChanged();
  };

  const saveTv = async () => {
    setErr(''); setMsg('');
    const r = await save(api, { tvToken: tvToken || null });
    if (!r.ok) { setErr(r.error ?? '保存失败'); return; }
    setTvToken('');
    setMsg(tvToken ? '电视看板令牌已更新' : '电视看板令牌已清除（局域网免鉴权）');
    await onChanged();
  };

  return (
    <Card title="访问令牌" hint={`主看板${initial.boardTokenCustomized ? '已自定义' : '使用启动令牌'} · 电视${initial.tvTokenConfigured ? '已设令牌' : '免鉴权'}`}>
      <Field label="主看板新令牌（至少 8 位，留空不改）">
        <input className="input" type="password" value={boardToken} onChange={(e) => setBoardToken(e.target.value)} placeholder="新令牌" />
      </Field>
      <div style={rowStyle}>
        <button className="btn" onClick={saveBoard}>更新主看板令牌</button>
      </div>
      <Field label="电视看板令牌（留空并保存 = 清除）">
        <input className="input" type="password" value={tvToken} onChange={(e) => setTvToken(e.target.value)} placeholder="TV 令牌" />
      </Field>
      <div style={rowStyle}>
        <button className="btn" onClick={saveTv}>更新电视令牌</button>
      </div>
      {msg && <p style={okStyle}>{msg}</p>}
      {err && <p style={errStyle}>{err}</p>}
    </Card>
  );
}
