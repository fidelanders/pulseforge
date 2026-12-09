import { useMemo, useState } from 'react';
import { ArrowRight, GitCompare, Pin, Search, Trash2 } from 'lucide-react';
import type { HeadlineMetrics, RunRecord, ScenarioType, VerdictType } from '../../shared/types.ts';

export interface RunListItem extends RunRecord {
  verdict: VerdictType | null;
  headline: HeadlineMetrics | null;
}

interface HistoryViewProps {
  runs: RunListItem[];
  onOpenReport: (runId: string) => void;
  onPinBaseline: (runId: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export function HistoryView({
  runs,
  onOpenReport,
  onPinBaseline,
  onDeleteRun,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ScenarioType>('all');
  const [compareIds, setCompareIds] = useState<[string | null, string | null]>([null, null]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (typeFilter !== 'all' && r.scenarioType !== typeFilter) return false;
      if (
        q &&
        !r.scenarioName.toLowerCase().includes(q) &&
        !r.targetUrl.toLowerCase().includes(q) &&
        !r.id.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [runs, search, typeFilter]);

  const toggleCompare = (runId: string) => {
    setCompareIds(([a, b]) => {
      if (a === runId) return [b, null];
      if (b === runId) return [a, null];
      if (!a) return [runId, b];
      return [a, runId];
    });
  };

  const runA = runs.find((r) => r.id === compareIds[0]);
  const runB = runs.find((r) => r.id === compareIds[1]);

  const verdictTextClass = (verdict: VerdictType | null) => {
    if (verdict === 'Pass') return 'text-green-700 font-semibold';
    if (verdict === 'Warn') return 'text-amber-700 font-semibold';
    if (verdict === 'Fail') return 'text-red-700 font-semibold';
    return 'text-slate-600 font-medium';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Run History & Comparison</h1>
          <p className="text-sm text-slate-600">
            Compare completed runs side-by-side or pin a baseline run to detect regressions automatically.
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-3">
        <div className="relative flex-1 min-w-60">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by scenario name, URL, or run ID..."
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(['all', 'load', 'stress', 'soak', 'spike'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1 text-xs font-medium capitalize rounded transition-colors whitespace-nowrap shrink-0 ${
                typeFilter === t
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Side-by-Side Comparison Matrix */}
      {runA?.headline && runB?.headline && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <GitCompare className="w-4 h-4 text-blue-600" />
              Side-by-Side Comparison
            </div>
            <button
              type="button"
              onClick={() => setCompareIds([null, null])}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Clear selection
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-medium">Metric</th>
                  <th className="py-2 px-4 font-medium">
                    {runA.scenarioName} ({runA.id.slice(0, 8)})
                  </th>
                  <th className="py-2 px-4 font-medium">
                    {runB.scenarioName} ({runB.id.slice(0, 8)})
                  </th>
                  <th className="py-2 pl-4 font-medium text-right">Delta (B vs A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {[
                  {
                    label: 'p95 Latency (ms)',
                    a: runA.headline.p95Ms,
                    b: runB.headline.p95Ms,
                    unit: 'ms',
                    lowerBetter: true,
                  },
                  {
                    label: 'p99 Latency (ms)',
                    a: runA.headline.p99Ms,
                    b: runB.headline.p99Ms,
                    unit: 'ms',
                    lowerBetter: true,
                  },
                  {
                    label: 'Error Rate (%)',
                    a: runA.headline.errorRatePct,
                    b: runB.headline.errorRatePct,
                    unit: '%',
                    lowerBetter: true,
                  },
                  {
                    label: 'Average RPS',
                    a: runA.headline.avgRps,
                    b: runB.headline.avgRps,
                    unit: 'req/s',
                    lowerBetter: false,
                  },
                  {
                    label: 'Peak RPS',
                    a: runA.headline.peakRps,
                    b: runB.headline.peakRps,
                    unit: 'req/s',
                    lowerBetter: false,
                  },
                ].map((row) => {
                  const diff = Number((row.b - row.a).toFixed(2));
                  const regressed = row.lowerBetter ? diff > 0 : diff < 0;
                  return (
                    <tr key={row.label}>
                      <td className="py-2 pr-4 font-sans text-slate-700">{row.label}</td>
                      <td className="py-2 px-4">
                        {row.a} {row.unit}
                      </td>
                      <td className="py-2 px-4">
                        {row.b} {row.unit}
                      </td>
                      <td
                        className={`py-2 pl-4 text-right font-medium ${
                          diff === 0
                            ? 'text-slate-500'
                            : regressed
                              ? 'text-red-600'
                              : 'text-green-600'
                        }`}
                      >
                        {diff > 0 ? `+${diff}` : diff} {row.unit}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Runs Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <h2 className="text-sm font-semibold text-slate-900">No Recorded Runs</h2>
            <p className="text-xs text-slate-500">
              Execute a scenario from the Test Builder to store results, telemetry samples, and reports here.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2.5 px-4 font-medium">Compare</th>
                <th className="py-2.5 px-4 font-medium">Scenario</th>
                <th className="py-2.5 px-4 font-medium">Type</th>
                <th className="py-2.5 px-4 font-medium">Verdict</th>
                <th className="py-2.5 px-4 font-medium text-right">p95 (ms)</th>
                <th className="py-2.5 px-4 font-medium text-right">Errors</th>
                <th className="py-2.5 px-4 font-medium text-right">Avg RPS</th>
                <th className="py-2.5 px-4 font-medium">Started</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((run) => {
                const isSelected = compareIds.includes(run.id);
                return (
                  <tr key={run.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!run.headline}
                        onChange={() => toggleCompare(run.id)}
                        aria-label={`Select ${run.scenarioName} for comparison`}
                        className="rounded border-slate-300"
                      />
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">
                        {run.scenarioName}
                        {run.isBaseline && (
                          <span className="ml-2 text-blue-600 font-normal">· Baseline</span>
                        )}
                      </div>
                      <div className="text-slate-500 font-mono truncate max-w-xs">
                        {run.targetUrl}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 capitalize text-slate-700">{run.scenarioType}</td>
                    <td className={`py-2.5 px-4 ${verdictTextClass(run.verdict)}`}>
                      {run.verdict ?? run.status}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {run.headline ? `${run.headline.p95Ms}` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {run.headline ? `${run.headline.errorRatePct}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {run.headline ? `${run.headline.avgRps}` : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(run.startedAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {run.headline && (
                          <button
                            type="button"
                            onClick={() => onPinBaseline(run.id)}
                            disabled={run.isBaseline}
                            title="Pin as baseline"
                            className="p-1 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteRun(run.id)}
                          title="Delete run"
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        {run.headline && (
                          <button
                            type="button"
                            onClick={() => onOpenReport(run.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 rounded whitespace-nowrap shrink-0"
                          >
                            Report
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
