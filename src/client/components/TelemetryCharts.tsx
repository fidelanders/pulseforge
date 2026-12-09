import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { TimeSeriesSample } from '../../shared/types.ts';

interface TelemetryChartsProps {
  samples: TimeSeriesSample[];
  p95ThresholdMs?: number;
  height?: number;
}

export function TelemetryCharts({ samples, p95ThresholdMs, height = 270 }: TelemetryChartsProps) {
  const latencyRef = useRef<HTMLDivElement | null>(null);
  const throughputRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!latencyRef.current || !throughputRef.current) return;

    const latencyChart = echarts.init(latencyRef.current);
    const throughputChart = echarts.init(throughputRef.current);

    const xLabels = samples.map((s) => `${s.secondOffset}s`);
    const p50 = samples.map((s) => s.p50Ms);
    const p95 = samples.map((s) => s.p95Ms);
    const p99 = samples.map((s) => s.p99Ms);
    const users = samples.map((s) => s.activeUsers);
    const rps = samples.map((s) => s.rps);
    const errRate = samples.map((s) => s.errorRatePct);
    const cpuPct = samples.map((s) => s.generatorCpuPct);

    const latencyOption: echarts.EChartsOption = {
      animation: false,
      grid: { top: 36, right: 52, bottom: 28, left: 52 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 12, fontFamily: 'JetBrains Mono, monospace' },
      },
      legend: {
        top: 2,
        left: 0,
        textStyle: { color: '#475569', fontSize: 11 },
        itemWidth: 12,
        itemHeight: 8,
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
      },
      yAxis: [
        {
          type: 'value',
          name: 'ms',
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          splitLine: { lineStyle: { color: '#f1f5f9' } },
          axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
        {
          type: 'value',
          name: 'VUs',
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          splitLine: { show: false },
          axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
      ],
      series: [
        {
          name: 'p50 Latency',
          type: 'line',
          data: p50,
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 2, color: '#0284c7' },
        },
        {
          name: 'p95 Latency',
          type: 'line',
          data: p95,
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#2563eb' },
          markLine: p95ThresholdMs
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { type: 'dashed', color: '#dc2626', width: 1.2 },
                label: {
                  formatter: `SLO ${p95ThresholdMs} ms`,
                  color: '#dc2626',
                  fontSize: 10,
                },
                data: [{ yAxis: p95ThresholdMs }],
              }
            : undefined,
        },
        {
          name: 'p99 Latency',
          type: 'line',
          data: p99,
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dotted', color: '#d97706' },
        },
        {
          name: 'Active Users',
          type: 'line',
          yAxisIndex: 1,
          data: users,
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#94a3b8' },
          areaStyle: { color: 'rgba(148, 163, 184, 0.10)' },
        },
      ],
    };

    const throughputOption: echarts.EChartsOption = {
      animation: false,
      grid: { top: 36, right: 52, bottom: 28, left: 52 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 12, fontFamily: 'JetBrains Mono, monospace' },
      },
      legend: {
        top: 2,
        left: 0,
        textStyle: { color: '#475569', fontSize: 11 },
        itemWidth: 12,
        itemHeight: 8,
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
      },
      yAxis: [
        {
          type: 'value',
          name: 'req/s',
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          splitLine: { lineStyle: { color: '#f1f5f9' } },
          axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
        {
          type: 'value',
          name: '%',
          max: 100,
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          splitLine: { show: false },
          axisLabel: { color: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        },
      ],
      series: [
        {
          name: 'Throughput (req/s)',
          type: 'bar',
          data: rps,
          barMaxWidth: 18,
          itemStyle: { color: '#16a34a', borderRadius: [2, 2, 0, 0] },
        },
        {
          name: 'Error Rate (%)',
          type: 'line',
          yAxisIndex: 1,
          data: errRate,
          showSymbol: false,
          lineStyle: { width: 2, color: '#dc2626' },
        },
        {
          name: 'Generator CPU (%)',
          type: 'line',
          yAxisIndex: 1,
          data: cpuPct,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: '#64748b' },
        },
      ],
    };

    latencyChart.setOption(latencyOption);
    throughputChart.setOption(throughputOption);

    const observer = new ResizeObserver(() => {
      latencyChart.resize();
      throughputChart.resize();
    });
    observer.observe(latencyRef.current);
    observer.observe(throughputRef.current);

    return () => {
      observer.disconnect();
      latencyChart.dispose();
      throughputChart.dispose();
    };
  }, [samples, p95ThresholdMs]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="text-sm font-semibold text-slate-900">Response Time Percentiles & Virtual Users</h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {samples.length}s window
          </span>
        </div>
        <div ref={latencyRef} style={{ height }} className="w-full" />
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="text-sm font-semibold text-slate-900">Throughput, Error Rate & Generator CPU</h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            1s buckets
          </span>
        </div>
        <div ref={throughputRef} style={{ height }} className="w-full" />
      </div>
    </div>
  );
}
