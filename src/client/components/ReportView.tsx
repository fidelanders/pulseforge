import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileCode2,
  Pin,
  Printer,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AiNarrative,
  ReportModel,
  RunDetailResponse,
  VerdictType,
} from '../../shared/types.ts';
import { TelemetryCharts } from './TelemetryCharts.tsx';

interface ReportViewProps {
  detail: RunDetailResponse | null;
  loading: boolean;
  aiEnabled: boolean;
  onPinBaseline: (runId: string) => Promise<void>;
  onNarrativeSaved: (runId: string, narrative: AiNarrative) => void;
}

export function ReportView({
  detail,
  loading,
  aiEnabled,
  onPinBaseline,
  onNarrativeSaved,
}: ReportViewProps) {
  const [detailTab, setDetailTab] = useState<'charts' | 'endpoints' | 'errors' | 'artifacts'>('charts');
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [redactionPreview, setRedactionPreview] = useState<string | null>(null);
  const [showRedaction, setShowRedaction] = useState(false);

  useEffect(() => {
    setAiError(null);
    setRedactionPreview(null);
    setShowRedaction(false);
  }, [detail?.run.id]);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-4">
        <div className="h-6 w-48 bg-slate-100 rounded animate-pulse" />
        <div className="h-20 bg-slate-100 rounded animate-pulse" />
        <div className="grid grid-cols-3 gap-4">
          <div className="h-20 bg-slate-100 rounded animate-pulse" />
          <div className="h-20 bg-slate-100 rounded animate-pulse" />
          <div className="h-20 bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
        <h2 className="text-base font-semibold text-slate-900">No Report Selected</h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Run a scenario from the Test Builder or select a completed run from Run History to inspect its four-layer report.
        </p>
      </div>
    );
  }

  if (!detail.report) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-4">
        <div className="text-xs text-slate-500 capitalize">
          {detail.run.scenarioType} test · {detail.run.status}
        </div>
        <h2 className="text-lg font-semibold text-slate-900">{detail.run.scenarioName}</h2>
        <p className="text-sm text-slate-600">
          This run ended with status <span className="font-medium">{detail.run.status}</span> before any completed HTTP samples were recorded.
        </p>
        <pre className="p-3 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto">
          {detail.run.cliCommand}
        </pre>
        {detail.logPreview && (
          <div>
            <div className="text-xs font-medium text-slate-700 mb-1.5">Backend Execution Log</div>
            <pre className="p-3 bg-slate-50 border border-slate-200 text-slate-800 rounded-md text-xs font-mono max-h-72 overflow-auto whitespace-pre-wrap">
              {detail.logPreview}
            </pre>
          </div>
        )}
      </div>
    );
  }

  const { run, report, jmxPreview, logPreview } = detail;
  const h = report.headline;
  const totalErrorCount = report.endpoints.reduce((sum, ep) => sum + ep.errorCount, 0);

  const verdictStyles: Record<VerdictType, { border: string; text: string; bg: string }> = {
    Pass: { border: 'border-green-200', text: 'text-green-700', bg: 'bg-green-50' },
    Warn: { border: 'border-amber-200', text: 'text-amber-700', bg: 'bg-amber-50' },
    Fail: { border: 'border-red-200', text: 'text-red-700', bg: 'bg-red-50' },
    Inconclusive: { border: 'border-slate-300', text: 'text-slate-700', bg: 'bg-slate-100' },
  };
  const vStyle = verdictStyles[report.verdict];

  const handleLoadRedactionPreview = async () => {
    if (showRedaction && redactionPreview) {
      setShowRedaction(false);
      return;
    }
    const res = await fetch(`/api/runs/${run.id}/ai-preview`);
    const json = await res.json();
    setRedactionPreview(JSON.stringify(json, null, 2));
    setShowRedaction(true);
  };

  const handleGenerateAi = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch(`/api/runs/${run.id}/ai-insights`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setAiError(data.error || 'Failed to generate AI insights.');
      } else {
        onNarrativeSaved(run.id, data as AiNarrative);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Network error requesting AI insights.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Metadata & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="capitalize font-medium text-slate-700">{run.scenarioType} test</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-indigo-700">
              {run.engineUsed === 'jmeter-5.6.3' ? 'Apache JMeter 5.6.3' : 'HTTP Engine'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{run.scenarioSnapshot.method} {run.targetUrl}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{new Date(run.startedAt).toLocaleString()}</span>
            {run.isBaseline && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-blue-700">Pinned Baseline</span>
              </>
            )}
          </div>
          <h1 className="text-xl font-bold text-slate-900">{run.scenarioName}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => onPinBaseline(run.id)}
            disabled={run.isBaseline}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Pin className="w-3.5 h-3.5" />
            {run.isBaseline ? 'Baseline Set' : 'Set as Baseline'}
          </button>
          <a
            href={`/api/runs/${run.id}/export/html`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Share HTML
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Layer 1: Verdict */}
      <section className={`border rounded-xl p-5 ${vStyle.bg} ${vStyle.border}`}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className={`text-2xl font-display font-bold tracking-tight min-w-32 ${vStyle.text}`}>
            {report.verdict}
          </div>
          <p className="text-sm text-slate-800 leading-relaxed">{report.verdictSummary}</p>
        </div>
      </section>

      {/* Baseline not comparable: explain why, and hide the deltas */}
      {report.baselineComparison?.blockedReason && (
        <section className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-3 text-xs text-amber-900">
          <span className="font-semibold">Baseline not comparable vs. {report.baselineComparison.baselineName}:</span>{' '}
          {report.baselineComparison.blockedReason}. Deltas are hidden.
        </section>
      )}

      {/* Optional Baseline Regression Comparison */}
      {report.baselineComparison && !report.baselineComparison.blockedReason && (
        <section className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-700">
            <span className="font-semibold">Baseline Comparison vs. {report.baselineComparison.baselineName}:</span>{' '}
            {report.baselineComparison.regressed ? (
              <span className="text-red-700 font-medium">Regression detected</span>
            ) : (
              <span className="text-green-700 font-medium">Within baseline bounds</span>
            )}
          </div>
          <div className="flex items-center gap-5 text-xs font-mono tabular-nums">
            <span>
              p95 delta: {report.baselineComparison.p95DeltaMs >= 0 ? '+' : ''}
              {report.baselineComparison.p95DeltaMs} ms ({report.baselineComparison.p95DeltaPct >= 0 ? '+' : ''}
              {report.baselineComparison.p95DeltaPct}%)
            </span>
            <span>
              Error delta: {report.baselineComparison.errorRateDeltaPct >= 0 ? '+' : ''}
              {report.baselineComparison.errorRateDeltaPct}%
            </span>
            <span>
              RPS delta: {report.baselineComparison.rpsDeltaPct >= 0 ? '+' : ''}
              {report.baselineComparison.rpsDeltaPct}%
            </span>
          </div>
        </section>
      )}

      {/* Layer 2: Headline Numbers (5-6 Key Figures) */}
      <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 border-t-2 border-t-blue-500 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1">p95 Response Time</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700">
            {h.p95Ms} ms
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            SLO &lt; {run.scenarioSnapshot.slos.p95MaxMs} ms
          </div>
        </div>

        <div className="bg-white border border-slate-200 border-t-2 border-t-rose-500 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1">Error Rate</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums ${
              h.errorRatePct > run.scenarioSnapshot.slos.errorRateMaxPct
                ? 'text-rose-600'
                : 'text-emerald-700'
            }`}
          >
            {h.errorRatePct}%
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {totalErrorCount.toLocaleString()} failed · SLO &lt; {run.scenarioSnapshot.slos.errorRateMaxPct}%
          </div>
        </div>

        <div className="bg-white border border-slate-200 border-t-2 border-t-emerald-500 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1">Peak Throughput</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
            {h.peakRps} req/s
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Avg {h.avgRps} req/s
          </div>
        </div>

        <div className="bg-white border border-slate-200 border-t-2 border-t-amber-500 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1">p99 Tail Latency</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700">
            {h.p99Ms} ms
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Median {h.p50Ms} ms
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 mb-1">Total Requests</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900">
            {h.totalRequests.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {h.durationSeconds}s duration
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 mb-1">
            {h.degradationUsers !== null
              ? 'Degradation Point'
              : h.recoverySeconds !== null
                ? 'Spike Recovery'
                : h.latencyDriftMsPerMin !== null
                  ? 'Latency Drift'
                  : 'Peak Users'}
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900">
            {h.degradationUsers !== null
              ? `${h.degradationUsers} VUs`
              : h.recoverySeconds !== null
                ? `${h.recoverySeconds}s`
                : h.latencyDriftMsPerMin !== null
                  ? `${h.latencyDriftMsPerMin >= 0 ? '+' : ''}${h.latencyDriftMsPerMin} ms/m`
                  : `${h.peakUsers} VUs`}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Peak {h.peakUsers} VUs
          </div>
        </div>
      </section>

      {/* Layer 3: Deterministic Findings */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-slate-900">Deterministic Analysis Findings</h2>
          <span className="text-xs text-slate-500">
            {report.findings.length} checks evaluated
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {report.findings.map((f) => {
            const isOpen = !!expandedEvidence[f.id];
            const Icon =
              f.severity === 'fail'
                ? XCircle
                : f.severity === 'warn'
                  ? AlertTriangle
                  : CheckCircle2;
            const iconColor =
              f.severity === 'fail'
                ? 'text-red-600'
                : f.severity === 'warn'
                  ? 'text-amber-600'
                  : 'text-green-600';

            return (
              <div key={f.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-2.5">
                    <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-slate-900">{f.title}</div>
                      <p className="text-xs text-slate-600 leading-relaxed">{f.explanation}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className={`text-xs font-semibold uppercase ${iconColor}`}>
                      {f.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEvidence((prev) => ({ ...prev, [f.id]: !prev[f.id] }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 no-print"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      Evidence
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <pre className="ml-6 p-3 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-700 overflow-x-auto">
                    {JSON.stringify(f.evidence, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Optional Grounded AI Insights Panel */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">AI Insights</h2>
            <p className="text-xs text-slate-500">
              Grounded strictly in computed metrics and findings. Raw request/response bodies are never sent.
            </p>
          </div>
          {aiEnabled && (
            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={handleLoadRedactionPreview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                {showRedaction ? 'Hide Payload Preview' : 'Preview Sent Data'}
              </button>
              <button
                type="button"
                onClick={handleGenerateAi}
                disabled={aiLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {aiLoading
                  ? 'Analyzing...'
                  : report.aiNarrative
                    ? 'Regenerate Brief'
                    : 'Generate AI Brief'}
              </button>
            </div>
          )}
        </div>

        {showRedaction && redactionPreview && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700">
              Exact Redacted JSON Payload Sent to Gemini
            </div>
            <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-700 max-h-60 overflow-auto">
              {redactionPreview}
            </pre>
          </div>
        )}

        {aiError && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex flex-wrap items-center justify-between gap-3">
            <span>{aiError}</span>
            {aiEnabled && (
              <button
                type="button"
                onClick={handleGenerateAi}
                disabled={aiLoading}
                className="px-2.5 py-1 font-semibold text-rose-800 bg-white border border-rose-300 hover:bg-rose-100 rounded-md shrink-0 disabled:opacity-50"
              >
                {aiLoading ? 'Retrying...' : 'Retry Brief'}
              </button>
            )}
          </div>
        )}

        {!aiEnabled && (
          <p className="text-xs text-slate-500">
            AI insights are disabled in Settings. Enable them anytime to generate plain-language summaries from deterministic findings.
          </p>
        )}

        {aiEnabled && !report.aiNarrative && !aiError && (
          <p className="text-xs text-slate-500">
            Inspect the redacted payload above or click Generate AI Brief for a stakeholder explanation and prioritized next steps.
          </p>
        )}

        {report.aiNarrative && (
          <div className="space-y-4 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-500 font-mono">
              {report.aiNarrative.provider} · {report.aiNarrative.model} · Prompt {report.aiNarrative.promptVersion}
            </div>
            <p className="text-sm text-slate-800 leading-relaxed">
              {report.aiNarrative.plainLanguageVerdict}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">Prioritized Next Steps</h3>
                <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                  {report.aiNarrative.prioritizedNextSteps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">Suggested Follow-Up Tests</h3>
                <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                  {report.aiNarrative.suggestedFollowUpTests.map((test, i) => (
                    <li key={i}>{test}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Layer 4: Engineering Drill-Down */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 no-print">
          <div className="flex items-center gap-6">
            {[
              { id: 'charts', label: 'Time-Series Charts' },
              { id: 'endpoints', label: `Endpoints (${report.endpoints.length})` },
              { id: 'errors', label: `Error Breakdown (${report.errorBreakdown.length})` },
              { id: 'artifacts', label: 'JMX, JTL & CI Exports' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDetailTab(t.id as typeof detailTab)}
                className={`pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === t.id
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {detailTab === 'charts' && (
          <TelemetryCharts
            samples={report.samples}
            p95ThresholdMs={run.scenarioSnapshot.slos.p95MaxMs}
          />
        )}

        {detailTab === 'endpoints' && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium text-right">Requests</th>
                  <th className="py-2.5 px-4 font-medium text-right">Errors</th>
                  <th className="py-2.5 px-4 font-medium text-right">Avg (ms)</th>
                  <th className="py-2.5 px-4 font-medium text-right">p95 (ms)</th>
                  <th className="py-2.5 px-4 font-medium text-right">p99 (ms)</th>
                  <th className="py-2.5 px-4 font-medium text-right">Max (ms)</th>
                  <th className="py-2.5 px-4 font-medium text-right">Avg RPS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {report.endpoints.map((ep) => (
                  <tr key={ep.label} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-slate-900 font-medium">{ep.label}</td>
                    <td className="py-2.5 px-4 text-right">{ep.totalRequests}</td>
                    <td className="py-2.5 px-4 text-right">
                      {ep.errorCount} ({ep.errorRatePct}%)
                    </td>
                    <td className="py-2.5 px-4 text-right">{ep.avgMs}</td>
                    <td className="py-2.5 px-4 text-right">{ep.p95Ms}</td>
                    <td className="py-2.5 px-4 text-right">{ep.p99Ms}</td>
                    <td className="py-2.5 px-4 text-right">{ep.maxMs}</td>
                    <td className="py-2.5 px-4 text-right">{ep.avgRps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {detailTab === 'errors' && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            {report.errorBreakdown.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">No HTTP, timeout, or assertion errors occurred in this run.</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 px-4 font-medium">Category</th>
                    <th className="py-2.5 px-4 font-medium">Code</th>
                    <th className="py-2.5 px-4 font-medium text-right">Count</th>
                    <th className="py-2.5 px-4 font-medium">Sample Failure Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                  {report.errorBreakdown.map((err, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 capitalize font-sans text-slate-700">
                        {err.type.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-red-700 font-medium">{err.code}</td>
                      <td className="py-2.5 px-4 text-right">{err.count}</td>
                      <td className="py-2.5 px-4 text-slate-600">{err.sampleMessage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {detailTab === 'artifacts' && (
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={`/api/runs/${run.id}/export/jtl`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                Download Raw JTL (CSV)
              </a>
              <a
                href={`/api/runs/${run.id}/export/jmx`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Download Plan (.jmx)
              </a>
              <a
                href={`/api/runs/${run.id}/export/junit`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                Export JUnit XML (CI)
              </a>
              <a
                href={`/api/runs/${run.id}/export/json`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </a>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-700 mb-1.5">Executed Equivalent CLI Command</div>
              <pre className="p-3 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto">
                {run.cliCommand}
              </pre>
            </div>
            {logPreview && (
              <div>
                <div className="text-xs font-medium text-slate-700 mb-1.5">Backend Execution Log</div>
                <pre className="p-3 bg-slate-50 border border-slate-200 text-slate-800 rounded-md text-xs font-mono max-h-72 overflow-auto whitespace-pre-wrap">
                  {logPreview}
                </pre>
              </div>
            )}
            <div>
              <div className="text-xs font-medium text-slate-700 mb-1.5">Generated JMeter 5.6.3 Plan</div>
              <pre className="p-3 bg-slate-50 border border-slate-200 text-slate-800 rounded-md text-xs font-mono max-h-72 overflow-auto">
                {jmxPreview}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
