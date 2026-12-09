import { AlertCircle, CheckCircle2, FileBarChart2, Plus, StopCircle, X } from 'lucide-react';
import type { RunDetailResponse, RunRecord } from '../../shared/types.ts';

interface RunCompleteModalProps {
  run: RunRecord;
  detail: RunDetailResponse | null;
  liveTotals: { requests: number; errors: number };
  errorMessage?: string | null;
  onClose: () => void;
  onViewReport: (runId: string) => void;
  onCreateNewTest: () => void;
}

export function RunCompleteModal({
  run,
  detail,
  liveTotals,
  errorMessage,
  onClose,
  onViewReport,
  onCreateNewTest,
}: RunCompleteModalProps) {
  const report = detail?.report ?? null;
  const totalRequests = report?.headline.totalRequests ?? liveTotals.requests;
  const totalErrors = report
    ? report.endpoints.reduce((sum, ep) => sum + ep.errorCount, 0)
    : liveTotals.errors;
  const errorRatePct = report
    ? report.headline.errorRatePct
    : totalRequests > 0
      ? (totalErrors / totalRequests) * 100
      : 0;

  const isCompleted = run.status === 'completed';
  const isCancelled = run.status === 'cancelled';

  const title = isCompleted
    ? 'Test Complete'
    : isCancelled
      ? 'Test Stopped'
      : 'Test Failed';

  const verdictText =
    report?.verdict ?? (isCompleted ? 'Completed' : isCancelled ? 'Stopped' : 'Failed');

  const verdictColor =
    verdictText === 'Pass' || verdictText === 'Completed'
      ? 'text-emerald-700'
      : verdictText === 'Warn' || verdictText === 'Stopped'
        ? 'text-amber-700'
        : 'text-rose-700';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-complete-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg shrink-0 ${
                isCompleted
                  ? 'bg-emerald-50 text-emerald-600'
                  : isCancelled
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-rose-50 text-rose-600'
              }`}
            >
              {isCompleted ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : isCancelled ? (
                <StopCircle className="w-5 h-5" />
              ) : (
                <AlertCircle className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h2 id="run-complete-title" className="text-base font-bold text-slate-900">
                {title}
              </h2>
              <div className="text-xs text-slate-600 truncate">{run.scenarioName}</div>
              <div className="text-[11px] font-mono text-slate-500 truncate">
                {report && report.endpoints.length > 1
                  ? `${report.endpoints.length} endpoints in thread group`
                  : `${run.scenarioSnapshot.method} ${run.scenarioSnapshot.targetUrl}`}{' '}
                · {run.engineUsed === 'jmeter-5.6.3' ? 'Apache JMeter 5.6.3' : 'HTTP Engine'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close test completion dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/60">
            <div className="p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500">Requests</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                {totalRequests.toLocaleString()}
              </div>
            </div>
            <div className="p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500">Error Rate</div>
              <div
                className={`text-base font-bold font-mono tabular-nums ${
                  errorRatePct > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {errorRatePct.toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {totalErrors.toLocaleString()} failed
              </div>
            </div>
            <div className="p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500">p95 Latency</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                {report ? `${report.headline.p95Ms} ms` : '—'}
              </div>
            </div>
            <div className="p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500">Verdict</div>
              <div className={`text-base font-bold ${verdictColor}`}>{verdictText}</div>
            </div>
          </div>

          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
              {errorMessage}
            </div>
          )}

          {report?.verdictSummary && (
            <p className="text-xs text-slate-600 leading-relaxed">{report.verdictSummary}</p>
          )}

          {report && report.errorBreakdown.length > 0 && (
            <div className="p-3 bg-rose-50/80 border border-rose-200 rounded-lg text-xs text-rose-800 space-y-1">
              <div className="font-semibold">Top Failure Reason</div>
              <div className="font-mono break-all">
                {report.errorBreakdown[0].sampleMessage} ({report.errorBreakdown[0].count}x)
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onCreateNewTest}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Create New Test
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              Back to Builder
            </button>
            {(isCompleted || report) && (
              <button
                type="button"
                onClick={() => onViewReport(run.id)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap shrink-0"
              >
                <FileBarChart2 className="w-3.5 h-3.5" />
                View Full Report
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
