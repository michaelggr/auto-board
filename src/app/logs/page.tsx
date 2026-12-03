'use client';
import { useCallback, useEffect, useState } from 'react';
import { useStatus } from '@/components/Status';
import type { EventRow } from '@/lib/queries';

const fmt = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
const KIND_LABEL: Record<string, string> = {
  rule: '规则', device: '设备', action: '动作', trigger: '触发',
  state: '状态', other: '其他', parse_error: '解析失败', throttled: '已限流',
};

/** 单列事件行：极客版组内行（lineNo>0）缩进，raw 可点击展开 */
function EventItem({ e }: { e: EventRow }) {
  const [open, setOpen] = useState(false);
  const indent = e.source === 'geek' && e.line_no !== null && e.line_no > 0;
  const isError = e.kind === 'parse_error';
  const isDim = e.kind === 'throttled';
  return (
    <div className={`ev${indent ? ' indent' : ''}${isError ? ' error' : ''}${isDim ? ' dim' : ''}`}>
      <span className="ev-time">{fmt(e.ts)}</span>
      <span className="ev-source">[{e.source === 'ha' ? 'HA' : '极客'}]</span>
      <span className="badge badge-muted">{KIND_LABEL[e.kind] ?? e.kind}</span>
      <span className="ev-name">{e.name ?? e.key}</span>
      {e.raw && <span className="ev-raw">{e.raw.split('\n')[0]}</span>}
      {e.raw && e.raw.includes('\n') && (
        <button className="btn btn-sm" onClick={() => setOpen(!open)} style={{ marginLeft: 'auto' }}>
          {open ? '收起' : '展开'}
        </button>
      )}
      {open && <pre className="ev-pre">{e.raw}</pre>}
    </div>
  );
}

/** 空白态：区分"暂无事件"与"本地过滤为空" */
function EmptyHint({ filtered }: { filtered: boolean }) {
  return <div className="empty">{filtered ? '没有匹配关键字的事件' : '暂无事件，等待采集器写入'}</div>;
}

export default function LogsPage() {
  const { api } = useStatus();
  const [lane, setLane] = useState<'merged' | 'sideBySide'>('sideBySide');
  const [merged, setMerged] = useState<EventRow[]>([]);
  const [left, setLeft] = useState<EventRow[]>([]);
  const [right, setRight] = useState<EventRow[]>([]);
  const [q, setQ] = useState('');                 // 本地关键字过滤（前端过滤，无服务端搜索）
  const LIMIT = 100;                              // 面板内单列 100 条足够，减少 DOM 与请求体积

  // 注意：load 不能依赖 merged/left/right，否则 setState → load 变化 → effect 重跑，
  // 会形成无限请求循环（曾把服务端 CPU 打满）。翻页起点由点击时传入。
  const load = useCallback(async (since: number, append: boolean) => {
    const p = new URLSearchParams({ limit: String(LIMIT), since: String(since) });
    if (lane === 'sideBySide') p.set('lane', 'sideBySide');
    const r = await api(`/api/events?${p}`);
    if (!r.ok) return;
    const body = await r.json();
    if (lane === 'sideBySide') {
      const dedup = (old: EventRow[], fresh: EventRow[]) =>
        [...fresh.filter((f) => !old.some((o) => o.id === f.id)), ...old];   // 幂等追加（按 id 去重）
      if (append) {
        setLeft((old) => dedup(old, body.left ?? []));
        setRight((old) => dedup(old, body.right ?? []));
      } else { setLeft(body.left ?? []); setRight(body.right ?? []); }
    } else if (append) {
      setMerged((old) => [...(body.rows ?? []).filter((f: EventRow) => !old.some((o) => o.id === f.id)), ...old]);
    } else {
      setMerged(body.rows ?? []);
    }
  }, [api, lane]);

  useEffect(() => {
    load(Date.now(), false);
    const t = setInterval(() => load(Date.now(), false), 10_000);   // 10s 拉新事件
    const onSync = () => load(Date.now(), false);                    // 输码成功后立即刷新双泳道
    window.addEventListener('ab:sync', onSync);
    return () => { clearInterval(t); window.removeEventListener('ab:sync', onSync); };
  }, [load]);

  /** 加载更早：以当前列表最旧时间戳为 since，避免 load 依赖列表状态 */
  const loadEarlier = () => {
    const all = lane === 'merged' ? merged : [...left, ...right];
    const oldest = all.length ? Math.min(...all.map((e) => e.ts)) : Date.now();
    load(oldest, true);
  };

  const filter = (rows: EventRow[]) => rows.filter((e) =>
    !q || (e.name ?? '').includes(q) || (e.raw ?? '').includes(q) || e.key.includes(q));

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">日志流水</h1>
        <span className="page-sub">每 10 秒拉取新事件 · 单次最多 {LIMIT} 条</span>
      </header>

      <div className="toolbar">
        <div className="seg">
          <button className={lane === 'sideBySide' ? 'on' : ''} onClick={() => setLane('sideBySide')}>双泳道对照</button>
          <button className={lane === 'merged' ? 'on' : ''} onClick={() => setLane('merged')}>单列合并</button>
        </div>
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="本地过滤（名称 / 内容）"
          style={{ width: 240 }}
        />
      </div>

      {lane === 'merged' ? (
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">全部事件</h2>
            <span className="card-hint">{filter(merged).length} 条</span>
          </div>
          <div className="ev-list">
            {filter(merged).length === 0 && <EmptyHint filtered={!!q} />}
            {filter(merged).map((e) => <EventItem key={e.id} e={e} />)}
          </div>
          <button className="btn" onClick={loadEarlier} style={{ marginTop: 12 }}>加载更早</button>
        </section>
      ) : (
        <div className="grid-2">
          {/* 左 = 极客版，右 = HA（设计 §6.3：同一时间窗对齐、互相印证） */}
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">米家极客版</h2>
              <span className="card-hint">{filter(left).length} 条</span>
            </div>
            <div className="ev-list">
              {filter(left).length === 0 && <EmptyHint filtered={!!q} />}
              {filter(left).map((e) => <EventItem key={e.id} e={e} />)}
            </div>
            <button className="btn" onClick={loadEarlier} style={{ marginTop: 12 }}>加载更早</button>
          </section>
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Home Assistant</h2>
              <span className="card-hint">{filter(right).length} 条</span>
            </div>
            <div className="ev-list">
              {filter(right).length === 0 && <EmptyHint filtered={!!q} />}
              {filter(right).map((e) => <EventItem key={e.id} e={e} />)}
            </div>
            <button className="btn" onClick={loadEarlier} style={{ marginTop: 12 }}>加载更早</button>
          </section>
        </div>
      )}
    </div>
  );
}
