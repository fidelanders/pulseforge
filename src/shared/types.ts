export type ScenarioType = 'load' | 'stress' | 'soak' | 'spike';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export interface HeaderEntry {
  key: string;
  value: string;
}

export interface AssertionRule {
  id: string;
  field: 'status' | 'body_contains' | 'json_path_exists' | 'url_contains';
  expected: string;
}

export interface EndpointStep {
  id: string;
  name: string;
  targetUrl: string;
  method: HttpMethod;
  headers: HeaderEntry[];
  bodyTemplate: string;
  assertions: AssertionRule[];
  thinkTimeMs?: number;
  enabled: boolean;
}

export interface StressConfig {
  startUsers: number;
  stepUsers: number;
  stepDurationSeconds: number;
  maxUsers: number;
  stopOnErrorRatePct: number;
}

export interface SpikeConfig {
  baselineUsers: number;
  spikeUsers: number;
  spikeDelaySeconds: number;
  spikeHoldSeconds: number;
  recoverySeconds: number;
}

export interface SloConfig {
  p95MaxMs: number;
  p99MaxMs: number;
  errorRateMaxPct: number;
  useDefaults: boolean;
}

export interface ScenarioConfig {
  id: string;
  name: string;
  type: ScenarioType;
  targetUrl: string;
  method: HttpMethod;
  headers: HeaderEntry[];
  bodyTemplate: string;
  users: number;
  rampUpSeconds: number;
  durationSeconds: number;
  loopCount?: number | null;
  targetRps: number | null;
  thinkTimeMs: number;
  timeoutMs: number;
  allowInsecureSsl: boolean;
  stressConfig: StressConfig;
  spikeConfig: SpikeConfig;
  slos: SloConfig;
  assertions: AssertionRule[];
  endpoints?: EndpointStep[];
  sourceJmxXml?: string;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface RunRecord {
  id: string;
  scenarioId: string;
  scenarioName: string;
  scenarioType: ScenarioType;
  targetUrl: string;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  jmxPath: string;
  jtlPath: string;
  cliCommand: string;
  engineUsed?: string;
  isBaseline: boolean;
  scenarioSnapshot: ScenarioConfig;
}

export interface TimeSeriesSample {
  runId: string;
  secondOffset: number;
  timestampMs: number;
  activeUsers: number;
  requestsCount: number;
  rps: number;
  errorCount: number;
  errorRatePct: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  bytesPerSec: number;
  generatorCpuPct: number;
  generatorHeapMb: number;
}

export type FindingSeverity = 'pass' | 'info' | 'warn' | 'fail';

export interface Finding {
  id: string;
  runId: string;
  ruleName: string;
  category: 'universal' | 'load' | 'stress' | 'soak' | 'spike' | 'client_health';
  severity: FindingSeverity;
  title: string;
  explanation: string;
  evidence: Record<string, string | number | boolean | null>;
}

export type VerdictType = 'Pass' | 'Warn' | 'Fail' | 'Inconclusive';

export interface ErrorBreakdownItem {
  code: string;
  type: 'http_status' | 'network_timeout' | 'assertion_failure';
  count: number;
  sampleMessage: string;
}

export interface EndpointSummary {
  label: string;
  url: string;
  method: string;
  totalRequests: number;
  errorCount: number;
  errorRatePct: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  avgRps: number;
}

export interface HeadlineMetrics {
  totalRequests: number;
  durationSeconds: number;
  avgRps: number;
  peakRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  errorRatePct: number;
  peakUsers: number;
  degradationUsers: number | null;
  recoverySeconds: number | null;
  latencyDriftMsPerMin: number | null;
}

export interface AiNarrative {
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: string;
  plainLanguageVerdict: string;
  prioritizedNextSteps: string[];
  suggestedFollowUpTests: string[];
}

export interface BaselineComparison {
  baselineRunId: string;
  baselineName: string;
  p95DeltaMs: number;
  p95DeltaPct: number;
  errorRateDeltaPct: number;
  rpsDeltaPct: number;
  regressed: boolean;
  // Set when the runs cannot be compared (different engine, target, profile, or users).
  blockedReason?: string | null;
}

export interface ReportModel {
  runId: string;
  verdict: VerdictType;
  verdictSummary: string;
  generatedAt: string;
  headline: HeadlineMetrics;
  findings: Finding[];
  errorBreakdown: ErrorBreakdownItem[];
  endpoints: EndpointSummary[];
  samples: TimeSeriesSample[];
  aiNarrative: AiNarrative | null;
  baselineComparison: BaselineComparison | null;
}

export interface RunDetailResponse {
  run: RunRecord;
  report: ReportModel | null;
  jmxPreview: string;
  logPreview?: string;
}

export interface WorkbenchSettings {
  defaultP95MaxMs: number;
  defaultP99MaxMs: number;
  defaultErrorRateMaxPct: number;
  maxAllowedRps: number;
  maxAllowedUsers: number;
  jmeterHomePath: string;
  aiEnabled: boolean;
  aiModel: string;
  allowedTargetHosts: string[];
}

export interface JtlRawRow {
  timeStamp: number;
  elapsed: number;
  label: string;
  responseCode: string;
  responseMessage: string;
  threadName: string;
  dataType: string;
  success: boolean;
  failureMessage: string;
  bytes: number;
  sentBytes: number;
  grpThreads: number;
  allThreads: number;
  url: string;
  latency: number;
  idleTime: number;
  connect: number;
}
