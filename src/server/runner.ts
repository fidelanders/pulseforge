import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AssertionRule,
  ReportModel,
  EndpointStep,
  JtlRawRow,
  RunRecord,
  ScenarioConfig,
  TimeSeriesSample,
} from '../shared/types.ts';
import { getEnabledEndpoints } from '../shared/scenarioHelpers.ts';
import { analyzeRun, percentile } from './analyzer.ts';
import {
  getRunsDirectory,
  getSettings,
  saveReport,
  saveRun,
  saveSample,
} from './db.ts';
import { buildCliCommand, generateJmxPlan } from './generator.ts';
import { buildEngineArgs, getTotalDurationSeconds } from '../shared/engineArgs.ts';
import { JvmCpuSampler } from './processStats.ts';
import { getEngineStatus, type EngineStatus } from './jmeterManager.ts';

export type RunEvent =
  | { type: 'started'; run: RunRecord }
  | { type: 'sample'; sample: TimeSeriesSample; totalRequests: number; totalErrors: number }
  | { type: 'completed'; run: RunRecord; totalRequests: number; totalErrors: number }
  | { type: 'cancelled'; run: RunRecord; totalRequests: number; totalErrors: number }
  | { type: 'failed'; run: RunRecord; error: string };

interface ActiveExecution {
  controller: AbortController;
  childProcess?: ChildProcess;
  subscribers: Set<(evt: RunEvent) => void>;
}

const activeExecutions = new Map<string, ActiveExecution>();

// Results from the built-in Node engine are labelled and cannot pass (review section 4.2).
function applyLowFidelityLabel(report: ReportModel, runId: string): void {
  report.findings.unshift({
    id: `${runId}-low-fidelity-engine`,
    runId,
    ruleName: 'low_fidelity_engine',
    category: 'universal',
    severity: 'warn',
    title: 'Built-in Node engine used: results are low fidelity',
    explanation:
      'Apache JMeter is not installed, so this run used the built-in Node engine. That engine shares a process with this server, so latency can include generator overhead. Install JMeter 5.6.3 for comparable results.',
    evidence: { engine: 'node-http' },
  });
  if (report.verdict === 'Pass') {
    report.verdict = 'Warn';
    report.verdictSummary = `Low-fidelity engine: a run with the built-in Node engine cannot pass. ${report.verdictSummary}`;
  }
}

const JTL_HEADER =
  'timeStamp,elapsed,label,responseCode,responseMessage,threadName,dataType,success,failureMessage,bytes,sentBytes,grpThreads,allThreads,URL,Latency,IdleTime,Connect\n';

function csvEscape(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function parseJtlRow(line: string, colIndex: Map<string, number>, defaultUrl: string): JtlRawRow | null {
  const cols = parseCsvLine(line);
  if (cols.length < 8) return null;

  const get = (name: string, fallbackIdx: number): string => {
    const idx = colIndex.get(name);
    return (idx !== undefined ? cols[idx] : cols[fallbackIdx]) ?? '';
  };

  const ts = Number(get('timeStamp', 0));
  const elapsed = Number(get('elapsed', 1));
  if (!Number.isFinite(ts) || !Number.isFinite(elapsed)) return null;

  return {
    timeStamp: ts,
    elapsed: Math.max(1, elapsed),
    label: get('label', 2) || 'HTTP Request',
    responseCode: get('responseCode', 3) || '0',
    responseMessage: get('responseMessage', 4) || '',
    threadName: get('threadName', 5) || 'Thread-1',
    dataType: get('dataType', 6) || 'text',
    success: get('success', 7).toLowerCase() === 'true',
    failureMessage: get('failureMessage', 8) || '',
    bytes: Number(get('bytes', 9)) || 0,
    sentBytes: Number(get('sentBytes', 10)) || 0,
    grpThreads: Number(get('grpThreads', 11)) || 1,
    allThreads: Number(get('allThreads', 12)) || 1,
    url: get('URL', 13) || defaultUrl,
    latency: Number(get('Latency', 14)) || elapsed,
    idleTime: Number(get('IdleTime', 15)) || 0,
    connect: Number(get('Connect', 16)) || 0,
  };
}

function getActiveUsersAtSecond(scenario: ScenarioConfig, sec: number): number {
  if (scenario.type === 'stress') {
    const s = scenario.stressConfig;
    const stepIndex = Math.floor(sec / Math.max(1, s.stepDurationSeconds));
    return Math.min(s.maxUsers, s.startUsers + stepIndex * s.stepUsers);
  }
  if (scenario.type === 'spike') {
    const sp = scenario.spikeConfig;
    if (sec < sp.spikeDelaySeconds) return sp.baselineUsers;
    if (sec < sp.spikeDelaySeconds + sp.spikeHoldSeconds) return sp.spikeUsers;
    return sp.baselineUsers;
  }
  const ramp = Math.max(0, scenario.rampUpSeconds);
  if (ramp === 0 || sec >= ramp) return scenario.users;
  return Math.max(1, Math.ceil(((sec + 1) / ramp) * scenario.users));
}

function evaluateAssertions(
  assertions: AssertionRule[],
  status: number,
  bodyText: string,
  label = '',
  targetUrl = '',
): string | null {
  for (const rule of assertions) {
    if (rule.field === 'status') {
      const expectedCodes = rule.expected
        .split(/[,|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (expectedCodes.length > 0 && !expectedCodes.includes(String(status))) {
        return `Assertion failed: expected status ${rule.expected}, got ${status}`;
      }
    } else if (rule.field === 'url_contains') {
      const haystack = `${label} ${targetUrl}`.toLowerCase();
      if (rule.expected && !haystack.includes(rule.expected.toLowerCase())) {
        return `Assertion failed: URL/label missing "${rule.expected}"`;
      }
    } else if (rule.field === 'body_contains') {
      if (rule.expected && !bodyText.includes(rule.expected)) {
        let regexMatched = false;
        if (/[\\^$.*+?()[\]{}|]/.test(rule.expected)) {
          try {
            regexMatched = new RegExp(rule.expected).test(bodyText);
          } catch {
            regexMatched = false;
          }
        }
        if (!regexMatched) {
          return `Assertion failed: response body missing "${rule.expected}"`;
        }
      }
    } else if (rule.field === 'json_path_exists') {
      try {
        const json = JSON.parse(bodyText) as Record<string, unknown>;
        const parts = rule.expected.replace(/^\$\.?/, '').split('.').filter(Boolean);
        let cur: unknown = json;
        for (const p of parts) {
          if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
            cur = (cur as Record<string, unknown>)[p];
          } else {
            return `Assertion failed: JSON path "${rule.expected}" not found`;
          }
        }
      } catch {
        return `Assertion failed: response is not valid JSON for path "${rule.expected}"`;
      }
    }
  }
  return null;
}

export function subscribeToRun(
  runId: string,
  listener: (evt: RunEvent) => void,
): () => void {
  const exec = activeExecutions.get(runId);
  if (!exec) return () => {};
  exec.subscribers.add(listener);
  return () => {
    exec.subscribers.delete(listener);
  };
}

export function cancelRun(runId: string): boolean {
  const exec = activeExecutions.get(runId);
  if (!exec) return false;
  exec.controller.abort();
  if (exec.childProcess && !exec.childProcess.killed) {
    try {
      exec.childProcess.kill('SIGTERM');
      setTimeout(() => {
        if (exec.childProcess && !exec.childProcess.killed) {
          exec.childProcess.kill('SIGKILL');
        }
      }, 1800);
    } catch {
      // Ignore already exited
    }
  }
  return true;
}

export function isRunActive(runId: string): boolean {
  return activeExecutions.has(runId);
}

export async function startRun(scenarioInput: ScenarioConfig): Promise<RunRecord> {
  const settings = getSettings();
  const engineStatus = await getEngineStatus();

  const scenario: ScenarioConfig = {
    ...scenarioInput,
    users: Math.min(scenarioInput.users, settings.maxAllowedUsers),
    targetRps:
      scenarioInput.targetRps !== null
        ? Math.min(scenarioInput.targetRps, settings.maxAllowedRps)
        : null,
  };

  if (!engineStatus.ready && process.env.NODE_ENV === 'production' && process.env.PULSEFORGE_ALLOW_NODE_ENGINE !== '1') {
    throw new Error('Apache JMeter 5.6.3 and Java 17 are required for production runs. Install them from Engine & Settings.');
  }

  const runId = `run-${crypto.randomUUID().slice(0, 12)}`;
  const runDir = path.join(getRunsDirectory(), runId);
  fs.mkdirSync(runDir, { recursive: true });

  const jmxPath = path.join(runDir, 'plan.jmx');
  const jtlPath = path.join(runDir, 'results.jtl');
  const jmxXml = scenario.sourceJmxXml?.trim()
    ? scenario.sourceJmxXml
    : generateJmxPlan(scenario);
  fs.writeFileSync(jmxPath, jmxXml, 'utf8');

  const engineUsed = engineStatus.ready ? 'jmeter-5.6.3' : 'node-http';
  const cliCommand = buildCliCommand(
    scenario,
    `./data/runs/${runId}/plan.jmx`,
    `./data/runs/${runId}/results.jtl`,
  );

  const run: RunRecord = {
    id: runId,
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    scenarioType: scenario.type,
    targetUrl: scenario.targetUrl,
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    jmxPath,
    jtlPath,
    cliCommand,
    engineUsed,
    isBaseline: false,
    scenarioSnapshot: scenario,
  };

  saveRun(run);

  const controller = new AbortController();
  const exec: ActiveExecution = {
    controller,
    subscribers: new Set(),
  };
  activeExecutions.set(runId, exec);

  const runnerPromise = engineStatus.ready
    ? executeJMeterSubprocess(run, scenario, exec, engineStatus)
    : executeNodeFallbackLoop(run, scenario, exec);

  void runnerPromise.catch((err) => {
    const failedRun: RunRecord = {
      ...run,
      status: 'failed',
      endedAt: new Date().toISOString(),
    };
    saveRun(failedRun);
    emit(exec, {
      type: 'failed',
      run: failedRun,
      error: err instanceof Error ? err.message : String(err),
    });
    activeExecutions.delete(runId);
  });

  return run;
}

function emit(exec: ActiveExecution, event: RunEvent): void {
  for (const listener of exec.subscribers) {
    try {
      listener(event);
    } catch {
      // Ignore closed SSE subscriber
    }
  }
}

async function executeJMeterSubprocess(
  run: RunRecord,
  scenario: ScenarioConfig,
  exec: ActiveExecution,
  engine: EngineStatus,
): Promise<void> {
  emit(exec, { type: 'started', run });

  const runDir = path.dirname(run.jmxPath);
  const logPath = path.join(runDir, 'jmeter.log');

  const args = [
    '-Xms128m',
    '-Xmx768m',
    '-Djava.awt.headless=true',
    '-jar',
    engine.jmeterJarPath!,
    ...buildEngineArgs(scenario, { jmxPath: run.jmxPath, jtlPath: run.jtlPath, logPath }),
  ];

  const child = spawn(engine.javaPath!, args, {
    cwd: engine.jmeterHomePath,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  exec.childProcess = child;

  let stderrBuf = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString('utf8');
  });

  const allRows: JtlRawRow[] = [];
  const samples: TimeSeriesSample[] = [];
  const colIndex = new Map<string, number>();
  let headerParsed = false;
  let readOffset = 0;
  let lineRemainder = '';

  const bucketsBySecond = new Map<number, JtlRawRow[]>();
  let firstRowTimeMs: number | null = null;
  let flushedThroughSecond = -1;

  let prevCpuUsage = process.cpuUsage();
  let prevCpuTime = Date.now();
  const cpuCores = Math.max(1, os.cpus().length);

  // The generator is the JVM child, so its CPU and RSS come from its PID (review section 4.1).
  let jvmLatest = { cpuPct: -1, rssMb: 0 };
  const jvmSampler = new JvmCpuSampler(child.pid ?? 0, cpuCores);
  const jvmTimer = setInterval(() => {
    void jvmSampler.sample().then((reading) => {
      jvmLatest = reading;
    });
  }, 1000);

  const flushSecond = (secOffset: number) => {
    const rows = bucketsBySecond.get(secOffset) ?? [];
    const count = rows.length;
    const errs = rows.filter((r) => !r.success).length;
    const sorted = rows.map((r) => r.elapsed).sort((a, b) => a - b);
    const avg = count > 0 ? rows.reduce((s, r) => s + r.elapsed, 0) / count : 0;
    const totalBytes = rows.reduce((s, r) => s + r.bytes, 0);
    const maxThreads = rows.reduce(
      (m, r) => Math.max(m, r.allThreads),
      getActiveUsersAtSecond(scenario, secOffset),
    );

    const nowCpu = process.cpuUsage(prevCpuUsage);
    const nowTime = Date.now();
    const wallUs = Math.max(1000, (nowTime - prevCpuTime) * 1000);
    const procCpuPct = Math.min(
      100,
      Number((((nowCpu.user + nowCpu.system) / (wallUs * cpuCores)) * 100).toFixed(1)),
    );
    prevCpuUsage = process.cpuUsage();
    prevCpuTime = nowTime;

    const tsBase = firstRowTimeMs ?? Date.now();

    const sample: TimeSeriesSample = {
      runId: run.id,
      secondOffset: secOffset,
      timestampMs: tsBase + secOffset * 1000,
      activeUsers: maxThreads,
      requestsCount: count,
      rps: count,
      errorCount: errs,
      errorRatePct: count > 0 ? Number(((errs / count) * 100).toFixed(2)) : 0,
      avgMs: Number(avg.toFixed(1)),
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      maxMs: sorted[sorted.length - 1] ?? 0,
      bytesPerSec: totalBytes,
      generatorCpuPct: jvmLatest.cpuPct,
      generatorHeapMb: jvmLatest.rssMb,
    };

    samples.push(sample);
    saveSample(sample);

    emit(exec, {
      type: 'sample',
      sample,
      totalRequests: allRows.length,
      totalErrors: allRows.filter((r) => !r.success).length,
    });
  };

  const ingestNewJtlBytes = (flushFinal = false) => {
    if (!fs.existsSync(run.jtlPath)) return;
    const stat = fs.statSync(run.jtlPath);
    if (stat.size > readOffset) {
      const fd = fs.openSync(run.jtlPath, 'r');
      try {
        const len = stat.size - readOffset;
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, readOffset);
        readOffset = stat.size;
        const text = lineRemainder + buf.toString('utf8');
        const lines = text.split(/\r?\n/);
        lineRemainder = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (!headerParsed) {
            const headers = parseCsvLine(line);
            headers.forEach((h, idx) => colIndex.set(h.trim(), idx));
            headerParsed = true;
            continue;
          }
          const parsed = parseJtlRow(line, colIndex, scenario.targetUrl);
          if (!parsed) continue;
          if (firstRowTimeMs === null) {
            firstRowTimeMs = parsed.timeStamp;
          }
          allRows.push(parsed);
          const secOffset = Math.max(0, Math.floor((parsed.timeStamp - firstRowTimeMs) / 1000));
          const bucket = bucketsBySecond.get(secOffset) ?? [];
          bucket.push(parsed);
          bucketsBySecond.set(secOffset, bucket);
        }
      } finally {
        fs.closeSync(fd);
      }
    }

    if (flushFinal && lineRemainder.trim() && headerParsed) {
      const parsed = parseJtlRow(lineRemainder.trim(), colIndex, scenario.targetUrl);
      lineRemainder = '';
      if (parsed) {
        if (firstRowTimeMs === null) {
          firstRowTimeMs = parsed.timeStamp;
        }
        allRows.push(parsed);
        const secOffset = Math.max(0, Math.floor((parsed.timeStamp - firstRowTimeMs) / 1000));
        const bucket = bucketsBySecond.get(secOffset) ?? [];
        bucket.push(parsed);
        bucketsBySecond.set(secOffset, bucket);
      }
    }

    if (firstRowTimeMs !== null) {
      const maxSeenSecond = Array.from(bucketsBySecond.keys()).reduce((a, b) => Math.max(a, b), 0);
      const targetFlush = flushFinal ? maxSeenSecond : maxSeenSecond - 1;
      while (flushedThroughSecond < targetFlush) {
        flushedThroughSecond += 1;
        flushSecond(flushedThroughSecond);
      }
    }
  };

  const tailTimer = setInterval(() => {
    ingestNewJtlBytes(false);
  }, 300);

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.on('error', (err) => reject(err));
    child.on('close', (code) => resolve(code));
  });

  clearInterval(tailTimer);
  clearInterval(jvmTimer);
  ingestNewJtlBytes(true);

  const wasCancelled = exec.controller.signal.aborted;
  if (!wasCancelled && exitCode !== 0 && allRows.length === 0) {
    const logSnippet = fs.existsSync(logPath)
      ? fs.readFileSync(logPath, 'utf8').split('\n').slice(-10).join('\n')
      : stderrBuf;
    throw new Error(`Apache JMeter exited with code ${exitCode}. ${logSnippet}`.trim());
  }

  const finalRun: RunRecord = {
    ...run,
    status: wasCancelled ? 'cancelled' : 'completed',
    endedAt: new Date().toISOString(),
  };
  saveRun(finalRun);

  if (allRows.length > 0) {
    const report = analyzeRun({
      runId: run.id,
      scenario,
      rows: allRows,
      samples,
    });
    saveReport(report);
  }

  emit(exec, {
    type: wasCancelled ? 'cancelled' : 'completed',
    run: finalRun,
    totalRequests: allRows.length,
    totalErrors: allRows.filter((r) => !r.success).length,
  });
  activeExecutions.delete(run.id);
}

// Fallback Node HTTP loop used only if Java 17 / JMeter 5.6.3 are not yet installed
async function executeNodeFallbackLoop(
  run: RunRecord,
  scenario: ScenarioConfig,
  exec: ActiveExecution,
): Promise<void> {
  emit(exec, { type: 'started', run });

  fs.writeFileSync(run.jtlPath, JTL_HEADER, 'utf8');
  const jtlStream = fs.createWriteStream(run.jtlPath, { flags: 'a' });
  const totalDuration = getTotalDurationSeconds(scenario);
  const startMs = Date.now();
  const endMs = startMs + totalDuration * 1000;

  const allRows: JtlRawRow[] = [];
  const samples: TimeSeriesSample[] = [];
  let bucketRows: JtlRawRow[] = [];
  let currentSecond = 0;

  let tokens = scenario.targetRps ? Math.max(1, scenario.targetRps) : Infinity;
  let lastTokenRefill = Date.now();

  const tryAcquireToken = (): boolean => {
    if (!scenario.targetRps || scenario.targetRps <= 0) return true;
    const now = Date.now();
    const elapsedSec = (now - lastTokenRefill) / 1000;
    if (elapsedSec > 0) {
      tokens = Math.min(scenario.targetRps, tokens + elapsedSec * scenario.targetRps);
      lastTokenRefill = now;
    }
    if (tokens >= 1) {
      tokens -= 1;
      return true;
    }
    return false;
  };

  let prevCpuUsage = process.cpuUsage();
  let prevCpuTime = Date.now();
  const cpuCores = Math.max(1, os.cpus().length);

  const flushSecondBucket = (secOffset: number) => {
    const activeUsers = getActiveUsersAtSecond(scenario, secOffset);
    const count = bucketRows.length;
    const errs = bucketRows.filter((r) => !r.success).length;
    const sorted = bucketRows.map((r) => r.elapsed).sort((a, b) => a - b);
    const avg = count > 0 ? bucketRows.reduce((s, r) => s + r.elapsed, 0) / count : 0;
    const totalBytes = bucketRows.reduce((s, r) => s + r.bytes, 0);

    const nowCpu = process.cpuUsage(prevCpuUsage);
    const nowTime = Date.now();
    const wallUs = Math.max(1000, (nowTime - prevCpuTime) * 1000);
    const procCpuPct = Math.min(
      100,
      Number((((nowCpu.user + nowCpu.system) / (wallUs * cpuCores)) * 100).toFixed(1)),
    );
    prevCpuUsage = process.cpuUsage();
    prevCpuTime = nowTime;

    const heapMb = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1));

    const sample: TimeSeriesSample = {
      runId: run.id,
      secondOffset: secOffset,
      timestampMs: startMs + secOffset * 1000,
      activeUsers,
      requestsCount: count,
      rps: count,
      errorCount: errs,
      errorRatePct: count > 0 ? Number(((errs / count) * 100).toFixed(2)) : 0,
      avgMs: Number(avg.toFixed(1)),
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      maxMs: sorted[sorted.length - 1] ?? 0,
      bytesPerSec: totalBytes,
      generatorCpuPct: procCpuPct,
      generatorHeapMb: heapMb,
    };

    samples.push(sample);
    saveSample(sample);
    bucketRows = [];

    emit(exec, {
      type: 'sample',
      sample,
      totalRequests: allRows.length,
      totalErrors: allRows.filter((r) => !r.success).length,
    });
  };

  const runDir = path.dirname(run.jmxPath);
  const executionLogPath = path.join(runDir, 'execution.log');
  const logLines: string[] = [];
  const logMsg = (msg: string) => {
    logLines.push(`[${new Date().toISOString()}] ${msg}`);
  };

  const rawEndpoints = getEnabledEndpoints(scenario);
  const endpointsToRun: EndpointStep[] =
    rawEndpoints.length > 0
      ? rawEndpoints
      : [
          {
            id: 'ep-fallback',
            name: `${scenario.method} ${safePathname(scenario.targetUrl)}`,
            targetUrl: scenario.targetUrl,
            method: scenario.method,
            headers: scenario.headers,
            bodyTemplate: scenario.bodyTemplate,
            assertions: scenario.assertions,
            thinkTimeMs: scenario.thinkTimeMs,
            enabled: true,
          },
        ];

  const finiteLoops =
    (scenario.type === 'load' || scenario.type === 'soak') &&
    scenario.loopCount &&
    scenario.loopCount > 0
      ? Math.round(scenario.loopCount)
      : null;

  logMsg(
    `Starting run ${run.id} (${scenario.name}) using Built-in Node HTTP Engine (Apache JMeter 5.6.3 / Java 17 not installed locally).`,
  );
  logMsg(
    `Profile=${scenario.type}, Users=${scenario.users}, RampUp=${scenario.rampUpSeconds}s, ${
      finiteLoops ? `FixedLoops=${finiteLoops} (${scenario.users * finiteLoops * endpointsToRun.length} expected requests)` : `Duration=${totalDuration}s`
    }, TargetRPS=${scenario.targetRps ?? 'unlimited'}, Timeout=${scenario.timeoutMs}ms`,
  );
  for (const ep of endpointsToRun) {
    const ruleDesc = ep.assertions.map((a) => `${a.field}=${a.expected}`).join('; ') || 'HTTP 2xx';
    logMsg(`Enabled endpoint: ${ep.name} -> ${ep.method} ${ep.targetUrl} | Assertions: [${ruleDesc}]`);
  }

  let stressStopTriggered = false;

  const ticker = setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
    const maxSec = finiteLoops ? elapsedSec : Math.min(elapsedSec, totalDuration);
    while (currentSecond < maxSec) {
      flushSecondBucket(currentSecond);
      if (scenario.type === 'stress' && samples.length >= 3) {
        const latest = samples[samples.length - 1];
        if (latest.requestsCount > 0 && latest.errorRatePct > scenario.stressConfig.stopOnErrorRatePct) {
          stressStopTriggered = true;
          logMsg(`Stress stop triggered at second ${currentSecond}: errorRate=${latest.errorRatePct}%`);
          exec.controller.abort();
        }
      }
      currentSecond += 1;
    }
  }, 250);

  const maxWorkers =
    scenario.type === 'stress'
      ? Math.min(getSettings().maxAllowedUsers, scenario.stressConfig.maxUsers)
      : scenario.type === 'spike'
        ? Math.min(getSettings().maxAllowedUsers, scenario.spikeConfig.spikeUsers)
        : scenario.users;

  const executeEndpointRequest = async (
    ep: EndpointStep,
    workerIndex: number,
    targetActive: number,
  ): Promise<boolean> => {
    while (!tryAcquireToken()) {
      if (exec.controller.signal.aborted || (!finiteLoops && Date.now() >= endMs)) return false;
      await sleep(15);
    }
    if (exec.controller.signal.aborted || (!finiteLoops && Date.now() >= endMs)) return false;

    const epLabel = ep.name?.trim() || `${ep.method} ${safePathname(ep.targetUrl)}`;
    const epHeaders: Record<string, string> = {};
    for (const h of ep.headers) {
      if (h.key.trim()) epHeaders[h.key.trim()] = h.value;
    }

    const reqStart = Date.now();
    const timeoutCtrl = new AbortController();
    const timeoutHandle = setTimeout(() => timeoutCtrl.abort(), scenario.timeoutMs);

    const onRunAbort = () => timeoutCtrl.abort();
    exec.controller.signal.addEventListener('abort', onRunAbort, { once: true });

    let statusCode = 0;
    let statusText = 'OK';
    let success = true;
    let failureMessage = '';
    let respBytes = 0;
    let latencyMs = 0;

    try {
      const res = await fetch(ep.targetUrl, {
        method: ep.method,
        headers: epHeaders,
        body:
          ep.method !== 'GET' && ep.method !== 'HEAD' && ep.bodyTemplate
            ? ep.bodyTemplate
            : undefined,
        signal: timeoutCtrl.signal,
      });
      latencyMs = Date.now() - reqStart;
      const text = await res.text();
      respBytes = Buffer.byteLength(text, 'utf8');
      statusCode = res.status;
      statusText = res.statusText || 'OK';

      if (ep.assertions.length > 0) {
        const assertionErr = evaluateAssertions(
          ep.assertions,
          res.status,
          text,
          epLabel,
          ep.targetUrl,
        );
        if (assertionErr) {
          success = false;
          failureMessage = assertionErr;
        }
      } else if (!res.ok) {
        success = false;
        failureMessage = `HTTP ${res.status} ${statusText}`;
      }
    } catch (err) {
      success = false;
      statusCode = 0;
      statusText = 'NetworkError';
      failureMessage =
        err instanceof Error && err.name === 'AbortError'
          ? exec.controller.signal.aborted
            ? 'Run cancelled'
            : `Request timeout after ${scenario.timeoutMs} ms`
          : err instanceof Error
            ? err.message
            : 'Network failure';
    } finally {
      clearTimeout(timeoutHandle);
      exec.controller.signal.removeEventListener('abort', onRunAbort);
    }

    if (exec.controller.signal.aborted && !stressStopTriggered) {
      return false;
    }

    const elapsedMs = Math.max(1, Date.now() - reqStart);
    if (latencyMs === 0) latencyMs = elapsedMs;

    const row: JtlRawRow = {
      timeStamp: reqStart,
      elapsed: elapsedMs,
      label: epLabel,
      responseCode: String(statusCode),
      responseMessage: statusText,
      threadName: `${scenario.type}-worker-${workerIndex + 1}`,
      dataType: 'text',
      success,
      failureMessage,
      bytes: respBytes,
      sentBytes: ep.bodyTemplate ? Buffer.byteLength(ep.bodyTemplate, 'utf8') : 0,
      grpThreads: targetActive,
      allThreads: targetActive,
      url: ep.targetUrl,
      latency: latencyMs,
      idleTime: 0,
      connect: Math.max(1, Math.round(latencyMs * 0.12)),
    };

    allRows.push(row);
    bucketRows.push(row);

    const jtlLine =
      [
        row.timeStamp,
        row.elapsed,
        csvEscape(row.label),
        row.responseCode,
        csvEscape(row.responseMessage),
        csvEscape(row.threadName),
        row.dataType,
        row.success,
        csvEscape(row.failureMessage),
        row.bytes,
        row.sentBytes,
        row.grpThreads,
        row.allThreads,
        csvEscape(row.url),
        row.latency,
        row.idleTime,
        row.connect,
      ].join(',') + '\n';
    jtlStream.write(jtlLine);

    const thinkMs = ep.thinkTimeMs ?? scenario.thinkTimeMs;
    if (thinkMs > 0) {
      await sleep(thinkMs);
    }
    return true;
  };

  const runWorker = async (workerIndex: number) => {
    if (finiteLoops) {
      if (scenario.rampUpSeconds > 0 && maxWorkers > 1) {
        const staggerMs = Math.round((workerIndex / maxWorkers) * scenario.rampUpSeconds * 1000);
        if (staggerMs > 0) {
          const steps = Math.ceil(staggerMs / 100);
          for (let s = 0; s < steps && !exec.controller.signal.aborted; s++) {
            await sleep(Math.min(100, staggerMs - s * 100));
          }
        }
      }
      for (let iter = 0; iter < finiteLoops; iter++) {
        if (exec.controller.signal.aborted) break;
        const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
        const activeNow = getActiveUsersAtSecond(scenario, elapsedSec);
        for (const ep of endpointsToRun) {
          if (exec.controller.signal.aborted) break;
          const ok = await executeEndpointRequest(ep, workerIndex, activeNow);
          if (!ok) break;
        }
      }
      return;
    }

    while (!exec.controller.signal.aborted && Date.now() < endMs) {
      const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
      const targetActive = getActiveUsersAtSecond(scenario, elapsedSec);

      if (workerIndex >= targetActive) {
        await sleep(80);
        continue;
      }

      for (const ep of endpointsToRun) {
        if (exec.controller.signal.aborted || Date.now() >= endMs) break;
        const ok = await executeEndpointRequest(ep, workerIndex, targetActive);
        if (!ok) break;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, maxWorkers) }, (_, i) => runWorker(i)));
  clearInterval(ticker);

  // Ensure every single recorded row in allRows is flushed into samples and SSE totals
  if (samples.length === 0) {
    flushSecondBucket(currentSecond);
  } else if (bucketRows.length > 0) {
    if (!finiteLoops && currentSecond >= totalDuration && samples.length > 0) {
      // Merge small post-tick remainder into the final second bucket so duration & sums match exactly
      const lastSample = samples[samples.length - 1];
      const remRows = bucketRows;
      bucketRows = [];
      const remErrors = remRows.filter((r) => !r.success).length;
      const remBytes = remRows.reduce((s, r) => s + r.bytes, 0);
      const totalCount = lastSample.requestsCount + remRows.length;
      const totalErr = lastSample.errorCount + remErrors;
      const remMax = remRows.reduce((m, r) => Math.max(m, r.elapsed), lastSample.maxMs);
      const mergedSample: TimeSeriesSample = {
        ...lastSample,
        requestsCount: totalCount,
        rps: totalCount,
        errorCount: totalErr,
        errorRatePct: totalCount > 0 ? Number(((totalErr / totalCount) * 100).toFixed(2)) : 0,
        maxMs: remMax,
        bytesPerSec: lastSample.bytesPerSec + remBytes,
      };
      samples[samples.length - 1] = mergedSample;
      saveSample(mergedSample);
      emit(exec, {
        type: 'sample',
        sample: mergedSample,
        totalRequests: allRows.length,
        totalErrors: allRows.filter((r) => !r.success).length,
      });
    } else {
      flushSecondBucket(currentSecond);
    }
  }

  await new Promise<void>((resolve) => jtlStream.end(() => resolve()));

  const wasUserCancelled = exec.controller.signal.aborted && !stressStopTriggered;
  const finalRun: RunRecord = {
    ...run,
    status: wasUserCancelled ? 'cancelled' : 'completed',
    endedAt: new Date().toISOString(),
  };
  saveRun(finalRun);

  const totalErrors = allRows.filter((r) => !r.success).length;
  logMsg(
    `Finished run ${run.id} (${finalRun.status}): totalRequests=${allRows.length}, totalErrors=${totalErrors}, samples=${samples.length}`,
  );

  if (allRows.length > 0) {
    const report = analyzeRun({
      runId: run.id,
      scenario,
      rows: allRows,
      samples,
    });
    applyLowFidelityLabel(report, run.id);
    saveReport(report);
    logMsg(`Verdict=${report.verdict}: ${report.verdictSummary}`);
    for (const errItem of report.errorBreakdown.slice(0, 10)) {
      logMsg(`Failure breakdown (${errItem.count}x, code ${errItem.code}): ${errItem.sampleMessage}`);
    }
  }
  fs.writeFileSync(executionLogPath, logLines.join('\n') + '\n', 'utf8');

  emit(exec, {
    type: wasUserCancelled ? 'cancelled' : 'completed',
    run: finalRun,
    totalRequests: allRows.length,
    totalErrors,
  });
  activeExecutions.delete(run.id);
}

function safePathname(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.pathname || '/';
  } catch {
    return '/';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
