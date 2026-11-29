'use client';
import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { HeatCell } from '@/lib/queries';

const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 深色主题配色（与 globals.css 变量保持一致） */
const AXIS_COLOR = '#22303f';
const TEXT_COLOR = '#8b98a5';

/** 周×小时热力：计数格 + 断档灰纹叠层（incomplete 格盖一层半透明灰点） */
export default function HeatmapChart({ cells }: { cells: HeatCell[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    chartRef.current ??= echarts.init(ref.current);      // 只 init 一次，数据变化走 setOption
    const chart = chartRef.current;
    const max = Math.max(1, ...cells.map((c) => c.count));
    chart.setOption({
      backgroundColor: 'transparent',
      textStyle: { color: TEXT_COLOR },
      tooltip: {
        position: 'top',
        backgroundColor: '#172130',
        borderColor: AXIS_COLOR,
        textStyle: { color: '#e6edf3', fontSize: 12 },
      },
      grid: { height: '64%', top: 20, left: 52, right: 20 },
      xAxis: {
        type: 'category', data: [...Array(24).keys()],
        axisLine: { lineStyle: { color: AXIS_COLOR } },
        axisLabel: { color: TEXT_COLOR, formatter: (v: string) => `${v}时` },
        axisTick: { show: false },
        splitArea: { show: true, areaStyle: { color: ['rgba(255,255,255,0.015)', 'transparent'] } },
      },
      yAxis: {
        type: 'category', data: DOW_LABELS,
        axisLine: { lineStyle: { color: AXIS_COLOR } },
        axisLabel: { color: TEXT_COLOR },
        axisTick: { show: false },
        splitArea: { show: true, areaStyle: { color: ['rgba(255,255,255,0.015)', 'transparent'] } },
      },
      visualMap: {
        min: 0, max, calculable: true, orient: 'horizontal',
        left: 'center', bottom: 0,
        textStyle: { color: TEXT_COLOR },
        inRange: { color: ['#152232', '#1c4f6e', '#2c8fc7', '#38bdf8', '#7dd3fc'] },
      },
      series: [
        {
          type: 'heatmap',
          data: cells.map((c) => [c.hour, c.dow, c.count]),
          itemStyle: { borderColor: '#121a24', borderWidth: 2, borderRadius: 3 },
          emphasis: { itemStyle: { borderColor: '#7dd3fc', borderWidth: 1 } },
        },
        {
          // 灰纹层：断档小时画半透明灰色散点（0 次触发 ≠ 未知，见三大铁律）
          type: 'scatter', symbolSize: 14, silent: false,
          itemStyle: { color: 'rgba(160,170,180,0.45)' },
          data: cells.filter((c) => c.incomplete === 1).map((c) => [c.hour, c.dow, '断档(数据未知)']),
          tooltip: { formatter: (p: any) => `${DOW_LABELS[p.value[1]]} ${p.value[0]}时：${p.value[2]}` },
        },
      ],
    });
  }, [cells]);

  useEffect(() => () => chartRef.current?.dispose(), []);  // 卸载销毁防泄漏
  return <div ref={ref} style={{ height: 380 }} />;
}
