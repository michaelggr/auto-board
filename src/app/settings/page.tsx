'use client';
import { useCallback, useEffect, useState } from 'react';
import { useStatus } from '@/components/Status';
import {
  HACard, LastfmCard, MijiaCard, NavidromeCard, PlayCard, TickTickCard, TokenCard,
  type SettingsState,
} from './cards';

// 设置页：全部配置都在这里完成，保存后立即生效
export default function SettingsPage() {
  const { api } = useStatus();
  const [state, setState] = useState<SettingsState | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await api('/api/settings');
    if (res.ok) setState(await res.json() as SettingsState);
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  // 滴答 OAuth 回调会带 ?ticktick=ok|error&message=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('ticktick');
    if (!result) return;
    if (result === 'ok') {
      setNotice({ kind: 'ok', text: '滴答清单授权成功' });
      void load();
    } else {
      setNotice({ kind: 'err', text: `滴答授权失败：${params.get('message') ?? '未知错误'}` });
    }
    window.history.replaceState(null, '', '/settings');   // 清掉查询参数，刷新不再提示
  }, [load]);

  return (
    <main className="page">
      <div className="page-head">
        <h1 className="page-title">设置</h1>
        <span className="page-sub">授权与配置在这里完成，保存后立即生效，无需重启应用</span>
      </div>

      {notice && (
        <section className="card" style={{ borderColor: notice.kind === 'ok' ? 'rgba(52,211,153,0.4)' : 'rgba(248,113,113,0.4)' }}>
          <p style={{ color: notice.kind === 'ok' ? 'var(--ok)' : 'var(--danger)', fontSize: 13 }}>{notice.text}</p>
        </section>
      )}

      {!state ? (
        <p className="card-hint">加载中…</p>
      ) : (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))' }}>
          <MijiaCard initial={state.mijia} onChanged={load} />
          <TickTickCard initial={state.ticktick} onChanged={load} />
          <LastfmCard initial={state.lastfm} onChanged={load} />
          <NavidromeCard initial={state.navidrome} onChanged={load} />
          <PlayCard initial={state.play} onChanged={load} />
          <HACard initial={state.ha} onChanged={load} />
          <TokenCard initial={state.auth} onChanged={load} />
        </div>
      )}
    </main>
  );
}
