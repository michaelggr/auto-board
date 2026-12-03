'use client';
import { useCallback, useEffect, useState } from 'react';
import { useStatus } from '@/components/Status';
import type { Insights } from '@/lib/queries';

const fmt = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—';
const SOURCE_NAME: Record<string, string> = { ha: 'Home Assistant', geek: '米家极客版' };
const srcName = (s: string) => SOURCE_NAME[s] ?? s;

/** 健康分 → 语义色（≥80 绿 / ≥50 黄 / 其余红） */
const scoreClass = (score: number) =>
  score >= 80 ? 'badge-ok' : score >= 50 ? 'badge-warn' : 'badge-danger';

/** 通用表格外壳：空数据时显示占位，避免页面出现大片空白 */
function DataCard({
  title, hint, empty, children,
}: {
  title: string; hint?: string; empty?: string; children?: React.ReactNode;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        {hint && <span className="card-hint">{hint}</span>}
      </div>
      {empty
        ? <div className="empty">{empty}</div>
        : <div style={{ overflowX: 'auto' }}>{children}</div>}
    </section>
  );
}

export default function StatsPage() {
  const { api, health } = useStatus();
  const [ins, setIns] = useState<Insights | null>(null);
  const load = useCallback(async () => {
    const r = await api('/api/insights');
    if (r.ok) setIns(await r.json());
  }, [api]);

  useEffect(() => {
    load();
    const onSync = () => load();                            // 极客版连接成功后立即刷新洞察
    window.addEventListener('ab:sync', onSync);
    return () => window.removeEventListener('ab:sync', onSync);
  }, [load]);
  if (!ins) return <div className="page"><p className="muted">加载中…</p></div>;

  // 断线时统计来自陈旧数据，卡片上明确标注
  const isConnected = (source: string) =>
    !health || (source === 'ha' ? health.ha.connected : health.geek.status === 'connected');

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">统计</h1>
        <span className="page-sub">健康分 / 覆盖率 / 异常规则洞察</span>
      </header>

      {/* 健康分 + 覆盖率（设计 §7） */}
      <section className="kpi-grid">
        {ins.health.map((h) => (
          <div className="kpi" key={h.source}>
            <div className="kpi-head">
              <span className="kpi-name">{srcName(h.source)} · 健康分</span>
              {!isConnected(h.source)
                ? <span className="badge badge-warn">未连接</span>
                : <span className={`badge ${scoreClass(h.score)}`}>
                    {h.score >= 80 ? '良好' : h.score >= 50 ? '注意' : '异常'}
                  </span>}
            </div>
            <div className="kpi-value">
              {isConnected(h.source) ? h.score : '—'}<span className="kpi-unit">/ 100</span>
            </div>
            <div className="bar-row">
              <div className={`bar${isConnected(h.source) && h.score < 50 ? ' warn' : ''}`}>
                <i style={{ width: `${isConnected(h.source) ? Math.max(0, Math.min(100, h.score)) : 0}%` }} />
              </div>
            </div>
          </div>
        ))}
        {ins.coverage.map((c) => {
          const pct = c.total ? Math.round((c.active / c.total) * 100) : 0;
          return (
            <div className="kpi" key={`cov-${c.source}`}>
              <div className="kpi-head">
                <span className="kpi-name">{srcName(c.source)} · 30 天覆盖率</span>
                <span className={`badge ${isConnected(c.source) ? 'badge-muted' : 'badge-warn'}`}>
                  {isConnected(c.source) ? `${c.active}/${c.total} 条` : '未连接'}
                </span>
              </div>
              <div className="kpi-value">
                {isConnected(c.source) ? pct : '—'}<span className="kpi-unit">% 规则有触发</span>
              </div>
              <div className="bar-row">
                <div className={`bar${isConnected(c.source) && pct < 50 ? ' warn' : ''}`}>
                  <i style={{ width: `${isConnected(c.source) ? pct : 0}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </section>

      {/* 僵尸 / 幽灵（设计 §6.4） */}
      <DataCard
        title="僵尸规则"
        hint="启用中且 30 天零触发"
        empty={ins.zombies.length === 0 ? '无僵尸规则' : undefined}
      >
        {ins.zombies.length > 0 && (
          <table className="table">
            <thead><tr><th>源</th><th>规则</th><th>最近触发</th></tr></thead>
            <tbody>{ins.zombies.map((z) => (
              <tr key={`${z.source}|${z.key}`}>
                <td><span className="badge badge-muted">{z.source === 'ha' ? 'HA' : '极客版'}</span></td>
                <td className="ev-name">{z.name}</td>
                <td className="num muted">{z.lastTriggered ? fmt(z.lastTriggered) : '从未触发'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </DataCard>

      <DataCard
        title="幽灵规则"
        hint="清单中已删除但历史仍在"
        empty={ins.ghosts.length === 0 ? '无幽灵规则' : undefined}
      >
        {ins.ghosts.length > 0 && (
          <table className="table">
            <thead><tr><th>源</th><th>规则</th><th>删除时间</th><th>最后触发</th></tr></thead>
            <tbody>{ins.ghosts.map((g) => (
              <tr key={`${g.source}|${g.key}`}>
                <td><span className="badge badge-muted">{g.source === 'ha' ? 'HA' : '极客版'}</span></td>
                <td className="ev-name">{g.name}</td>
                <td className="num muted">{fmt(g.deletedAt)}</td>
                <td className="num muted">{fmt(g.lastTriggered)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </DataCard>

      {/* 抖动（简版：间隔中位数 < 60s） */}
      <DataCard
        title="抖动嫌疑"
        hint="最近触发间隔中位数 < 60s"
        empty={ins.jitter.length === 0 ? '无抖动嫌疑规则' : undefined}
      >
        {ins.jitter.length > 0 && (
          <table className="table">
            <thead><tr><th>源</th><th>规则</th><th>中位间隔</th><th>样本数</th></tr></thead>
            <tbody>{ins.jitter.map((j) => (
              <tr key={`${j.source}|${j.key}`}>
                <td><span className="badge badge-muted">{j.source === 'ha' ? 'HA' : '极客版'}</span></td>
                <td className="ev-name">{j.name}</td>
                <td className="num"><span className="badge badge-warn">{(j.medianGapMs / 1000).toFixed(1)}s</span></td>
                <td className="num muted">{j.recentCount}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </DataCard>

      {/* 设备依赖度（基于极客版 cfg 快照解析） */}
      <DataCard
        title="设备依赖度"
        hint="极客版 · Top 50"
        empty={ins.deviceDeps.length === 0 ? '无数据（需极客版清单同步）' : undefined}
      >
        {ins.deviceDeps.length > 0 && (
          <table className="table">
            <thead><tr><th>设备</th><th>被引用次数</th><th>引用规则</th></tr></thead>
            <tbody>{ins.deviceDeps.map((d) => (
              <tr key={d.did}>
                <td className="ev-name">{d.name}</td>
                <td className="num"><span className="badge badge-muted">{d.rules.length}</span></td>
                <td className="muted">{d.rules.join('、')}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </DataCard>

      {/* 变更时间线（cfg hash 变化才落行） */}
      <DataCard
        title="变更时间线"
        hint="配置指纹变化才记录"
        empty={ins.changes.length === 0 ? '无变更记录' : undefined}
      >
        {ins.changes.length > 0 && (
          <table className="table">
            <thead><tr><th>时间</th><th>源</th><th>规则</th><th>配置指纹</th></tr></thead>
            <tbody>{ins.changes.map((c, i) => (
              <tr key={`${c.source}|${c.key}|${c.capturedAt}|${i}`}>
                <td className="num muted">{fmt(c.capturedAt)}</td>
                <td><span className="badge badge-muted">{c.source === 'ha' ? 'HA' : '极客版'}</span></td>
                <td className="ev-name">{c.name}</td>
                <td><code className="mono">{c.hash.slice(0, 8)}</code></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </DataCard>
    </div>
  );
}
