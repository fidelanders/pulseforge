import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type { ScenarioConfig } from './src/shared/types.ts';
import { getEnabledEndpoints } from './src/shared/scenarioHelpers.ts';
import { AiServiceError, buildRedactedAiPayload, generateAiNarrative } from './src/server/ai.ts';
import {
  deleteRun,
  deleteScenario,
  getReport,
  getRun,
  getScenario,
  getSettings,
  listRuns,
  listScenarios,
  saveAiNarrative,
  saveScenario,
  setBaselineRun,
  updateSettings,
} from './src/server/db.ts';
import { generateJunitXml, generateStaticHtmlReport } from './src/server/exporter.ts';
import { buildCliCommand, generateJmxPlan } from './src/server/generator.ts';
import { parseImportPayload } from './src/server/importers.ts';
import { getEngineStatus, installJMeterRuntime } from './src/server/jmeterManager.ts';
import { cancelRun, isRunActive, startRun, subscribeToRun } from './src/server/runner.ts';
import { instantiateSampleScenario, listSampleDefinitions } from './src/server/samples.ts';

const PORT = 3000;

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // --- Built-in Local Benchmark Targets for Instant Testing ---
  app.post('/api/bench/checkout', async (req, res) => {
    const jitter = 22 + Math.floor(Math.random() * 48);
    await new Promise((r) => setTimeout(r, jitter));
    res.json({
      status: 'authorized',
      transactionId: `tx-${Date.now().toString(36)}`,
      latencySimulatedMs: jitter,
    });
  });

  let catalogInFlight = 0;
  app.get('/api/bench/catalog', async (_req, res) => {
    catalogInFlight += 1;
    try {
      const activeUsers = catalogInFlight;
      // Real concurrency-based queueing knee above 12 simultaneous requests & pool errors above 22
      const queuePenalty = activeUsers > 12 ? Math.pow(activeUsers - 10, 1.9) * 5 : 0;
      const baseDelay = 25 + Math.floor(Math.random() * 35) + queuePenalty;
      await new Promise((r) => setTimeout(r, Math.min(2800, baseDelay)));

      if (activeUsers > 22 && Math.random() < 0.25) {
        return res.status(503).json({
          error: 'upstream_pool_exhausted',
          activeUsers,
        });
      }
      res.json({
        items: 24,
        activeUsers,
        queryMs: Math.round(baseDelay),
      });
    } finally {
      catalogInFlight = Math.max(0, catalogInFlight - 1);
    }
  });

  let flashInFlight = 0;
  app.get('/api/bench/flash', async (_req, res) => {
    flashInFlight += 1;
    try {
      const burst = flashInFlight > 10;
      const delay = burst
        ? 180 + Math.floor(Math.random() * 260)
        : 20 + Math.floor(Math.random() * 25);
      await new Promise((r) => setTimeout(r, delay));
      if (burst && Math.random() < 0.06) {
        return res.status(429).json({ error: 'burst_rate_shedding' });
      }
      res.json({ ok: true, mode: burst ? 'burst' : 'baseline', inFlight: flashInFlight });
    } finally {
      flashInFlight = Math.max(0, flashInFlight - 1);
    }
  });

  app.get('/api/bench/session', async (_req, res) => {
    const delay = 25 + Math.floor(Math.random() * 30);
    await new Promise((r) => setTimeout(r, delay));
    res.json({ valid: true, ttlSeconds: 3600 });
  });

  // --- Scenarios API ---
  app.get('/api/scenarios', (_req, res) => {
    res.json(listScenarios());
  });

  app.post('/api/scenarios', (req, res) => {
    const input = req.body as ScenarioConfig;
    if (!input || !input.name || !input.targetUrl) {
      return res.status(400).json({ error: 'Scenario name and targetUrl are required.' });
    }
    try {
      new URL(input.targetUrl);
    } catch {
      return res.status(400).json({ error: 'Target URL must be a valid http:// or https:// URL.' });
    }
    const now = new Date().toISOString();
    const scenario: ScenarioConfig = {
      ...input,
      id: input.id || `scen-${Date.now().toString(36)}`,
      createdAt: input.createdAt || now,
      updatedAt: now,
    };
    saveScenario(scenario);
    res.json(scenario);
  });

  app.delete('/api/scenarios/:id', (req, res) => {
    deleteScenario(req.params.id);
    res.json({ deleted: true });
  });

  app.post('/api/scenarios/preview-jmx', (req, res) => {
    const scenario = req.body as ScenarioConfig;
    const jmx = scenario.sourceJmxXml?.trim()
      ? scenario.sourceJmxXml
      : generateJmxPlan(scenario);
    const cliCommand = buildCliCommand(scenario, 'plan.jmx', 'results.jtl');
    res.json({ jmx, cliCommand });
  });

  app.post('/api/scenarios/import', (req, res) => {
    const body = req.body as {
      format?: 'auto' | 'postman' | 'jmx';
      filename?: string;
      content?: string;
    };
    if (!body || typeof body.content !== 'string') {
      return res.status(400).json({ error: 'File content is required for import.' });
    }
    try {
      const result = parseImportPayload({
        format: body.format ?? 'auto',
        filename: body.filename,
        content: body.content,
        settings: getSettings(),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse uploaded file.',
      });
    }
  });

  app.post('/api/scenarios/import-batch', (req, res) => {
    const body = req.body as { scenarios?: ScenarioConfig[] };
    if (!body || !Array.isArray(body.scenarios) || body.scenarios.length === 0) {
      return res.status(400).json({ error: 'At least one scenario is required.' });
    }
    const now = new Date().toISOString();
    const saved: ScenarioConfig[] = [];
    for (const item of body.scenarios) {
      const scenario: ScenarioConfig = {
        ...item,
        id: item.id || `scen-${Date.now().toString(36)}-${saved.length}`,
        createdAt: item.createdAt || now,
        updatedAt: now,
      };
      saveScenario(scenario);
      saved.push(scenario);
    }
    res.status(201).json(saved);
  });

  // --- Grouped Sample Library API (decoupled from user uploads) ---
  app.get('/api/samples', (_req, res) => {
    res.json(listSampleDefinitions());
  });

  app.post('/api/samples/load', (req, res) => {
    const body = (req.body ?? {}) as { sampleId?: string; saveToLibrary?: boolean };
    const existingNames = listScenarios().map((s) => s.name);

    if (!body.sampleId) {
      return res.status(400).json({ error: 'sampleId is required.' });
    }

    const instantiated = instantiateSampleScenario(body.sampleId, existingNames);
    if (!instantiated) {
      return res.status(404).json({ error: 'Sample file not found.' });
    }

    if (body.saveToLibrary) {
      saveScenario(instantiated);
    }

    res.status(201).json(instantiated);
  });

  // --- Runs API ---
  app.get('/api/runs', (_req, res) => {
    const runs = listRuns().map((run) => {
      const report = getReport(run.id);
      return {
        ...run,
        verdict: report?.verdict ?? null,
        headline: report?.headline ?? null,
      };
    });
    res.json(runs);
  });

  app.post('/api/runs', async (req, res) => {
    const body = req.body as { scenarioId?: string; scenario?: ScenarioConfig };
    let scenario: ScenarioConfig | null = null;
    if (body.scenario) {
      scenario = body.scenario;
    } else if (body.scenarioId) {
      scenario = getScenario(body.scenarioId);
    }
    if (!scenario) {
      return res.status(404).json({ error: 'Scenario not found.' });
    }
    const endpointsToRun = getEnabledEndpoints(scenario);
    if (endpointsToRun.length === 0) {
      return res.status(400).json({ error: 'Select at least one endpoint in the thread group before running.' });
    }
    try {
      for (const ep of endpointsToRun) {
        new URL(ep.targetUrl);
      }
    } catch {
      return res.status(400).json({ error: 'Every selected endpoint must have a valid target URL.' });
    }
    const run = await startRun(scenario);
    res.status(201).json(run);
  });

  app.get('/api/runs/:id', (req, res) => {
    const run = getRun(req.params.id);
    if (!run) {
      return res.status(404).json({ error: 'Run not found.' });
    }
    const report = getReport(run.id);
    let jmxPreview = '';
    if (fs.existsSync(run.jmxPath)) {
      jmxPreview = fs.readFileSync(run.jmxPath, 'utf8');
    } else {
      jmxPreview = generateJmxPlan(run.scenarioSnapshot);
    }
    const runDir = path.dirname(run.jmxPath);
    const jmeterLogPath = path.join(runDir, 'jmeter.log');
    const execLogPath = path.join(runDir, 'execution.log');
    let logPreview = '';
    if (fs.existsSync(jmeterLogPath)) {
      logPreview = fs.readFileSync(jmeterLogPath, 'utf8');
    } else if (fs.existsSync(execLogPath)) {
      logPreview = fs.readFileSync(execLogPath, 'utf8');
    }
    res.json({ run, report, jmxPreview, logPreview });
  });

  app.delete('/api/runs/:id', (req, res) => {
    const run = getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found.' });
    if (isRunActive(run.id)) {
      cancelRun(run.id);
    }
    deleteRun(run.id);
    const runDir = path.dirname(run.jmxPath);
    if (fs.existsSync(runDir)) {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
    res.json({ deleted: true });
  });

  app.post('/api/runs/:id/cancel', (req, res) => {
    const cancelled = cancelRun(req.params.id);
    res.json({ cancelled });
  });

  app.post('/api/runs/:id/baseline', (req, res) => {
    const run = getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found.' });
    setBaselineRun(run.id);
    res.json({ baselineRunId: run.id });
  });

  // --- SSE Live Progress Stream ---
  app.get('/api/runs/:id/stream', (req, res) => {
    const runId = req.params.id;
    const run = getRun(runId);
    if (!run) {
      return res.status(404).json({ error: 'Run not found.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    if (!isRunActive(runId)) {
      send({ type: run.status === 'cancelled' ? 'cancelled' : 'completed', run });
      res.end();
      return;
    }

    const unsubscribe = subscribeToRun(runId, (evt) => {
      send(evt);
      if (evt.type === 'completed' || evt.type === 'cancelled' || evt.type === 'failed') {
        unsubscribe();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe();
    });
  });

  // --- Exports (JMX, JTL, JUnit, JSON, Static HTML) ---
  app.get('/api/runs/:id/export/jmx', (req, res) => {
    const run = getRun(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found.' });
    const xml = fs.existsSync(run.jmxPath)
      ? fs.readFileSync(run.jmxPath, 'utf8')
      : generateJmxPlan(run.scenarioSnapshot);
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="${run.id}-plan.jmx"`);
    res.send(xml);
  });

  app.get('/api/runs/:id/export/jtl', (req, res) => {
    const run = getRun(req.params.id);
    if (!run || !fs.existsSync(run.jtlPath)) {
      return res.status(404).json({ error: 'JTL results file not found.' });
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${run.id}-results.jtl"`);
    res.sendFile(run.jtlPath);
  });

  app.get('/api/runs/:id/export/junit', (req, res) => {
    const run = getRun(req.params.id);
    const report = getReport(req.params.id);
    if (!run || !report) return res.status(404).json({ error: 'Report not found.' });
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="${run.id}-junit.xml"`);
    res.send(generateJunitXml(run, report));
  });

  app.get('/api/runs/:id/export/json', (req, res) => {
    const run = getRun(req.params.id);
    const report = getReport(req.params.id);
    if (!run || !report) return res.status(404).json({ error: 'Report not found.' });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${run.id}-report.json"`);
    res.send(JSON.stringify({ run, report }, null, 2));
  });

  app.get('/api/runs/:id/export/html', (req, res) => {
    const run = getRun(req.params.id);
    const report = getReport(req.params.id);
    if (!run || !report) return res.status(404).json({ error: 'Report not found.' });
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Content-Disposition', `attachment; filename="${run.id}-report.html"`);
    res.send(generateStaticHtmlReport(run, report));
  });

  // --- AI Layer (Redaction Preview & Generation) ---
  app.get('/api/runs/:id/ai-preview', (req, res) => {
    const run = getRun(req.params.id);
    const report = getReport(req.params.id);
    if (!run || !report) {
      return res.status(404).json({ error: 'Run or report not found.' });
    }
    res.json(buildRedactedAiPayload(run, report));
  });

  app.post('/api/runs/:id/ai-insights', async (req, res) => {
    const settings = getSettings();
    if (!settings.aiEnabled) {
      return res.status(400).json({ error: 'AI insights are disabled in Settings.' });
    }
    const run = getRun(req.params.id);
    const report = getReport(req.params.id);
    if (!run || !report) {
      return res.status(404).json({ error: 'Run or report not found.' });
    }
    try {
      const narrative = await generateAiNarrative(run, report);
      saveAiNarrative(run.id, narrative);
      res.json(narrative);
    } catch (err) {
      const status = err instanceof AiServiceError ? err.statusCode : 502;
      const message = err instanceof Error ? err.message : 'Failed to generate AI insights.';
      res.status(status).json({ error: message });
    }
  });

  // --- Engine & Settings API ---
  app.get('/api/engine/status', async (_req, res) => {
    const status = await getEngineStatus();
    res.json(status);
  });

  app.post('/api/engine/install', async (_req, res) => {
    try {
      const status = await installJMeterRuntime();
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to install Apache JMeter 5.6.3.',
      });
    }
  });

  app.get('/api/settings', (_req, res) => {
    res.json(getSettings());
  });

  app.put('/api/settings', (req, res) => {
    const updated = updateSettings(req.body);
    res.json(updated);
  });

  // --- Frontend Serving ---
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseForge running on http://0.0.0.0:${PORT}`);
  });
}

bootstrap();
