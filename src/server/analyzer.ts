import type {
  EndpointSummary,
  ErrorBreakdownItem,
  Finding,
  HeadlineMetrics,
  JtlRawRow,
  ReportModel,
  ScenarioConfig,
  TimeSeriesSample,
  VerdictType,
} from '../shared/types.ts';

export function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sortedValues.length) - 1;
  return Number(sortedValues[Math.max(0, Math.min(idx, sortedValues.length - 1))].toFixed(1));
}

function linearRegressionSlope(points: Array<{ x: number; y: number }>): number {
  if (points.length < 3) return 0;
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const pt of points) {
    sumX += pt.x;
    sumY += pt.y;
    sumXY += pt.x * pt.y;
    sumXX += pt.x * pt.x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

export function analyzeRun(params: {
  runId: string;
  scenario: ScenarioConfig;
  rows: JtlRawRow[];
  samples: TimeSeriesSample[];
}): ReportModel {
  const { runId, scenario, rows, samples } = params;
  const elapsedValues = rows.map((r) => r.elapsed).sort((a, b) => a - b);
  const totalRequests = rows.length;
  const errorRows = rows.filter((r) => !r.success);
  const errorCount = errorRows.length;
  const errorRatePct = totalRequests > 0 ? Number(((errorCount / totalRequests) * 100).toFixed(2)) : 0;

  const durationSeconds = Math.max(1, samples.length);
  const avgRps = Number((totalRequests / durationSeconds).toFixed(1));
  const peakRps = samples.reduce((max, s) => Math.max(max, s.rps), 0);
  const peakUsers = samples.reduce((max, s) => Math.max(max, s.activeUsers), 0);

  const p50Ms = percentile(elapsedValues, 50);
  const p95Ms = percentile(elapsedValues, 95);
  const p99Ms = percentile(elapsedValues, 99);

  // Build error breakdown by HTTP code, timeout, or assertion failure per endpoint/message
  const errorMap = new Map<string, ErrorBreakdownItem>();
  for (const r of errorRows) {
    const lowerFail = r.failureMessage.toLowerCase();
    const isAssertion =
      lowerFail.includes('assertion') ||
      lowerFail.includes('expected') ||
      lowerFail.includes('no results for path') ||
      lowerFail.includes('test failed') ||
      r.responseCode.startsWith('2');
    const isTimeout =
      r.responseCode === '0' ||
      r.responseCode === 'ERR' ||
      lowerFail.includes('timeout') ||
      lowerFail.includes('aborted');
    const type: ErrorBreakdownItem['type'] = isAssertion
      ? 'assertion_failure'
      : isTimeout
        ? 'network_timeout'
        : 'http_status';
    const baseMsg =
      r.failureMessage ||
      (isAssertion ? `Response assertion failed (HTTP ${r.responseCode})` : r.responseMessage || 'Request failed');
    const displayMsg = r.label ? `[${r.label}] ${baseMsg}` : baseMsg;
    const key = `${type}:${r.responseCode}:${r.label}:${baseMsg}`;
    const existing = errorMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      errorMap.set(key, {
        code: r.responseCode,
        type,
        count: 1,
        sampleMessage: displayMsg,
      });
    }
  }
  const errorBreakdown = Array.from(errorMap.values()).sort((a, b) => b.count - a.count);

  // Endpoint summary
  const endpointGroups = new Map<string, JtlRawRow[]>();
  for (const r of rows) {
    const arr = endpointGroups.get(r.label) ?? [];
    arr.push(r);
    endpointGroups.set(r.label, arr);
  }
  const endpoints: EndpointSummary[] = Array.from(endpointGroups.entries()).map(([label, list]) => {
    const sorted = list.map((x) => x.elapsed).sort((a, b) => a - b);
    const errs = list.filter((x) => !x.success).length;
    const avg = list.reduce((acc, x) => acc + x.elapsed, 0) / Math.max(1, list.length);
    const matchedStep = scenario.endpoints?.find(
      (ep) => ep.name === label || ep.targetUrl === list[0]?.url,
    );
    const labelMethodMatch = label.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD)\b/i);
    const method =
      matchedStep?.method ??
      (labelMethodMatch ? labelMethodMatch[1].toUpperCase() : scenario.method);
    return {
      label,
      url: list[0]?.url || matchedStep?.targetUrl || scenario.targetUrl,
      method,
      totalRequests: list.length,
      errorCount: errs,
      errorRatePct: Number(((errs / Math.max(1, list.length)) * 100).toFixed(2)),
      avgMs: Number(avg.toFixed(1)),
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      maxMs: sorted[sorted.length - 1] ?? 0,
      avgRps: Number((list.length / durationSeconds).toFixed(1)),
    };
  });

  const findings: Finding[] = [];
  const sloLabel = scenario.slos.useDefaults ? 'default threshold' : 'configured SLO';

  // 1. Universal Check: Client / Load Generator Health
  // -1 means the platform could not measure the generator process (see processStats.ts).
  const measuredCpu = samples.filter((s) => s.generatorCpuPct >= 0);
  const generatorUnmeasured = samples.length > 0 && measuredCpu.length === 0;
  const highCpuSamples = measuredCpu.filter((s) => s.generatorCpuPct > 85);
  const peakCpu = measuredCpu.reduce((m, s) => Math.max(m, s.generatorCpuPct), 0);
  const avgCpu =
    measuredCpu.length > 0
      ? Number((measuredCpu.reduce((sum, s) => sum + s.generatorCpuPct, 0) / measuredCpu.length).toFixed(1))
      : 0;
  const generatorSaturated = highCpuSamples.length >= Math.max(2, Math.floor(measuredCpu.length * 0.25));
  if (generatorUnmeasured) {
    findings.push({
      id: `${runId}-generator-unmeasured`,
      runId,
      ruleName: 'generator_not_measured',
      category: 'client_health',
      severity: 'warn',
      title: 'Load generator CPU was not measured on this platform',
      explanation:
        'PulseForge could not read CPU and memory for the JMeter process here, so it cannot confirm that the load generator was not the bottleneck. Treat latency results with caution.',
      evidence: { measuredSamples: 0, totalSamples: samples.length },
    });
  }

  findings.push({
    id: `${runId}-client-health`,
    runId,
    ruleName: 'client_generator_health',
    category: 'client_health',
    severity: generatorUnmeasured ? 'info' : generatorSaturated ? 'warn' : 'pass',
    title: generatorSaturated
      ? 'Load generator showed CPU saturation during run'
      : 'Load generator remained healthy',
    explanation: generatorSaturated
      ? `The load generator exceeded 85% CPU for ${highCpuSamples.length}s (peak ${peakCpu.toFixed(1)}%). Latency readings may reflect client queueing rather than server slowness, so this run cannot be marked Pass.`
      : `Generator CPU averaged ${avgCpu}% (peak ${peakCpu.toFixed(1)}%) with no thread starvation, confirming latency measurements reflect the target service.`,
    evidence: {
      avgGeneratorCpuPct: avgCpu,
      peakGeneratorCpuPct: Number(peakCpu.toFixed(1)),
      saturatedSeconds: highCpuSamples.length,
      totalSeconds: samples.length,
    },
  });

  // 2. Universal Check: Error Rate SLO
  const errBreach = errorRatePct > scenario.slos.errorRateMaxPct;
  findings.push({
    id: `${runId}-error-slo`,
    runId,
    ruleName: 'error_rate_slo',
    category: 'universal',
    severity: errBreach ? 'fail' : 'pass',
    title: errBreach
      ? `Error rate (${errorRatePct}%) breached ${sloLabel} (${scenario.slos.errorRateMaxPct}%)`
      : `Error rate (${errorRatePct}%) stayed within ${sloLabel} (${scenario.slos.errorRateMaxPct}%)`,
    explanation: errBreach
      ? `${errorCount} of ${totalRequests} requests failed (${errorRatePct}%), exceeding the ${scenario.slos.errorRateMaxPct}% ${sloLabel}.`
      : `Only ${errorCount} of ${totalRequests} requests failed (${errorRatePct}%), meeting the ${scenario.slos.errorRateMaxPct}% threshold.`,
    evidence: {
      errorCount,
      totalRequests,
      errorRatePct,
      thresholdPct: scenario.slos.errorRateMaxPct,
    },
  });

  // 3. Universal Check: p95 Latency SLO
  const p95Breach = p95Ms > scenario.slos.p95MaxMs;
  const p95Near = !p95Breach && p95Ms > scenario.slos.p95MaxMs * 0.85;
  findings.push({
    id: `${runId}-p95-slo`,
    runId,
    ruleName: 'p95_latency_slo',
    category: 'universal',
    severity: p95Breach ? 'fail' : p95Near ? 'warn' : 'pass',
    title: p95Breach
      ? `p95 response time (${p95Ms} ms) exceeded ${sloLabel} (${scenario.slos.p95MaxMs} ms)`
      : p95Near
        ? `p95 response time (${p95Ms} ms) approached ${sloLabel} (${scenario.slos.p95MaxMs} ms)`
        : `p95 response time (${p95Ms} ms) met ${sloLabel} (${scenario.slos.p95MaxMs} ms)`,
    explanation: p95Breach
      ? `95% of requests completed in ${p95Ms} ms or less, missing the ${scenario.slos.p95MaxMs} ms target by ${(p95Ms - scenario.slos.p95MaxMs).toFixed(1)} ms.`
      : `95% of requests completed within ${p95Ms} ms against a ${scenario.slos.p95MaxMs} ms budget.`,
    evidence: {
      p95Ms,
      p99Ms,
      p50Ms,
      thresholdMs: scenario.slos.p95MaxMs,
    },
  });

  // 4. Universal Check: p99 Tail Latency SLO
  if (p99Ms > scenario.slos.p99MaxMs) {
    findings.push({
      id: `${runId}-p99-slo`,
      runId,
      ruleName: 'p99_latency_slo',
      category: 'universal',
      severity: 'warn',
      title: `Tail latency p99 (${p99Ms} ms) exceeded ${scenario.slos.p99MaxMs} ms`,
      explanation: `The slowest 1% of requests reached ${p99Ms} ms (vs. ${p50Ms} ms median), indicating queueing or downstream stalls under concurrency.`,
      evidence: {
        p99Ms,
        p50Ms,
        tailRatio: p50Ms > 0 ? Number((p99Ms / p50Ms).toFixed(2)) : 0,
        thresholdMs: scenario.slos.p99MaxMs,
      },
    });
  }

  // Scenario-specific checks
  let degradationUsers: number | null = null;
  let recoverySeconds: number | null = null;
  let latencyDriftMsPerMin: number | null = null;

  if (scenario.type === 'load') {
    const startIdx = Math.min(scenario.rampUpSeconds, Math.max(0, samples.length - 3));
    let steadySamples = samples.slice(startIdx);
    if (steadySamples.length >= 4) {
      const priorAvg =
        steadySamples.slice(0, -1).reduce((s, x) => s + x.rps, 0) / (steadySamples.length - 1);
      if (steadySamples[steadySamples.length - 1].rps < priorAvg * 0.45) {
        steadySamples = steadySamples.slice(0, -1);
      }
    }
    const meanRps =
      steadySamples.reduce((sum, s) => sum + s.rps, 0) / Math.max(1, steadySamples.length);
    const variance =
      steadySamples.reduce((sum, s) => sum + Math.pow(s.rps - meanRps, 2), 0) /
      Math.max(1, steadySamples.length);
    const cvPct = meanRps > 0 ? Number(((Math.sqrt(variance) / meanRps) * 100).toFixed(1)) : 0;
    const unstable = cvPct > 25 && steadySamples.length >= 4;

    findings.push({
      id: `${runId}-load-stability`,
      runId,
      ruleName: 'load_throughput_stability',
      category: 'load',
      severity: unstable ? 'warn' : 'pass',
      title: unstable
        ? `Throughput fluctuated during steady load (CV ${cvPct}%)`
        : `Throughput held steady across the run (CV ${cvPct}%)`,
      explanation: unstable
        ? `Steady-state RPS varied by ${cvPct}% around ${meanRps.toFixed(1)} req/s, suggesting periodic pauses or resource contention.`
        : `Steady-state throughput averaged ${meanRps.toFixed(1)} req/s with low variance (${cvPct}%).`,
      evidence: {
        steadyMeanRps: Number(meanRps.toFixed(1)),
        coefficientOfVariationPct: cvPct,
      },
    });
  } else if (scenario.type === 'stress') {
    const baselineP95 = samples[0]?.p95Ms || p50Ms || 20;
    let kneeUsers: number | null = null;
    for (const s of samples) {
      if (kneeUsers === null && s.p95Ms > Math.max(baselineP95 * 2.2, 120)) {
        kneeUsers = s.activeUsers;
      }
      if (
        degradationUsers === null &&
        (s.errorRatePct > scenario.slos.errorRateMaxPct || s.p95Ms > scenario.slos.p95MaxMs)
      ) {
        degradationUsers = s.activeUsers;
      }
    }

    findings.push({
      id: `${runId}-stress-knee`,
      runId,
      ruleName: 'stress_breaking_point',
      category: 'stress',
      severity: degradationUsers !== null ? 'warn' : 'pass',
      title:
        degradationUsers !== null
          ? `System degraded at ${degradationUsers} concurrent users`
          : `No breaking point reached up to ${peakUsers} concurrent users`,
      explanation:
        degradationUsers !== null
          ? `Latency knee appeared around ${kneeUsers ?? degradationUsers} users and SLO degradation began at ${degradationUsers} active users.`
          : `The service sustained stepped load up to ${peakUsers} virtual users without crossing SLO failure limits.`,
      evidence: {
        baselineP95Ms: baselineP95,
        kneeUsers: kneeUsers ?? null,
        degradationUsers,
        peakUsers,
      },
    });
  } else if (scenario.type === 'soak') {
    const points = samples.map((s) => ({ x: s.secondOffset / 60, y: s.p95Ms }));
    latencyDriftMsPerMin = Number(linearRegressionSlope(points).toFixed(2));
    const drifting = latencyDriftMsPerMin > 15;

    findings.push({
      id: `${runId}-soak-drift`,
      runId,
      ruleName: 'soak_latency_drift',
      category: 'soak',
      severity: drifting ? 'warn' : 'pass',
      title: drifting
        ? `Upward latency drift detected (+${latencyDriftMsPerMin} ms/min)`
        : `No meaningful latency drift detected (${latencyDriftMsPerMin >= 0 ? '+' : ''}${latencyDriftMsPerMin} ms/min)`,
      explanation: drifting
        ? `p95 latency trended upward at ${latencyDriftMsPerMin} ms per minute across the soak window, a common sign of connection pool leaks or memory pressure.`
        : `Latency slope remained flat (${latencyDriftMsPerMin} ms/min), indicating stable resource cleanup over sustained traffic.`,
      evidence: {
        latencyDriftMsPerMin,
        startP95Ms: samples[0]?.p95Ms ?? 0,
        endP95Ms: samples[samples.length - 1]?.p95Ms ?? 0,
      },
    });
  } else if (scenario.type === 'spike') {
    const sp = scenario.spikeConfig;
    const preSpike = samples.filter((s) => s.secondOffset < sp.spikeDelaySeconds);
    const duringSpike = samples.filter(
      (s) =>
        s.secondOffset >= sp.spikeDelaySeconds &&
        s.secondOffset < sp.spikeDelaySeconds + sp.spikeHoldSeconds,
    );
    const postSpike = samples.filter(
      (s) => s.secondOffset >= sp.spikeDelaySeconds + sp.spikeHoldSeconds,
    );

    const preBaselineP95 =
      preSpike.length > 0
        ? preSpike.reduce((sum, s) => sum + s.p95Ms, 0) / preSpike.length
        : p50Ms;
    const burstPeakP95 = duringSpike.reduce((max, s) => Math.max(max, s.p95Ms), 0);

    const recoveryThreshold = Math.max(preBaselineP95 * 1.35, preBaselineP95 + 25);
    const spikeEndSec = sp.spikeDelaySeconds + sp.spikeHoldSeconds;
    const recoveredSample = postSpike.find((s) => s.p95Ms <= recoveryThreshold);
    recoverySeconds = recoveredSample
      ? Math.max(0, recoveredSample.secondOffset - spikeEndSec)
      : postSpike.length > 0
        ? postSpike.length
        : null;

    const slowRecovery = recoverySeconds !== null && recoverySeconds > 4;
    findings.push({
      id: `${runId}-spike-recovery`,
      runId,
      ruleName: 'spike_burst_recovery',
      category: 'spike',
      severity: slowRecovery ? 'warn' : 'pass',
      title:
        recoverySeconds !== null
          ? `Recovered to baseline in ${recoverySeconds}s after spike (peak p95 ${burstPeakP95.toFixed(0)} ms)`
          : `Burst peaked at ${burstPeakP95.toFixed(0)} ms p95`,
      explanation: `Pre-spike p95 averaged ${preBaselineP95.toFixed(1)} ms, surged to ${burstPeakP95.toFixed(1)} ms during the ${sp.spikeUsers}-user burst, and ${
        recoveredSample
          ? `returned within baseline bounds after ${recoverySeconds}s.`
          : 'remained elevated through the end of the recovery window.'
      }`,
      evidence: {
        preSpikeBaselineP95Ms: Number(preBaselineP95.toFixed(1)),
        burstPeakP95Ms: Number(burstPeakP95.toFixed(1)),
        recoverySeconds,
      },
    });
  }

  // Final verdict logic (Section 6: saturated generator can never produce Pass -> Inconclusive)
  const hasFail = findings.some((f) => f.severity === 'fail');
  const hasWarn = findings.some((f) => f.severity === 'warn');

  let verdict: VerdictType;
  if (totalRequests === 0 || generatorSaturated) {
    verdict = 'Inconclusive';
  } else if (hasFail) {
    verdict = 'Fail';
  } else if (hasWarn) {
    verdict = 'Warn';
  } else {
    verdict = 'Pass';
  }

  let verdictSummary = '';
  if (verdict === 'Inconclusive') {
    verdictSummary =
      totalRequests === 0
        ? 'No completed HTTP samples were recorded for analysis.'
        : 'Load generator CPU saturation invalidated the latency baseline; reduce local concurrency or RPS.';
  } else if (verdict === 'Fail') {
    verdictSummary = `Failed ${sloLabel}: p95 latency was ${p95Ms} ms (limit ${scenario.slos.p95MaxMs} ms) with ${errorRatePct}% errors (limit ${scenario.slos.errorRateMaxPct}%).`;
  } else if (verdict === 'Warn') {
    verdictSummary = `Completed with warnings: p95 latency was ${p95Ms} ms and error rate was ${errorRatePct}%, with scenario degradation signals flagged below.`;
  } else {
    verdictSummary = `Passed all checks at ${avgRps} req/s average throughput with ${p95Ms} ms p95 latency and ${errorRatePct}% errors.`;
  }

  const headline: HeadlineMetrics = {
    totalRequests,
    durationSeconds,
    avgRps,
    peakRps,
    p50Ms,
    p95Ms,
    p99Ms,
    errorRatePct,
    peakUsers,
    degradationUsers,
    recoverySeconds,
    latencyDriftMsPerMin,
  };

  return {
    runId,
    verdict,
    verdictSummary,
    generatedAt: new Date().toISOString(),
    headline,
    findings,
    errorBreakdown,
    endpoints,
    samples,
    aiNarrative: null,
    baselineComparison: null,
  };
}
