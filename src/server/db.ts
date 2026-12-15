import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { baselineMismatchReason } from '../shared/baseline.ts';
import type {
  AiNarrative,
  Finding,
  ReportModel,
  RunRecord,
  ScenarioConfig,
  TimeSeriesSample,
  WorkbenchSettings,
} from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const RUNS_DIR = path.join(DATA_DIR, 'runs');
const DB_PATH = path.join(DATA_DIR, 'workbench.db');

fs.mkdirSync(RUNS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    scenario_name TEXT NOT NULL,
    scenario_type TEXT NOT NULL,
    target_url TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    jmx_path TEXT NOT NULL,
    jtl_path TEXT NOT NULL,
    cli_command TEXT NOT NULL,
    engine_used TEXT,
    is_baseline INTEGER NOT NULL DEFAULT 0,
    scenario_snapshot_json TEXT NOT NULL
  );
`);

try {
  db.exec('ALTER TABLE runs ADD COLUMN engine_used TEXT;');
} catch {
  // Column already exists
}

db.exec(`

  CREATE TABLE IF NOT EXISTS samples (
    run_id TEXT NOT NULL,
    second_offset INTEGER NOT NULL,
    timestamp_ms INTEGER NOT NULL,
    active_users INTEGER NOT NULL,
    requests_count INTEGER NOT NULL,
    rps REAL NOT NULL,
    error_count INTEGER NOT NULL,
    error_rate_pct REAL NOT NULL,
    avg_ms REAL NOT NULL,
    p50_ms REAL NOT NULL,
    p95_ms REAL NOT NULL,
    p99_ms REAL NOT NULL,
    max_ms REAL NOT NULL,
    bytes_per_sec REAL NOT NULL,
    generator_cpu_pct REAL NOT NULL,
    generator_heap_mb REAL NOT NULL,
    PRIMARY KEY (run_id, second_offset),
    FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS findings (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    rule_name TEXT NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    explanation TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reports (
    run_id TEXT PRIMARY KEY,
    verdict TEXT NOT NULL,
    verdict_summary TEXT NOT NULL,
    generated_at TEXT NOT NULL,
    headline_json TEXT NOT NULL,
    error_breakdown_json TEXT NOT NULL,
    endpoints_json TEXT NOT NULL,
    ai_narrative_json TEXT,
    FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const DEFAULT_SETTINGS: WorkbenchSettings = {
  defaultP95MaxMs: 500,
  defaultP99MaxMs: 900,
  defaultErrorRateMaxPct: 1,
  maxAllowedRps: 500,
  maxAllowedUsers: 120,
  jmeterHomePath: './tools/apache-jmeter-5.6.3',
  aiEnabled: true,
  aiModel: 'gemini-4-hydrogen',
  allowedTargetHosts: process.env.NODE_ENV === 'production' ? [] : ['127.0.0.1', 'localhost'],
};

export function getRunsDirectory(): string {
  return RUNS_DIR;
}

export function getSettings(): WorkbenchSettings {
  const row = db.prepare('SELECT config_json FROM settings WHERE id = 1').get() as
    | { config_json: string }
    | undefined;
  if (!row) {
    db.prepare('INSERT INTO settings (id, config_json) VALUES (1, ?)').run(
      JSON.stringify(DEFAULT_SETTINGS),
    );
    return DEFAULT_SETTINGS;
  }
  return { ...DEFAULT_SETTINGS, ...JSON.parse(row.config_json) };
}

export function updateSettings(next: Partial<WorkbenchSettings>): WorkbenchSettings {
  const merged = { ...getSettings(), ...next };
  db.prepare(
    'INSERT INTO settings (id, config_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json',
  ).run(JSON.stringify(merged));
  return merged;
}

export function listScenarios(): ScenarioConfig[] {
  const rows = db.prepare('SELECT config_json FROM scenarios ORDER BY updated_at DESC').all() as Array<{
    config_json: string;
  }>;
  return rows.map((r) => JSON.parse(r.config_json) as ScenarioConfig);
}

export function getScenario(id: string): ScenarioConfig | null {
  const row = db.prepare('SELECT config_json FROM scenarios WHERE id = ?').get(id) as
    | { config_json: string }
    | undefined;
  return row ? (JSON.parse(row.config_json) as ScenarioConfig) : null;
}

export function saveScenario(scenario: ScenarioConfig): ScenarioConfig {
  db.prepare(
    `INSERT INTO scenarios (id, name, type, config_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       type = excluded.type,
       config_json = excluded.config_json,
       updated_at = excluded.updated_at`,
  ).run(
    scenario.id,
    scenario.name,
    scenario.type,
    JSON.stringify(scenario),
    scenario.createdAt,
    scenario.updatedAt,
  );
  return scenario;
}

export function deleteScenario(id: string): void {
  db.prepare('DELETE FROM scenarios WHERE id = ?').run(id);
}

export function listRuns(): RunRecord[] {
  const rows = db
    .prepare('SELECT * FROM runs ORDER BY started_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapRunRow);
}

export function getRun(id: string): RunRecord | null {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapRunRow(row) : null;
}

export function saveRun(run: RunRecord): void {
  db.prepare(
    `INSERT INTO runs (
       id, scenario_id, scenario_name, scenario_type, target_url, status,
       started_at, ended_at, jmx_path, jtl_path, cli_command, engine_used, is_baseline, scenario_snapshot_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       ended_at = excluded.ended_at,
       engine_used = excluded.engine_used,
       is_baseline = excluded.is_baseline`,
  ).run(
    run.id,
    run.scenarioId,
    run.scenarioName,
    run.scenarioType,
    run.targetUrl,
    run.status,
    run.startedAt,
    run.endedAt,
    run.jmxPath,
    run.jtlPath,
    run.cliCommand,
    run.engineUsed ?? null,
    run.isBaseline ? 1 : 0,
    JSON.stringify(run.scenarioSnapshot),
  );
}

export function setBaselineRun(runId: string): void {
  const target = getRun(runId);
  if (!target) return;
  db.prepare('UPDATE runs SET is_baseline = 0 WHERE scenario_id = ?').run(target.scenarioId);
  db.prepare('UPDATE runs SET is_baseline = 1 WHERE id = ?').run(runId);
}

export function deleteRun(runId: string): void {
  db.prepare('DELETE FROM runs WHERE id = ?').run(runId);
}

export function saveSample(sample: TimeSeriesSample): void {
  db.prepare(
    `INSERT INTO samples (
       run_id, second_offset, timestamp_ms, active_users, requests_count, rps,
       error_count, error_rate_pct, avg_ms, p50_ms, p95_ms, p99_ms, max_ms,
       bytes_per_sec, generator_cpu_pct, generator_heap_mb
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id, second_offset) DO UPDATE SET
       timestamp_ms = excluded.timestamp_ms,
       active_users = excluded.active_users,
       requests_count = excluded.requests_count,
       rps = excluded.rps,
       error_count = excluded.error_count,
       error_rate_pct = excluded.error_rate_pct,
       avg_ms = excluded.avg_ms,
       p50_ms = excluded.p50_ms,
       p95_ms = excluded.p95_ms,
       p99_ms = excluded.p99_ms,
       max_ms = excluded.max_ms,
       bytes_per_sec = excluded.bytes_per_sec,
       generator_cpu_pct = excluded.generator_cpu_pct,
       generator_heap_mb = excluded.generator_heap_mb`,
  ).run(
    sample.runId,
    sample.secondOffset,
    sample.timestampMs,
    sample.activeUsers,
    sample.requestsCount,
    sample.rps,
    sample.errorCount,
    sample.errorRatePct,
    sample.avgMs,
    sample.p50Ms,
    sample.p95Ms,
    sample.p99Ms,
    sample.maxMs,
    sample.bytesPerSec,
    sample.generatorCpuPct,
    sample.generatorHeapMb,
  );
}

export function getSamples(runId: string): TimeSeriesSample[] {
  const rows = db
    .prepare('SELECT * FROM samples WHERE run_id = ? ORDER BY second_offset ASC')
    .all(runId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    runId: String(r.run_id),
    secondOffset: Number(r.second_offset),
    timestampMs: Number(r.timestamp_ms),
    activeUsers: Number(r.active_users),
    requestsCount: Number(r.requests_count),
    rps: Number(r.rps),
    errorCount: Number(r.error_count),
    errorRatePct: Number(r.error_rate_pct),
    avgMs: Number(r.avg_ms),
    p50Ms: Number(r.p50_ms),
    p95Ms: Number(r.p95_ms),
    p99Ms: Number(r.p99_ms),
    maxMs: Number(r.max_ms),
    bytesPerSec: Number(r.bytes_per_sec),
    generatorCpuPct: Number(r.generator_cpu_pct),
    generatorHeapMb: Number(r.generator_heap_mb),
  }));
}

export function saveReport(report: ReportModel): void {
  db.prepare('DELETE FROM findings WHERE run_id = ?').run(report.runId);

  const insertFinding = db.prepare(
    `INSERT INTO findings (id, run_id, rule_name, category, severity, title, explanation, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const f of report.findings) {
    insertFinding.run(
      f.id,
      f.runId,
      f.ruleName,
      f.category,
      f.severity,
      f.title,
      f.explanation,
      JSON.stringify(f.evidence),
    );
  }

  db.prepare(
    `INSERT INTO reports (
       run_id, verdict, verdict_summary, generated_at, headline_json,
       error_breakdown_json, endpoints_json, ai_narrative_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id) DO UPDATE SET
       verdict = excluded.verdict,
       verdict_summary = excluded.verdict_summary,
       generated_at = excluded.generated_at,
       headline_json = excluded.headline_json,
       error_breakdown_json = excluded.error_breakdown_json,
       endpoints_json = excluded.endpoints_json,
       ai_narrative_json = excluded.ai_narrative_json`,
  ).run(
    report.runId,
    report.verdict,
    report.verdictSummary,
    report.generatedAt,
    JSON.stringify(report.headline),
    JSON.stringify(report.errorBreakdown),
    JSON.stringify(report.endpoints),
    report.aiNarrative ? JSON.stringify(report.aiNarrative) : null,
  );
}

export function saveAiNarrative(runId: string, narrative: AiNarrative): void {
  db.prepare('UPDATE reports SET ai_narrative_json = ? WHERE run_id = ?').run(
    JSON.stringify(narrative),
    runId,
  );
}

export function getReport(runId: string): ReportModel | null {
  const row = db.prepare('SELECT * FROM reports WHERE run_id = ?').get(runId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const findingRows = db
    .prepare('SELECT * FROM findings WHERE run_id = ?')
    .all(runId) as Array<Record<string, unknown>>;

  const findings: Finding[] = findingRows.map((f) => ({
    id: String(f.id),
    runId: String(f.run_id),
    ruleName: String(f.rule_name),
    category: String(f.category) as Finding['category'],
    severity: String(f.severity) as Finding['severity'],
    title: String(f.title),
    explanation: String(f.explanation),
    evidence: JSON.parse(String(f.evidence_json)),
  }));

  const samples = getSamples(runId);
  const headline = JSON.parse(String(row.headline_json));
  const run = getRun(runId);

  let baselineComparison: ReportModel['baselineComparison'] = null;
  if (run && !run.isBaseline) {
    const baseRow = db
      .prepare(
        'SELECT id, scenario_name, engine_used, target_url, scenario_type, scenario_snapshot_json FROM runs WHERE scenario_id = ? AND is_baseline = 1 AND id != ? LIMIT 1',
      )
      .get(run.scenarioId, run.id) as
      | {
          id: string;
          scenario_name: string;
          engine_used: string | null;
          target_url: string;
          scenario_type: string;
          scenario_snapshot_json: string;
        }
      | undefined;
    if (baseRow) {
      const baseReportRow = db
        .prepare('SELECT headline_json FROM reports WHERE run_id = ?')
        .get(baseRow.id) as { headline_json: string } | undefined;
      if (baseReportRow) {
        const baselineName = `${baseRow.scenario_name} (${baseRow.id.slice(0, 8)})`;
        const baseScenario = JSON.parse(baseRow.scenario_snapshot_json) as ScenarioConfig;
        const blockedReason = baselineMismatchReason(
          {
            engineUsed: run.engineUsed,
            targetUrl: run.targetUrl,
            scenarioType: run.scenarioType,
            users: run.scenarioSnapshot.users,
          },
          {
            engineUsed: baseRow.engine_used,
            targetUrl: baseRow.target_url,
            scenarioType: baseRow.scenario_type,
            users: baseScenario.users,
          },
        );
        if (blockedReason) {
          baselineComparison = {
            baselineRunId: baseRow.id,
            baselineName,
            p95DeltaMs: 0,
            p95DeltaPct: 0,
            errorRateDeltaPct: 0,
            rpsDeltaPct: 0,
            regressed: false,
            blockedReason,
          };
        } else {
          const baseHeadline = JSON.parse(baseReportRow.headline_json);
          const p95DeltaMs = Number((headline.p95Ms - baseHeadline.p95Ms).toFixed(1));
          const p95DeltaPct =
            baseHeadline.p95Ms > 0
              ? Number((((headline.p95Ms - baseHeadline.p95Ms) / baseHeadline.p95Ms) * 100).toFixed(1))
              : 0;
          const errorRateDeltaPct = Number((headline.errorRatePct - baseHeadline.errorRatePct).toFixed(2));
          const rpsDeltaPct =
            baseHeadline.avgRps > 0
              ? Number((((headline.avgRps - baseHeadline.avgRps) / baseHeadline.avgRps) * 100).toFixed(1))
              : 0;
          const regressed = p95DeltaPct > 15 || errorRateDeltaPct > 0.5 || rpsDeltaPct < -15;
          baselineComparison = {
            baselineRunId: baseRow.id,
            baselineName,
            p95DeltaMs,
            p95DeltaPct,
            errorRateDeltaPct,
            rpsDeltaPct,
            regressed,
            blockedReason: null,
          };
        }
      }
    }
  }

  return {
    runId: String(row.run_id),
    verdict: String(row.verdict) as ReportModel['verdict'],
    verdictSummary: String(row.verdict_summary),
    generatedAt: String(row.generated_at),
    headline,
    findings,
    errorBreakdown: JSON.parse(String(row.error_breakdown_json)),
    endpoints: JSON.parse(String(row.endpoints_json)),
    samples,
    aiNarrative: row.ai_narrative_json ? JSON.parse(String(row.ai_narrative_json)) : null,
    baselineComparison,
  };
}

function mapRunRow(r: Record<string, unknown>): RunRecord {
  return {
    id: String(r.id),
    scenarioId: String(r.scenario_id),
    scenarioName: String(r.scenario_name),
    scenarioType: String(r.scenario_type) as RunRecord['scenarioType'],
    targetUrl: String(r.target_url),
    status: String(r.status) as RunRecord['status'],
    startedAt: String(r.started_at),
    endedAt: r.ended_at ? String(r.ended_at) : null,
    jmxPath: String(r.jmx_path),
    jtlPath: String(r.jtl_path),
    cliCommand: String(r.cli_command),
    engineUsed: r.engine_used ? String(r.engine_used) : undefined,
    isBaseline: Number(r.is_baseline) === 1,
    scenarioSnapshot: JSON.parse(String(r.scenario_snapshot_json)),
  };
}

function migrateDecoupledSamples(): void {
  const done = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get('v1_decouple_samples') as { value: string } | undefined;
  if (done) return;

  db.prepare(
    `DELETE FROM scenarios WHERE id IN (
      'scen-load-checkout',
      'scen-stress-catalog',
      'scen-spike-flash',
      'scen-soak-session'
    )`,
  ).run();
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(
    'v1_decouple_samples',
    new Date().toISOString(),
  );
}

getSettings();
migrateDecoupledSamples();
