import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileCode2,
  Flame,
  Gauge,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import type {
  AssertionRule,
  EndpointStep,
  HttpMethod,
  RunRecord,
  ScenarioConfig,
  ScenarioType,
  TimeSeriesSample,
  WorkbenchSettings,
} from '../../shared/types.ts';
import {
  getEnabledEndpoints,
  getScenarioEndpoints,
  syncPrimaryFieldsFromEndpoints,
} from '../../shared/scenarioHelpers.ts';
import { TelemetryCharts } from './TelemetryCharts.tsx';

export interface ActiveImportSource {
  filename: string;
  scenarioId: string;
}

interface ScenarioWorkbenchProps {
  scenario: ScenarioConfig | null;
  activeImportSource: ActiveImportSource | null;
  settings: WorkbenchSettings;
  activeRun: RunRecord | null;
  liveSamples: TimeSeriesSample[];
  liveTotals: { requests: number; errors: number };
  directUploading: boolean;
  onChange: (next: ScenarioConfig) => void;
  onCreateNewTest: () => void;
  onDirectUpload: (file: File) => Promise<void>;
  onSave: (scenario: ScenarioConfig) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onStartRun: (scenario: ScenarioConfig) => Promise<void>;
  onCancelRun: (runId: string) => Promise<void>;
  onOpenImport: () => void;
}

const SCENARIO_CARDS: Array<{
  type: ScenarioType;
  label: string;
  tagline: string;
  icon: typeof Gauge;
  activeClass: string;
  iconClass: string;
}> = [
  {
    type: 'load',
    label: 'Load Test',
    tagline: 'Verify steady everyday traffic',
    icon: Gauge,
    activeClass: 'bg-blue-50 border-blue-500 ring-1 ring-blue-500',
    iconClass: 'text-blue-600 bg-blue-100',
  },
  {
    type: 'stress',
    label: 'Stress Test',
    tagline: 'Find where the server breaks',
    icon: Flame,
    activeClass: 'bg-amber-50 border-amber-500 ring-1 ring-amber-500',
    iconClass: 'text-amber-600 bg-amber-100',
  },
  {
    type: 'soak',
    label: 'Soak Test',
    tagline: 'Check long-term stability & leaks',
    icon: Clock,
    activeClass: 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500',
    iconClass: 'text-emerald-600 bg-emerald-100',
  },
  {
    type: 'spike',
    label: 'Spike Test',
    tagline: 'Measure sudden burst & recovery',
    icon: Zap,
    activeClass: 'bg-rose-50 border-rose-500 ring-1 ring-rose-500',
    iconClass: 'text-rose-600 bg-rose-100',
  },
];

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

export function ScenarioWorkbench({
  scenario,
  activeImportSource,
  settings,
  activeRun,
  liveSamples,
  liveTotals,
  directUploading,
  onChange,
  onCreateNewTest,
  onDirectUpload,
  onSave,
  onDelete,
  onStartRun,
  onCancelRun,
  onOpenImport,
}: ScenarioWorkbenchProps) {
  const endpointFileInputRef = useRef<HTMLInputElement | null>(null);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const [cliPreview, setCliPreview] = useState('');
  const [jmxPreview, setJmxPreview] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedTab, setAdvancedTab] = useState<'request' | 'assertions' | 'slos' | 'jmx'>('request');
  const [copiedCli, setCopiedCli] = useState(false);
  const [saving, setSaving] = useState(false);

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'queued';

  const endpoints = scenario ? getScenarioEndpoints(scenario) : [];
  const activeEndpoint =
    endpoints.find((ep) => ep.id === selectedEndpointId) ?? endpoints[0] ?? null;
  const enabledCount = endpoints.filter((ep) => ep.enabled !== false).length;

  useEffect(() => {
    if (!scenario) {
      setSelectedEndpointId(null);
      return;
    }
    const list = getScenarioEndpoints(scenario);
    setSelectedEndpointId((prev) => (prev && list.some((e) => e.id === prev) ? prev : list[0]?.id ?? null));
  }, [scenario?.id, scenario?.endpoints?.length]);

  useEffect(() => {
    if (!scenario || isRunning) {
      return;
    }
    let cancelled = false;
    fetch('/api/scenarios/preview-jmx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scenario),
    })
      .then((r) => r.json())
      .then((data: { jmx: string; cliCommand: string }) => {
        if (!cancelled) {
          setCliPreview(data.cliCommand);
          setJmxPreview(data.jmx);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [scenario, isRunning]);

  const latestSample = liveSamples[liveSamples.length - 1];

  const handleCopyCli = async () => {
    if (!cliPreview) return;
    await navigator.clipboard.writeText(cliPreview);
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 1800);
  };

  const handleSave = async () => {
    if (!scenario) return;
    setSaving(true);
    try {
      await onSave(scenario);
    } finally {
      setSaving(false);
    }
  };

  const updateField = (patch: Partial<ScenarioConfig>) => {
    if (!scenario) return;
    onChange({ ...scenario, ...patch, sourceJmxXml: undefined });
  };

  const updateEndpointAt = (endpointId: string, patch: Partial<EndpointStep>) => {
    if (!scenario) return;
    const current = getScenarioEndpoints(scenario);
    const nextEndpoints = current.map((ep) => (ep.id === endpointId ? { ...ep, ...patch } : ep));
    const synced = syncPrimaryFieldsFromEndpoints({ ...scenario, sourceJmxXml: undefined }, nextEndpoints);
    onChange(synced);
  };

  const setAllEndpointsEnabled = (enabled: boolean) => {
    if (!scenario) return;
    const nextEndpoints = getScenarioEndpoints(scenario).map((ep) => ({ ...ep, enabled }));
    onChange(syncPrimaryFieldsFromEndpoints({ ...scenario, sourceJmxXml: undefined }, nextEndpoints));
  };

  const handleAddEndpoint = () => {
    if (!scenario) return;
    const current = getScenarioEndpoints(scenario);
    const newEp: EndpointStep = {
      id: `ep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: `Endpoint ${current.length + 1}`,
      targetUrl: '',
      method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }],
      bodyTemplate: '',
      assertions: [{ id: `assert-${Date.now()}`, field: 'status', expected: '200' }],
      enabled: true,
    };
    const nextEndpoints = [...current, newEp];
    onChange(syncPrimaryFieldsFromEndpoints({ ...scenario, sourceJmxXml: undefined }, nextEndpoints));
    setSelectedEndpointId(newEp.id);
  };

  const handleRemoveEndpoint = (endpointId: string) => {
    if (!scenario) return;
    const current = getScenarioEndpoints(scenario);
    if (current.length <= 1) return;
    const nextEndpoints = current.filter((ep) => ep.id !== endpointId);
    onChange(syncPrimaryFieldsFromEndpoints({ ...scenario, sourceJmxXml: undefined }, nextEndpoints));
    if (selectedEndpointId === endpointId) {
      setSelectedEndpointId(nextEndpoints[0]?.id ?? null);
    }
  };

  // State 1: While a test is running, hide all configuration and render only live execution telemetry
  if (isRunning && activeRun) {
    const runningEndpoints = getEnabledEndpoints(activeRun.scenarioSnapshot);
    return (
      <div className="space-y-6">
        <section className="bg-white border border-sky-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span
                  className="inline-block w-2 h-2 rounded-full bg-blue-600 animate-pulse"
                  aria-hidden="true"
                />
                <span className="font-semibold text-blue-700 capitalize">{activeRun.status}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">
                  {activeRun.engineUsed === 'jmeter-5.6.3' ? 'Apache JMeter 5.6.3' : 'HTTP Engine'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{activeRun.id}</span>
              </div>
              <h1 className="text-xl font-bold text-slate-900 truncate">
                {activeRun.scenarioName}
              </h1>
              <div className="text-xs font-mono text-slate-600 truncate">
                {runningEndpoints.length > 1
                  ? `${runningEndpoints.length} thread group endpoints running`
                  : `${activeRun.scenarioSnapshot.method} ${activeRun.scenarioSnapshot.targetUrl}`}{' '}
                · {activeRun.scenarioSnapshot.users} VUs ·{' '}
                {(activeRun.scenarioSnapshot.type === 'load' ||
                  activeRun.scenarioSnapshot.type === 'soak') &&
                activeRun.scenarioSnapshot.loopCount &&
                activeRun.scenarioSnapshot.loopCount > 0
                  ? `${activeRun.scenarioSnapshot.loopCount} loops`
                  : `${activeRun.scenarioSnapshot.durationSeconds}s`}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onCancelRun(activeRun.id)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Test
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Elapsed</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {liveSamples.length}s
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Requests</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {liveTotals.requests.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Current RPS</div>
              <div className="text-xl font-bold font-mono tabular-nums text-blue-700">
                {latestSample ? latestSample.rps : 0} req/s
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Latest p95</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {latestSample ? `${latestSample.p95Ms} ms` : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Errors</div>
              <div
                className={`text-xl font-bold font-mono tabular-nums ${
                  liveTotals.errors > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {liveTotals.errors.toLocaleString()}
              </div>
            </div>
          </div>

          {liveSamples.length > 0 ? (
            <TelemetryCharts
              samples={liveSamples}
              p95ThresholdMs={activeRun.scenarioSnapshot.slos.p95MaxMs}
              height={280}
            />
          ) : (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/70 text-xs text-slate-500">
              Starting load threads and collecting initial response telemetry...
            </div>
          )}
        </section>
      </div>
    );
  }

  // State 2: No active test selected — show Create New Test / Upload JMX instead of sample config
  if (!scenario) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto my-8 space-y-5">
        <input
          ref={emptyFileInputRef}
          type="file"
          accept=".jmx,.xml,.json,application/json,text/xml,application/xml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void onDirectUpload(file);
          }}
        />
        <div className="mx-auto w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
          <Gauge className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900">Create a Performance Test</h1>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Start a new test configuration from scratch, or upload an Apache JMeter (.jmx) or Postman (.json) file to populate all endpoints in your thread group.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onCreateNewTest}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Create New Test
          </button>
          <button
            type="button"
            onClick={() => emptyFileInputRef.current?.click()}
            disabled={directUploading}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <FileCode2 className="w-4 h-4" />
            {directUploading ? 'Loading File...' : 'Upload .jmx File'}
          </button>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            Import / Paste Collection
          </button>
        </div>
      </section>
    );
  }

  const isFromUpload = activeImportSource?.scenarioId === scenario.id;

  // State 3: Active test configuration builder
  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900">Configure Performance Test</h1>
            <p className="text-sm text-slate-600">
              All selected endpoints in the thread group run together locally with Apache JMeter 5.6.3.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCreateNewTest}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Create New Test
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Postman / JMX
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => onDelete(scenario.id)}
              title="Delete Test"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:text-rose-600 hover:border-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onStartRun(scenario)}
              disabled={enabledCount === 0}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {enabledCount > 1 ? `Run ${enabledCount} Endpoints` : 'Run Test'}
            </button>
          </div>
        </div>

        {/* Step 1: Test Type */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">1. Choose Test Type</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SCENARIO_CARDS.map((card) => {
              const Icon = card.icon;
              const isActive = scenario.type === card.type;
              return (
                <button
                  key={card.type}
                  type="button"
                  onClick={() => updateField({ type: card.type })}
                  className={`text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 ${
                    isActive
                      ? card.activeClass
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <span className={`p-2 rounded-lg shrink-0 ${card.iconClass}`}>
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">{card.label}</span>
                    <span className="block text-xs text-slate-600 mt-0.5">{card.tagline}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Target Endpoint & Thread Group Endpoints */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">2. Target Endpoint</span>
              <span className="text-xs text-slate-500">
                · {enabledCount} of {endpoints.length}{' '}
                {endpoints.length === 1 ? 'endpoint' : 'endpoints'} selected in thread group
              </span>
              {isFromUpload && activeImportSource && (
                <span className="text-xs text-indigo-700">
                  · Updated from <span className="font-mono">{activeImportSource.filename}</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={endpointFileInputRef}
                type="file"
                accept=".jmx,.xml,.json,application/json,text/xml,application/xml"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void onDirectUpload(file);
                }}
              />
              <button
                type="button"
                onClick={handleAddEndpoint}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Endpoint
              </button>
              <button
                type="button"
                onClick={() => endpointFileInputRef.current?.click()}
                disabled={directUploading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                {directUploading ? 'Uploading...' : 'Upload .jmx / .json'}
              </button>
            </div>
          </div>

          {/* Test Plan / Thread Group Name */}
          <div className="space-y-1">
            <label className="block text-xs text-slate-600">Test Plan Name</label>
            <input
              type="text"
              value={scenario.name}
              onChange={(e) => onChange({ ...scenario, name: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="JSONPlaceholder API Suite"
            />
          </div>

          {/* Thread Group Endpoints Selection Table (all selected by default) */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                Thread Group Endpoints ({enabledCount}/{endpoints.length} selected)
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setAllEndpointsEnabled(true)}
                  className="font-medium text-blue-600 hover:underline"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setAllEndpointsEnabled(false)}
                  className="font-medium text-slate-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {endpoints.map((ep) => {
                const isEditing = activeEndpoint?.id === ep.id;
                const checked = ep.enabled !== false;
                return (
                  <div
                    key={ep.id}
                    className={`px-3.5 py-2.5 flex items-center gap-3 transition-colors ${
                      isEditing ? 'bg-blue-50/70' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => updateEndpointAt(ep.id, { enabled: e.target.checked })}
                      aria-label={`Include ${ep.name} in run`}
                      className="rounded border-slate-300 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedEndpointId(ep.id)}
                      className="flex-1 min-w-0 text-left flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="text-xs font-mono font-semibold text-blue-700 shrink-0">
                          {ep.method}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {ep.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-mono text-slate-500 min-w-0">
                        <span className="truncate max-w-xs">
                          {ep.targetUrl || 'Enter URL below'}
                        </span>
                        <span>·</span>
                        <span className="shrink-0">
                          {ep.assertions.length} {ep.assertions.length === 1 ? 'rule' : 'rules'}
                        </span>
                      </div>
                    </button>
                    {endpoints.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveEndpoint(ep.id)}
                        title={`Remove ${ep.name}`}
                        aria-label={`Remove ${ep.name}`}
                        className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {activeEndpoint && (
            <div className="p-4 bg-slate-50/60 border border-slate-200 rounded-lg space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-4 space-y-1">
                  <label className="block text-xs text-slate-600">Selected Endpoint Name</label>
                  <input
                    type="text"
                    value={activeEndpoint.name}
                    onChange={(e) =>
                      updateEndpointAt(activeEndpoint.id, { name: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="API-001 - Get All Posts"
                  />
                </div>
                <div className="lg:col-span-2 space-y-1">
                  <label className="block text-xs text-slate-600">Method</label>
                  <select
                    value={activeEndpoint.method}
                    onChange={(e) =>
                      updateEndpointAt(activeEndpoint.id, {
                        method: e.target.value as HttpMethod,
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-6 space-y-1">
                  <label className="block text-xs text-slate-600">Target URL</label>
                  <input
                    type="url"
                    value={activeEndpoint.targetUrl}
                    onChange={(e) =>
                      updateEndpointAt(activeEndpoint.id, { targetUrl: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="https://api.example.com/v1/orders"
                  />
                </div>
              </div>

              {/* Inline Endpoint Assertion Summary & Quick Edit */}
              <div className="pt-2 border-t border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">
                    Endpoint Assertions ({activeEndpoint.assertions.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateEndpointAt(activeEndpoint.id, {
                        assertions: [
                          ...activeEndpoint.assertions,
                          { id: `assert-${Date.now()}`, field: 'status', expected: '200' },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Assertion
                  </button>
                </div>

                {activeEndpoint.assertions.map((rule, idx) => (
                  <div key={rule.id} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={rule.field}
                      onChange={(e) => {
                        const next = [...activeEndpoint.assertions];
                        next[idx] = {
                          ...rule,
                          field: e.target.value as AssertionRule['field'],
                        };
                        updateEndpointAt(activeEndpoint.id, { assertions: next });
                      }}
                      className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      <option value="status">HTTP Status Code</option>
                      <option value="body_contains">Body Contains Text</option>
                      <option value="url_contains">URL / Label Contains</option>
                      <option value="json_path_exists">JSON Path Exists</option>
                    </select>
                    <input
                      type="text"
                      value={rule.expected}
                      onChange={(e) => {
                        const next = [...activeEndpoint.assertions];
                        next[idx] = { ...rule, expected: e.target.value };
                        updateEndpointAt(activeEndpoint.id, { assertions: next });
                      }}
                      className="col-span-7 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateEndpointAt(activeEndpoint.id, {
                          assertions: activeEndpoint.assertions.filter((_, i) => i !== idx),
                        })
                      }
                      className="col-span-1 text-xs text-slate-400 hover:text-rose-600"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Step 3: Traffic Volume & Duration */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700">3. Traffic Volume & Duration</div>
            {(scenario.type === 'load' || scenario.type === 'soak') && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => updateField({ loopCount: null })}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    !scenario.loopCount || scenario.loopCount <= 0
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Run by Duration
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateField({
                      loopCount: scenario.loopCount && scenario.loopCount > 0 ? scenario.loopCount : 1,
                    })
                  }
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    scenario.loopCount && scenario.loopCount > 0
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Fixed Loops (JMeter)
                </button>
              </div>
            )}
          </div>

          {(scenario.type === 'load' || scenario.type === 'soak') && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs text-slate-600">Virtual Users</label>
                  <input
                    type="number"
                    min={1}
                    max={settings.maxAllowedUsers}
                    value={scenario.users}
                    onChange={(e) =>
                      updateField({ users: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs text-slate-600">Ramp-Up (seconds)</label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={scenario.rampUpSeconds}
                    onChange={(e) =>
                      updateField({ rampUpSeconds: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                {scenario.loopCount && scenario.loopCount > 0 ? (
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">Loops (per user)</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={scenario.loopCount}
                      onChange={(e) =>
                        updateField({ loopCount: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">Duration (seconds)</label>
                    <input
                      type="number"
                      min={3}
                      max={3600}
                      value={scenario.durationSeconds}
                      onChange={(e) =>
                        updateField({ durationSeconds: Math.max(3, Number(e.target.value) || 10) })
                      }
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label className="block text-xs text-slate-600">Max Requests / sec</label>
                  <input
                    type="number"
                    min={0}
                    max={settings.maxAllowedRps}
                    placeholder="Unlimited"
                    value={scenario.targetRps ?? ''}
                    onChange={(e) =>
                      updateField({
                        targetRps: e.target.value === '' ? null : Math.max(1, Number(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              {scenario.loopCount && scenario.loopCount > 0 && (
                <div className="text-xs font-mono text-slate-600">
                  Expected requests: {scenario.users} users × {scenario.loopCount}{' '}
                  {scenario.loopCount === 1 ? 'loop' : 'loops'} × {Math.max(1, enabledCount)}{' '}
                  {enabledCount === 1 ? 'endpoint' : 'endpoints'} ={' '}
                  <span className="font-semibold text-slate-900">
                    {(scenario.users * scenario.loopCount * Math.max(1, enabledCount)).toLocaleString()}
                  </span>{' '}
                  total requests
                </div>
              )}
            </div>
          )}

          {scenario.type === 'stress' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Start Users</label>
                <input
                  type="number"
                  min={1}
                  value={scenario.stressConfig.startUsers}
                  onChange={(e) =>
                    updateField({
                      stressConfig: {
                        ...scenario.stressConfig,
                        startUsers: Math.max(1, Number(e.target.value) || 1),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Add Users / Step</label>
                <input
                  type="number"
                  min={1}
                  value={scenario.stressConfig.stepUsers}
                  onChange={(e) =>
                    updateField({
                      stressConfig: {
                        ...scenario.stressConfig,
                        stepUsers: Math.max(1, Number(e.target.value) || 1),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Step Length (s)</label>
                <input
                  type="number"
                  min={2}
                  value={scenario.stressConfig.stepDurationSeconds}
                  onChange={(e) =>
                    updateField({
                      stressConfig: {
                        ...scenario.stressConfig,
                        stepDurationSeconds: Math.max(2, Number(e.target.value) || 2),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Max Users</label>
                <input
                  type="number"
                  min={2}
                  max={settings.maxAllowedUsers}
                  value={scenario.stressConfig.maxUsers}
                  onChange={(e) =>
                    updateField({
                      stressConfig: {
                        ...scenario.stressConfig,
                        maxUsers: Math.max(2, Number(e.target.value) || 10),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Total Duration (s)</label>
                <input
                  type="number"
                  min={5}
                  value={scenario.durationSeconds}
                  onChange={(e) =>
                    updateField({ durationSeconds: Math.max(5, Number(e.target.value) || 15) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          {scenario.type === 'spike' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Normal Users</label>
                <input
                  type="number"
                  min={1}
                  value={scenario.spikeConfig.baselineUsers}
                  onChange={(e) =>
                    updateField({
                      spikeConfig: {
                        ...scenario.spikeConfig,
                        baselineUsers: Math.max(1, Number(e.target.value) || 1),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Burst Peak Users</label>
                <input
                  type="number"
                  min={2}
                  max={settings.maxAllowedUsers}
                  value={scenario.spikeConfig.spikeUsers}
                  onChange={(e) =>
                    updateField({
                      spikeConfig: {
                        ...scenario.spikeConfig,
                        spikeUsers: Math.max(2, Number(e.target.value) || 10),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Before Burst (s)</label>
                <input
                  type="number"
                  min={2}
                  value={scenario.spikeConfig.spikeDelaySeconds}
                  onChange={(e) =>
                    updateField({
                      spikeConfig: {
                        ...scenario.spikeConfig,
                        spikeDelaySeconds: Math.max(2, Number(e.target.value) || 4),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Burst Hold (s)</label>
                <input
                  type="number"
                  min={2}
                  value={scenario.spikeConfig.spikeHoldSeconds}
                  onChange={(e) =>
                    updateField({
                      spikeConfig: {
                        ...scenario.spikeConfig,
                        spikeHoldSeconds: Math.max(2, Number(e.target.value) || 5),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-600">Recovery Watch (s)</label>
                <input
                  type="number"
                  min={2}
                  value={scenario.spikeConfig.recoverySeconds}
                  onChange={(e) =>
                    updateField({
                      spikeConfig: {
                        ...scenario.spikeConfig,
                        recoverySeconds: Math.max(2, Number(e.target.value) || 5),
                      },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Advanced Engineering Drawer */}
        <div className="pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-blue-600"
          >
            {showAdvanced ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
            Advanced Options (Headers, Body, SLOs & JMX Plan)
          </button>

          {showAdvanced && (
            <div className="mt-4 space-y-4">
              <div className="flex items-center gap-5 border-b border-slate-200">
                {[
                  { id: 'request', label: 'Headers & Body' },
                  { id: 'assertions', label: `Assertions (${activeEndpoint?.assertions.length ?? 0})` },
                  { id: 'slos', label: 'SLO Targets & Timeouts' },
                  { id: 'jmx', label: 'JMeter CLI & XML' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAdvancedTab(tab.id as typeof advancedTab)}
                    className={`pb-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      advancedTab === tab.id
                        ? 'border-blue-600 text-blue-600'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {advancedTab === 'request' && activeEndpoint && (
                <div className="space-y-4">
                  <div className="text-xs text-slate-500">
                    Editing headers & body for <strong className="text-slate-800">{activeEndpoint.name}</strong>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700">HTTP Headers</label>
                      <button
                        type="button"
                        onClick={() =>
                          updateEndpointAt(activeEndpoint.id, {
                            headers: [...activeEndpoint.headers, { key: '', value: '' }],
                          })
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Header
                      </button>
                    </div>
                    {activeEndpoint.headers.map((h, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2">
                        <input
                          type="text"
                          placeholder="Header name"
                          value={h.key}
                          onChange={(e) => {
                            const next = [...activeEndpoint.headers];
                            next[idx] = { ...h, key: e.target.value };
                            updateEndpointAt(activeEndpoint.id, { headers: next });
                          }}
                          className="col-span-5 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                        <input
                          type="text"
                          placeholder="Header value"
                          value={h.value}
                          onChange={(e) => {
                            const next = [...activeEndpoint.headers];
                            next[idx] = { ...h, value: e.target.value };
                            updateEndpointAt(activeEndpoint.id, { headers: next });
                          }}
                          className="col-span-6 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateEndpointAt(activeEndpoint.id, {
                              headers: activeEndpoint.headers.filter((_, i) => i !== idx),
                            })
                          }
                          className="col-span-1 text-xs text-slate-400 hover:text-rose-600"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Request Body Template
                    </label>
                    <textarea
                      rows={3}
                      value={activeEndpoint.bodyTemplate}
                      onChange={(e) =>
                        updateEndpointAt(activeEndpoint.id, { bodyTemplate: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                      placeholder='{"key": "value"}'
                    />
                  </div>
                </div>
              )}

              {advancedTab === 'assertions' && activeEndpoint && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-600">
                      Response assertions for <strong className="text-slate-800">{activeEndpoint.name}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateEndpointAt(activeEndpoint.id, {
                          assertions: [
                            ...activeEndpoint.assertions,
                            { id: `assert-${Date.now()}`, field: 'status', expected: '200' },
                          ],
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Assertion
                    </button>
                  </div>
                  {activeEndpoint.assertions.map((rule, idx) => (
                    <div key={rule.id} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={rule.field}
                        onChange={(e) => {
                          const next = [...activeEndpoint.assertions];
                          next[idx] = {
                            ...rule,
                            field: e.target.value as AssertionRule['field'],
                          };
                          updateEndpointAt(activeEndpoint.id, { assertions: next });
                        }}
                        className="col-span-4 px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="status">HTTP Status Code</option>
                        <option value="body_contains">Body Contains Text</option>
                        <option value="url_contains">URL / Label Contains</option>
                        <option value="json_path_exists">JSON Path Exists</option>
                      </select>
                      <input
                        type="text"
                        value={rule.expected}
                        onChange={(e) => {
                          const next = [...activeEndpoint.assertions];
                          next[idx] = { ...rule, expected: e.target.value };
                          updateEndpointAt(activeEndpoint.id, { assertions: next });
                        }}
                        className="col-span-7 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateEndpointAt(activeEndpoint.id, {
                            assertions: activeEndpoint.assertions.filter((_, i) => i !== idx),
                          })
                        }
                        className="col-span-1 text-xs text-slate-400 hover:text-rose-600"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {advancedTab === 'slos' && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">p95 Limit (ms)</label>
                    <input
                      type="number"
                      min={10}
                      value={scenario.slos.p95MaxMs}
                      onChange={(e) =>
                        updateField({
                          slos: {
                            ...scenario.slos,
                            p95MaxMs: Math.max(10, Number(e.target.value) || 500),
                            useDefaults: false,
                          },
                        })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">p99 Limit (ms)</label>
                    <input
                      type="number"
                      min={10}
                      value={scenario.slos.p99MaxMs}
                      onChange={(e) =>
                        updateField({
                          slos: {
                            ...scenario.slos,
                            p99MaxMs: Math.max(10, Number(e.target.value) || 900),
                            useDefaults: false,
                          },
                        })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">Error Limit (%)</label>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={scenario.slos.errorRateMaxPct}
                      onChange={(e) =>
                        updateField({
                          slos: {
                            ...scenario.slos,
                            errorRateMaxPct: Math.max(0, Number(e.target.value) || 1),
                            useDefaults: false,
                          },
                        })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">Think Time (ms)</label>
                    <input
                      type="number"
                      min={0}
                      value={scenario.thinkTimeMs}
                      onChange={(e) =>
                        updateField({ thinkTimeMs: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs text-slate-600">Timeout (ms)</label>
                    <input
                      type="number"
                      min={100}
                      value={scenario.timeoutMs}
                      onChange={(e) =>
                        updateField({ timeoutMs: Math.max(100, Number(e.target.value) || 3000) })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              {advancedTab === 'jmx' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">Equivalent JMeter 5.6.3 CLI</span>
                    <button
                      type="button"
                      onClick={handleCopyCli}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                    >
                      {copiedCli ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCli ? 'Copied' : 'Copy Command'}
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto">
                    {cliPreview}
                  </pre>
                  <pre className="p-3 bg-slate-50 border border-slate-200 text-slate-800 rounded-md text-xs font-mono max-h-64 overflow-auto">
                    {jmxPreview}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
