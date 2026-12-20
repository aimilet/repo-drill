/**
 * 原生交互组件：统计对比图表（基于 ECharts）。
 * 支持 bar / line / pie / radar 四种视图，并通过 ResizeObserver 自适应容器尺寸。
 */

import type { ChartWidgetData } from '@codelearn/shared';
import * as echarts from 'echarts';
import React, { useEffect, useRef } from 'react';

interface Props {
  data: ChartWidgetData;
}

export const ChartWidget: React.FC<Props> = ({ data }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el);

    let option: echarts.EChartsOption;
    if (data.chartType === 'pie') {
      const firstSeries = data.series[0];
      const pieData = firstSeries.data.map((point, idx) =>
        typeof point === 'number'
          ? { name: data.categories?.[idx] ?? `项 ${idx + 1}`, value: point }
          : point,
      );
      option = {
        tooltip: { trigger: 'item' },
        legend: { bottom: 0, type: 'scroll' },
        series: [
          {
            name: firstSeries.name,
            type: 'pie',
            radius: ['36%', '68%'],
            center: ['50%', '45%'],
            data: pieData,
          },
        ],
      };
    } else if (data.chartType === 'radar') {
      const indicators = (data.categories ?? []).map((name) => ({ name }));
      option = {
        tooltip: {},
        legend: { bottom: 0 },
        radar: { indicator: indicators.length > 0 ? indicators : [{ name: '指标' }] },
        series: [
          {
            type: 'radar',
            data: data.series.map((s) => ({
              name: s.name,
              value: s.data.map((v) => (typeof v === 'number' ? v : v.value)),
            })),
          },
        ],
      };
    } else {
      option = {
        tooltip: { trigger: 'axis' },
        legend: { bottom: 0, type: 'scroll' },
        grid: { left: 44, right: 20, top: 20, bottom: 42 },
        xAxis: {
          type: 'category',
          data:
            data.categories ??
            data.series[0].data.map((v, i) => (typeof v === 'number' ? `${i + 1}` : v.name)),
        },
        yAxis: { type: 'value' },
        series: data.series.map((s) => ({
          name: s.name,
          type: data.chartType === 'line' ? 'line' : 'bar',
          smooth: data.chartType === 'line',
          data: s.data.map((v) => (typeof v === 'number' ? v : v.value)),
        })),
      };
    }

    instance.setOption(option);

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, [data]);

  return (
    <div className="space-y-2">
      {data.description && <p className="text-xs text-slate-600">{data.description}</p>}
      <div ref={containerRef} className="h-[300px] w-full" />
    </div>
  );
};
