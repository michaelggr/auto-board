'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardData } from '@/lib/board';
import type { TaskItem } from '@/lib/taskView';
import './tv.css';

const TV_TOKEN_KEY = 'tv_token';
const THEME_KEY = 'tv_theme';

// 主题清单：id 对应 tv.css 里的 .tv-root[data-theme=...]，name 显示在切换面板上
const THEMES = [
  { id: 'cyber', name: '赛博朋克' },
  { id: 'space', name: '深空' },
  { id: 'night', name: '暗夜' },
  { id: 'sunset', name: '落日' },
  { id: 'day', name: '日间' },
  { id: 'arcade', name: '街机' },
  { id: 'terminal', name: '终端' },
  { id: 'vapor', name: '蒸汽波' },
  { id: 'paper', name: '纸感' },
  { id: 'brass', name: '蒸汽朋克' },
  { id: 'gold', name: '黑金' },
] as const;
type ThemeId = (typeof THEMES)[number]['id'];

/** 读上次选择的主题；值非法或首次访问时回落到赛博朋克 */
function readTheme(): ThemeId {
  const saved = localStorage.getItem(THEME_KEY);
  return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : 'cyber';
}

function readToken(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get('token');
  if (fromUrl) {
    localStorage.setItem(TV_TOKEN_KEY, fromUrl);
    return fromUrl;
  }
  return localStorage.getItem(TV_TOKEN_KEY);
}

/** 任务分组：逾期用红色、今天用高亮；每组限量，避免电视一屏塞不下 */
function TaskGroup({ title, tone, items, limit = 4 }: { title: string; tone: string; items: TaskItem[]; limit?: number }) {
  if (items.length === 0) return null;
  return (
    <div className={`tv-task-group tone-${tone}`}>
      <h3>{title}</h3>
      <ul>
        {items.slice(0, limit).map((t) => (
          <li key={t.id} className={`tv-task p${t.priority}`}>
            <i className="tv-task-dot" />
            <div>
              <p className="tv-task-title">{t.title}</p>
              <p className="tv-task-meta">
                {t.projectName} · {t.dueLabel}
                {t.progress ? ` · ${t.progress.done}/${t.progress.total}` : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 环境读数：温度/湿度/PM2.5/CO₂，按健康程度着色 */
function EnvPanel({ data }: { data: BoardData }) {
  if (data.devices.environment.length === 0) return null;
  return (
    <section className="tv-block">
      <h2>室内环境</h2>
      <div className="tv-env-grid">
        {data.devices.environment.map((e) => (
          <div key={e.entityId} className={`tv-env lvl-${e.level}`}>
            <span>{e.kind}</span>
            <b>
              {e.value}
              <i>{e.unit}</i>
            </b>
            <small>{e.name}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 用电：当前功率 + 今日用电（后者需要 HA 能源统计，暂无历史时只显示功率） */
function EnergyPanel({ energy }: { energy: BoardData['energy'] }) {
  if (energy.totalPowerW === null && energy.todayKwh === null) return null;
  const hasAlert = energy.alerts.length > 0;
  return (
    <section className="tv-block">
      <h2>用电</h2>
      <div className="tv-env-grid">
        {energy.totalPowerW !== null && (
          <div className={`tv-env${hasAlert ? ' lvl-warn' : ''}`}>
            <span>当前功率</span>
            <b>
              {energy.totalPowerW}
              <i>W</i>
            </b>
            <small>{energy.totalPowerName}</small>
          </div>
        )}
        {energy.todayKwh !== null && (
          <div className={`tv-env${hasAlert ? ' lvl-warn' : ''}`}>
            <span>今日用电</span>
            <b>
              {energy.todayKwh.toFixed(1)}
              <i>kWh</i>
            </b>
            <small>
              {energy.avg7dKwh !== null ? `近 7 日均 ${energy.avg7dKwh.toFixed(1)}` : energy.energyName}
            </small>
          </div>
        )}
      </div>
    </section>
  );
}

function DevicePanel({ data }: { data: BoardData }) {
  return (
    <section className="tv-block">
      <h2>家电状态</h2>
      {data.devices.appliances.length === 0 && <p className="tv-empty">暂无家电状态</p>}
      <ul className="tv-dev-list">
        {data.devices.appliances.map((a) => (
          <li key={a.entityId}>
            <i className={a.on ? 'on' : 'off'} />
            <span>{a.name}</span>
            <em>{a.detail ?? a.label}</em>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 告警区：用电异常 + AI 设备备注 + 规则告警 + 离线名单，每条附处理建议 */
function AlertPanel({ data }: { data: BoardData }) {
  const aiNotes = data.ai?.deviceNotes ?? [];
  const alerts = [...data.energy.alerts, ...data.devices.alerts].slice(0, 4);
  const offline = data.devices.offline;
  const empty = alerts.length === 0 && aiNotes.length === 0 && offline.length === 0;
  return (
    <section className="tv-block">
      <h2>需要注意</h2>
      {empty && <p className="tv-empty ok">设备状态正常</p>}
      <ul className="tv-alerts">
        {alerts.map((a, i) => (
          <li key={`${a.entityId ?? ''}-${i}`} className={`lvl-${a.severity}`}>
            <b>{a.title}</b>
            {a.detail && <span>{a.detail}</span>}
            {a.fix && <em className="tv-fix">建议：{a.fix}</em>}
          </li>
        ))}
        {offline.length > 0 && (
          <li className="lvl-mid">
            <b>{data.devices.unavailable} 个设备离线</b>
            <span>{offline.slice(0, 3).map((d) => d.name).join('、')}</span>
            <em className="tv-fix">建议：检查供电与网络，或重启设备</em>
          </li>
        )}
        {aiNotes.map((n) => (
          <li key={n} className="lvl-mid">
            <b>{n}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 今日一听：直接用电视/投影播放（页面打开自动开始），不经过 HA 音箱 */
function MusicCard({
  music,
  token,
}: {
  music: { artist: string; title: string; reason?: string; image?: string } | null;
  token: string | null;
}) {
  const [state, setState] = useState<'loading' | 'playing' | 'paused' | 'err'>('loading');
  const [error, setError] = useState('');
  const [src, setSrc] = useState('');
  const [source, setSource] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requested = useRef(false);

  // 向服务端要当天的音频地址（B 站优先，相对路径经看板同源代理）
  const loadTrack = useCallback(async () => {
    setState('loading');
    setError('');
    try {
      const res = await fetch('/api/tv/track', {
        headers: token ? { 'x-tv-token': token } : {},
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        setState('err');
        setError(String(data.error ?? `无法获取音频（${res.status}）`));
        return;
      }
      setSrc(String(data.url));
      setSource(String(data.source ?? ''));
    } catch {
      setState('err');
      setError('网络异常，无法获取音频');
    }
  }, [token]);

  // 页面打开时只自动播放一次；之后 60 秒数据刷新不会重播
  useEffect(() => {
    if (requested.current || !music) return;
    requested.current = true;
    void loadTrack();
  }, [music, loadTrack]);

  // 拿到地址后自动开播（App 已允许无手势媒体播放）
  useEffect(() => {
    if (!src) return;
    const a = audioRef.current;
    if (!a) return;
    a.play().then(() => setState('playing')).catch(() => setState('paused'));
  }, [src]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a || !src) { void loadTrack(); return; }
    if (a.paused) {
      a.play().then(() => setState('playing')).catch(() => {
        setState('err');
        setError('浏览器拦截了自动播放，请再点一次');
      });
    } else {
      a.pause();
      setState('paused');
    }
  };

  if (!music) return null;
  const sourceLabel = source === 'bilibili' ? 'B 站'
    : source === 'local' ? '本地库'
      : source === 'artist' ? '同艺术家'
        : source === 'preview' ? '30 秒试听' : '';
  const label = state === 'loading' ? '准备中…' : state === 'playing' ? '暂停' : state === 'paused' ? '播放' : '重试';
  const note = state === 'err' ? error
    : state === 'playing' ? `正在播放${sourceLabel ? ` · ${sourceLabel}` : ''}`
      : music.reason;
  return (
    <section className="tv-music">
      <audio
        ref={audioRef}
        src={src || undefined}
        preload="auto"
        onEnded={() => setState('paused')}
        onError={() => { if (src) { setState('err'); setError('音频加载失败'); } }}
      />
      <div className="tv-music-cover">
        <i />
        {music.image && (
          <img src={music.image} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        )}
      </div>
      <div className="tv-music-info">
        <span className="tv-music-tag">今日一听</span>
        <b>{music.title}</b>
        <span className="tv-music-artist">{music.artist}</span>
        {note ? <small className={state === 'err' ? 'err' : state === 'playing' ? 'ok' : ''}>{note}</small> : null}
      </div>
      <button
        className={`tv-music-play state-${state}`}
        onClick={toggle}
        disabled={state === 'loading'}
      >
        {label}
      </button>
    </section>
  );
}

function Footer({ data }: { data: BoardData }) {  const updated = new Date(data.generatedAt).toLocaleTimeString('zh-CN', { hour12: false });
  return (
    <footer className="tv-foot">
      <span>今日自动化触发 <b>{data.automation.todayTotal.toLocaleString()}</b> 次</span>
      <span className={data.automation.haConnected ? 'ok' : 'bad'}>
        HA {data.automation.haConnected ? '已连接' : '未连接'}
      </span>
      <span className={data.automation.geekStatus === 'connected' ? 'ok' : 'bad'}>
        极客版 {data.automation.geekStatus === 'connected' ? '已连接' : '未连接'}
      </span>
      <span>更新于 {updated}</span>
      <span className="tv-foot-hint">{data.tv.refreshSec}s 自动刷新</span>
    </footer>
  );
}

export default function TvPage() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState('');
  const [clock, setClock] = useState('');
  const [theme, setTheme] = useState<ThemeId>('cyber');
  const [themeOpen, setThemeOpen] = useState(false);
  const analyzeRequested = useRef(false);   // 防止同一次打开重复触发分析

  useEffect(() => {
    setToken(readToken());
    setTheme(readTheme());
    setReady(true);
  }, []);

  // 选中主题后立即生效并记住，刷新、重启投影都不丢
  const pickTheme = useCallback((id: ThemeId) => {
    setTheme(id);
    localStorage.setItem(THEME_KEY, id);
    setThemeOpen(false);
  }, []);

  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const load = useCallback(async () => {
    const headers: Record<string, string> = token ? { 'x-tv-token': token } : {};
    try {
      const res = await fetch('/api/tv', { headers, cache: 'no-store' });
      if (res.status === 401) {
        setError('TV_TOKEN 无效，请在地址后加 ?token=你的令牌');
        return;
      }
      if (!res.ok) {
        setError(`看板数据加载失败（${res.status}）`);
        return;
      }
      setData(await res.json());
      setError('');
    } catch {
      setError('网络异常，稍后自动重试');
    }
  }, [token]);

  useEffect(() => {
    if (!ready) return;
    load();
    const id = setInterval(load, (data?.tv.refreshSec ?? 60) * 1000);
    return () => clearInterval(id);
  }, [ready, load, data?.tv.refreshSec]);

  // 打开看板时让服务端用大模型分析当天内容；未配置大模型时接口返回 disabled，不影响页面
  const triggerAnalyze = useCallback(() => {
    if (analyzeRequested.current) return;
    analyzeRequested.current = true;
    const headers: Record<string, string> = token ? { 'x-tv-token': token } : {};
    fetch('/api/tv/analyze?async=1', { method: 'POST', headers }).catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!ready) return;
    triggerAnalyze();
  }, [ready, triggerAnalyze]);

  // 从别的输入源切回电视页面时视为「重新打开」，再分析一次
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      analyzeRequested.current = false;
      triggerAnalyze();
      load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [triggerAnalyze, load]);

  const rootRef = useRef<HTMLDivElement | null>(null);

  // 内容比屏幕高时逐步缩小字号（写入 --tv-scale），保证所有内容都完整显示
  const fitContent = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    // 判断是否还有被裁掉的内容：整页或任一列的内容高度超过可视高度
    const overflows = () => {
      if (root.scrollHeight > root.clientHeight + 1) return true;
      for (const col of root.querySelectorAll<HTMLElement>('.tv-col')) {
        if (col.scrollHeight > col.clientHeight + 1) return true;
      }
      return false;
    };
    // 先复位到最大字号，再往下找仍然放得下的最大档（0.95 → 0.55）
    root.style.setProperty('--tv-scale', '1');
    for (let i = 1; i <= 9; i++) {
      const scale = (1 - i * 0.05).toFixed(2);
      root.style.setProperty('--tv-scale', scale);
      if (!overflows()) return;
    }
  }, []);

  // 数据刷新（含 AI 结果到达）或切换主题（字体宽度变化）后重新自适应
  useLayoutEffect(() => {
    fitContent();
  }, [data, theme, fitContent]);

  // 窗口尺寸变化（投分辨率调整）后重新自适应
  useEffect(() => {
    const onResize = () => fitContent();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fitContent]);

  if (!data) {
    return (
      <div className="tv-root tv-center" data-theme={theme}>
        <p className="tv-loading">{error || '正在加载今日看板…'}</p>
      </div>
    );
  }

  const { tasks } = data;
  const aiAdvice = data.ai?.advice ?? [];
  const advice = aiAdvice.length > 0 ? aiAdvice : data.advice;
  const headline =
    data.ai?.headline ??
    (tasks.overdue.length > 0
      ? `先处理 ${tasks.overdue.length} 项逾期任务`
      : tasks.today.length > 0
        ? `今天有 ${tasks.today.length} 项任务`
        : '今天没有待办，安排点自己的事');
  const summary =
    data.ai?.summary ??
    (tasks.ok ? '任务与设备数据已更新，按下面的建议开始今天。' : `任务数据不可用：${tasks.error ?? '未知原因'}`);
  // AI 可覆盖 B 站排行榜的每日推荐；AI 推荐没有封面，页面会自动退回渐变唱片
  const music = data.ai?.music
    ? { artist: data.ai.music.artist, title: data.ai.music.title, reason: data.ai.music.reason }
    : data.music.pick;

  return (
    <div className="tv-root" ref={rootRef} data-theme={theme}>
      <header className="tv-head">
        <div>
          <p className="tv-greet">{data.greeting}</p>
          <p className="tv-date">
            {data.dateLabel} · {data.weekdayLabel}
          </p>
        </div>
        <div className="tv-clock">{clock}</div>
      </header>

      <main className="tv-grid">
        <section className="tv-col">
          <div className="tv-col-head">
            <h2>今日任务</h2>
            <span>
              {tasks.openCount} 项未完成 · 已完成 {tasks.doneToday}
            </span>
          </div>
          {tasks.error && <p className="tv-empty bad">{tasks.error}</p>}
          <TaskGroup title="已逾期" tone="danger" items={tasks.overdue} limit={3} />
          <TaskGroup title="今天" tone="today" items={tasks.today} limit={5} />
          <TaskGroup title="接下来" tone="muted" items={tasks.upcoming} limit={2} />
          {tasks.ok && tasks.overdue.length + tasks.today.length + tasks.upcoming.length === 0 && (
            <p className="tv-empty ok">今天没有待办任务</p>
          )}
        </section>

        <section className="tv-col tv-ai-col">
          <div className="tv-ai-card">
            <span className="tv-ai-tag">{data.ai ? 'AI 今日建议' : '规则建议'}</span>
            <h2>{headline}</h2>
            <p>{summary}</p>
            {(data.ai?.focus?.length ?? 0) > 0 && (
              <ol className="tv-focus">
                {data.ai!.focus.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ol>
            )}
          </div>
          <ul className="tv-advice">
            {advice.slice(0, 4).map((a, i) => (
              <li key={`${a.title}-${i}`} className={`lvl-${a.level}`}>
                <i />
                <div>
                  <b>{a.title}</b>
                  {a.detail && <span>{a.detail}</span>}
                  {a.auto && <em className="tv-auto">自动化：{a.auto}</em>}
                </div>
              </li>
            ))}
          </ul>
          <MusicCard music={music} token={token} />
        </section>

        <section className="tv-col">
          <EnvPanel data={data} />
          <EnergyPanel energy={data.energy} />
          <DevicePanel data={data} />
          <AlertPanel data={data} />
        </section>
      </main>

      <Footer data={data} />
      {error && <div className="tv-error">{error}</div>}
      <div className={`tv-theme-wrap${themeOpen ? ' open' : ''}`}>
        <button className="tv-theme-btn" onClick={() => setThemeOpen((v) => !v)} title="切换主题">
          <i />
          {THEMES.find((t) => t.id === theme)?.name}
          <em>▾</em>
        </button>
        {themeOpen && (
          <div className="tv-theme-panel">
            {THEMES.map((t) => (
              <button
                key={t.id}
                data-t={t.id}
                className={`tv-theme-item${t.id === theme ? ' active' : ''}`}
                onClick={() => pickTheme(t.id)}
              >
                <i />
                {t.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
