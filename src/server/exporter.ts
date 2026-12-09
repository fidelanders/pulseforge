import type { ReportModel, RunRecord } from '../shared/types.ts';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateJunitXml(run: RunRecord, report: ReportModel): string {
  const failures = report.findings.filter((f) => f.severity === 'fail').length;
  const tests = report.findings.length;
  const cases = report.findings
    .map((f) => {
      if (f.severity === 'fail') {
        return `    <testcase classname="pulseforge.${esc(run.scenarioType)}" name="${esc(f.ruleName)}" time="${report.headline.durationSeconds}">
      <failure message="${esc(f.title)}" type="SLOBreach">${esc(f.explanation)}\nEvidence: ${esc(JSON.stringify(f.evidence))}</failure>
    </testcase>`;
      }
      return `    <testcase classname="pulseforge.${esc(run.scenarioType)}" name="${esc(f.ruleName)}" time="${report.headline.durationSeconds}" />`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${esc(run.scenarioName)}" tests="${tests}" failures="${failures}" errors="0" skipped="0" time="${report.headline.durationSeconds}" timestamp="${esc(run.startedAt)}">
${cases}
</testsuite>
`;
}

export function generateStaticHtmlReport(run: RunRecord, report: ReportModel): string {
  const verdictColor =
    report.verdict === 'Pass'
      ? '#16a34a'
      : report.verdict === 'Warn'
        ? '#d97706'
        : report.verdict === 'Fail'
          ? '#dc2626'
          : '#475569';

  const findingsHtml = report.findings
    .map(
      (f) => `
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin-bottom:10px;background:#fff;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="color:#0f172a;font-size:14px;">${esc(f.title)}</strong>
          <span style="font-size:12px;font-weight:600;text-transform:uppercase;color:${
            f.severity === 'fail'
              ? '#dc2626'
              : f.severity === 'warn'
                ? '#d97706'
                : '#16a34a'
          };">${esc(f.severity)}</span>
        </div>
        <p style="margin:0 0 8px;color:#334155;font-size:13px;line-height:1.5;">${esc(f.explanation)}</p>
        <code style="display:block;background:#f8fafc;padding:8px 10px;border-radius:6px;font-size:12px;color:#475569;">${esc(JSON.stringify(f.evidence))}</code>
      </div>`,
    )
    .join('\n');

  const aiSection = report.aiNarrative
    ? `
      <h2 style="font-size:16px;margin:28px 0 12px;color:#0f172a;">AI Engineering Brief (${esc(report.aiNarrative.model)})</h2>
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:16px;background:#fff;">
        <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#1e293b;">${esc(report.aiNarrative.plainLanguageVerdict)}</p>
        <strong style="font-size:13px;color:#0f172a;">Prioritized Next Steps</strong>
        <ul style="margin:6px 0 12px;padding-left:20px;font-size:13px;color:#334155;">
          ${report.aiNarrative.prioritizedNextSteps.map((s) => `<li style="margin-bottom:4px;">${esc(s)}</li>`).join('')}
        </ul>
      </div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PulseForge Report — ${esc(run.scenarioName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background:#f8fafc; color:#0f172a; margin:0; padding:32px; }
    .container { max-width: 960px; margin: 0 auto; }
    .grid { display:grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap:12px; margin:20px 0; }
    .metric { background:#fff; border:1px solid #e2e8f0; border-radius:8px; padding:14px; }
    .metric-label { font-size:12px; color:#64748b; margin-bottom:4px; }
    .metric-value { font-size:22px; font-weight:700; font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
  <div class="container">
    <div style="font-size:12px;color:#64748b;margin-bottom:6px;">${esc(run.scenarioType.toUpperCase())} TEST · ${esc(run.targetUrl)} · ${esc(run.startedAt)}</div>
    <h1 style="margin:0 0 16px;font-size:24px;">${esc(run.scenarioName)}</h1>
    <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:18px 20px;display:flex;align-items:center;gap:16px;">
      <div style="font-size:22px;font-weight:700;color:${verdictColor};min-width:110px;">${esc(report.verdict)}</div>
      <div style="font-size:14px;color:#334155;line-height:1.5;">${esc(report.verdictSummary)}</div>
    </div>
    <div class="grid">
      <div class="metric"><div class="metric-label">p95 Response Time</div><div class="metric-value">${report.headline.p95Ms} ms</div></div>
      <div class="metric"><div class="metric-label">Error Rate</div><div class="metric-value">${report.headline.errorRatePct}%</div></div>
      <div class="metric"><div class="metric-label">Avg / Peak Throughput</div><div class="metric-value">${report.headline.avgRps} / ${report.headline.peakRps} req/s</div></div>
      <div class="metric"><div class="metric-label">Total Requests</div><div class="metric-value">${report.headline.totalRequests}</div></div>
      <div class="metric"><div class="metric-label">p99 Tail Latency</div><div class="metric-value">${report.headline.p99Ms} ms</div></div>
      <div class="metric"><div class="metric-label">Peak Virtual Users</div><div class="metric-value">${report.headline.peakUsers}</div></div>
    </div>
    <h2 style="font-size:16px;margin:24px 0 12px;">Deterministic Findings</h2>
    ${findingsHtml}
    ${aiSection}
  </div>
</body>
</html>`;
}
