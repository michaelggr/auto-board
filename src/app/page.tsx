'use client';
import { useCallback, useEffect, useState } from 'react';
import { useStatus } from '@/components/Status';
import HeatmapChart from '@/components/HeatmapChart';
import type { RankRow, SourceSummary, HeatCell } from '@/lib/queries';

type Window = 'day' | 'week' | 'month';
const fmt = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—';
const SOURCE_NAME: Record<string, string> = { ha: 'Home Assistant', geek: '米家极客版' };

export default function OverviewPage() {
  const { api, health } = useStatus();
  const [win, setWin] = useState<Window>('month');
  const [completeOnly, setCompleteOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);   // 排行榜默认只展示前 50，避免面板内滚动上万像素
  const [ov, setOv] = useState<{ summaries: SourceSummary[]; rank: RankRow[] } | null>(null);
  const [heat, setHeat] = useState<HeatCell[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const load = useCallback(async () => {
    const r = await api(`/api/overview?window=${win}&complete_only=${completeOnly ? 1 : 0}`);
    if (r.ok) setOv(await r.json());
    const h = await api(`/api/heatmap?window=quarter`);
    if (h.ok) setHeat(await h.json());
    setUpdatedAt(Date.now());
  }, [api, win, completeOnly]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);                    // 30s 自动刷新
    const onSync = () => load();                            // 输码成功后立即刷新，不等下一轮
    window.addEventListener('ab:sync', onSync);
    return () => { clearInterval(t); window.removeEventListener('ab:sync', onSync); };
  }, [load]);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">总览</h1>
        <span className="page-sub">
          每 30 秒自动刷新{updatedAt ? ` · 更新于 ${fmt(updatedAt)}` : ''}
        </span>
      </header>

      {/* 统计卡片：今日触发、窗口计数、同环比、活跃规则、断档 */}
      <section className="kpi-grid">
        {(ov?.summaries ?? []).map((s) => {
          const delta = s.prevWindowCount > 0
            ? Math.round(((s.windowCount - s.prevWindowCount) / s.prevWindowCount) * 100)
            : null;
          const activePct = s.totalRules ? Math.round((s.activeRules / s.totalRules) * 100) : 0;
          // 连接状态优先于数据完整度：断线时数据是陈旧的，不能标"完整"
          const connected = s.source === 'ha'
            ? health?.ha.connected !== false
            : health?.geek.status === 'connected';
          return (
            <div className="kpi" key={s.source}>
              <div className="kpi-head">
                <span className="kpi-name">{SOURCE_NAME[s.source] ?? s.source}</span>
                {!connected
                  ? <span className="badge badge-warn">未连接</span>
                  : s.incompleteHours > 0
                    ? <span className="badge badge-warn">断档 {s.incompleteHours}h</span>
                    : <span className="badge badge-ok">数据完整</span>}
              </div>
              <div className="kpi-value">
                {connected ? s.todayCount.toLocaleString() : '—'}
                <span className="kpi-unit">今日触发</span>
              </div>
              <div className="kpi-meta">
                {connected ? (
                  <>
                    <span>窗口 <b>{s.windowCount.toLocaleString()}</b> 次</span>
                    {delta !== null && (
                      <span className={delta >= 0 ? 'delta-up' : 'delta-down'}>
                        环比 {delta >= 0 ? '+' : ''}{delta}%
                      </span>
                    )}
                    <span>活跃规则 <b>{s.activeRules}</b>/{s.totalRules}</span>
                  </>
                ) : (
                  <span>会话未连接，统计已暂停</span>
                )}
              </div>
              <div className="bar-row">
                <span className="muted">活跃度</span>
                <div className={`bar${activePct < 30 ? ' warn' : ''}`}>
                  <i style={{ width: `${connected ? activePct : 0}%` }} />
                </div>
                <span className="muted">{connected ? `${activePct}%` : '—'}</span>
              </div>
            </div>
          );
        })}
      </section>

      {/* 排行榜：窗口切换 + 仅完整时段开关（设计 §6.4） */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">规则排行榜</h2>
            <span className="card-hint">按窗口触发次数排序 · 完整度低于 100% 表示存在断档</span>
          </div>
          <div className="toolbar">
            <div className="seg">
              {(['day', 'week', 'month'] as Window[]).map((w) => (
                <button key={w} className={win === w ? 'on' : ''} onClick={() => setWin(w)}>
                  {{ day: '近 1 天', week: '近 7 天', month: '近 30 天' }[w]}
                </button>
              ))}
            </div>
            <label className="check">
              <input type="checkbox" checked={completeOnly}
                onChange={(e) => setCompleteOnly(e.target.checked)} />
              仅完整时段
            </label>
          </div>
        </div>

        {(!ov?.rank || ov.rank.length === 0) ? (
          <div className="empty">暂无数据，等待采集器同步自动化清单与事件</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  {['规则', '源', '今日', '窗口计数', '完整度', '最近触发', '状态'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(showAll ? ov.rank : ov.rank.slice(0, 50)).map((r) => {
                  const completeness = Math.round(((r.windowDays - r.incompleteDays) / r.windowDays) * 100);
                  // 完整度分档着色：接近完整用绿色，轻微断档用琥珀色，明显断档才用红色
                  const level = completeness >= 99 ? 'good' : completeness >= 90 ? 'mid' : 'bad';
                  return (
                    <tr key={`${r.source}|${r.key}`}>
                      <td>
                        <span className="ev-name">{r.name}</span>
                        {r.room && <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{r.room}</span>}
                      </td>
                      <td><span className="badge badge-muted">{r.source === 'ha' ? 'HA' : '极客版'}</span></td>
                      <td className="num">{r.todayCount.toLocaleString()}</td>
                      <td className="num"><b>{r.windowCount.toLocaleString()}</b></td>
                      <td>
                        {completeness < 100 ? (
                          <div className="row">
                            <div className={`bar bar-inline ${level}`}><i style={{ width: `${completeness}%` }} /></div>
                            <span className={`badge ${level === 'bad' ? 'badge-danger' : 'badge-warn'}`}>{completeness}%</span>
                          </div>
                        ) : (
                          <span className="badge badge-ok">100%</span>
                        )}
                      </td>
                      <td className="num muted">{fmt(r.lastTriggered)}</td>
                      <td>
                        {r.enabled === 1
                          ? <span className="badge badge-ok">启用</span>
                          : r.enabled === 0
                            ? <span className="badge badge-muted">停用</span>
                            : <span className="badge badge-muted">未知</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {ov.rank.length > 50 && (
              <div style={{ marginTop: 12 }}>
                <button className="btn" onClick={() => setShowAll(!showAll)}>
                  {showAll ? '仅显示前 50 条' : `显示全部 ${ov.rank.length} 条`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 热力图 */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">触发热力图</h2>
            <span className="card-hint">近 90 天 · 周几 × 小时 · 灰点表示断档（数据未知，非 0 次）</span>
          </div>
        </div>
        <HeatmapChart cells={heat} />
      </section>
    </div>
  );
}
