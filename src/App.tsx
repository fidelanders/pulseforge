import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileBarChart2,
  History,
  ListFilter,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  SlidersHorizontal,
  Upload,
  Zap,
} from 'lucide-react';
import type {
  AiNarrative,
  RunDetailResponse,
  RunRecord,
  ScenarioConfig,
  TimeSeriesSample,
  WorkbenchSettings,
} from './shared/types.ts';
import {
  getEnabledEndpoints,
  mergeScenariosIntoThreadGroup,
} from './shared/scenarioHelpers.ts';
import { HistoryView, type RunListItem } from './client/components/HistoryView.tsx';
import { ImportModal } from './client/components/ImportModal.tsx';
import { ReportView } from './client/components/ReportView.tsx';
import { RunCompleteModal } from './client/components/RunCompleteModal.tsx';
import {
  ScenarioWorkbench,
  type ActiveImportSource,
} from './client/components/ScenarioWorkbench.tsx';
import { SettingsView, type EngineStatus } from './client/components/SettingsView.tsx';

type ActiveSection = 'workbench' | 'report' | 'history' | 'settings';

interface MenuPreferences {
  visibleNav: Record<ActiveSection, boolean>;
  showSavedTests: boolean;
  showEngineFooter: boolean;
  sidebarCollapsed: boolean;
}

const MENU_PREFS_STORAGE_KEY = 'pulseforge_menu_prefs_v2';

const DEFAULT_MENU_PREFS: MenuPreferences = {
  visibleNav: {
    workbench: true,
    report: true,
    history: true,
    settings: true,
  },
  showSavedTests: true,
  showEngineFooter: true,
  sidebarCollapsed: false,
};

function loadMenuPrefs(): MenuPreferences {
  try {
    const raw = localStorage.getItem(MENU_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_MENU_PREFS;
    const parsed = JSON.parse(raw) as Partial<MenuPreferences>;
    return {
      visibleNav: {
        ...DEFAULT_MENU_PREFS.visibleNav,
        ...(parsed.visibleNav ?? {}),
      },
      showSavedTests: parsed.showSavedTests ?? DEFAULT_MENU_PREFS.showSavedTests,
      showEngineFooter: parsed.showEngineFooter ?? DEFAULT_MENU_PREFS.showEngineFooter,
      sidebarCollapsed: parsed.sidebarCollapsed ?? DEFAULT_MENU_PREFS.sidebarCollapsed,
    };
  } catch {
    return DEFAULT_MENU_PREFS;
  }
}

function createBlankScenario(settings: WorkbenchSettings): ScenarioConfig {
  const now = new Date().toISOString();
  const id = `scen-${Date.now().toString(36)}`;
  const defaultAssertions = [{ id: `assert-${Date.now()}`, field: 'status' as const, expected: '200' }];
  const defaultHeaders = [{ key: 'Accept', value: 'application/json' }];
  return {
    id,
    name: 'Untitled Performance Test',
    type: 'load',
    targetUrl: '',
    method: 'GET',
    headers: defaultHeaders,
    bodyTemplate: '',
    users: 10,
    rampUpSeconds: 2,
    durationSeconds: 15,
    loopCount: null,
    targetRps: 30,
    thinkTimeMs: 100,
    timeoutMs: 3000,
    allowInsecureSsl: false,
    stressConfig: {
      startUsers: 4,
      stepUsers: 6,
      stepDurationSeconds: 4,
      maxUsers: 36,
      stopOnErrorRatePct: 15,
    },
    spikeConfig: {
      baselineUsers: 4,
      spikeUsers: 28,
      spikeDelaySeconds: 4,
      spikeHoldSeconds: 5,
      recoverySeconds: 6,
    },
    slos: {
      p95MaxMs: settings.defaultP95MaxMs,
      p99MaxMs: settings.defaultP99MaxMs,
      errorRateMaxPct: settings.defaultErrorRateMaxPct,
      useDefaults: true,
    },
    assertions: defaultAssertions,
    endpoints: [
      {
        id: `ep-${Date.now().toString(36)}`,
        name: 'Primary Endpoint',
        targetUrl: '',
        method: 'GET',
        headers: defaultHeaders,
        bodyTemplate: '',
        assertions: defaultAssertions,
        enabled: true,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

const TYPE_ACCENTS: Record<string, string> = {
  load: 'text-blue-600',
  stress: 'text-amber-600',
  soak: 'text-emerald-600',
  spike: 'text-rose-600',
};

const NAV_ITEMS: Array<{
  id: ActiveSection;
  label: string;
  icon: typeof SlidersHorizontal;
  color: string;
}> = [
  { id: 'workbench', label: 'Test Builder', icon: SlidersHorizontal, color: 'text-blue-600' },
  { id: 'report', label: 'Reports', icon: FileBarChart2, color: 'text-emerald-600' },
  { id: 'history', label: 'Run History', icon: History, color: 'text-amber-600' },
  { id: 'settings', label: 'Engine & Settings', icon: Settings, color: 'text-indigo-600' },
];

export default function App() {
  const [section, setSection] = useState<ActiveSection>('workbench');
  const [menuPrefs, setMenuPrefs] = useState<MenuPreferences>(() => loadMenuPrefs());
  const [showMenuOptions, setShowMenuOptions] = useState(false);

  const [scenarios, setScenarios] = useState<ScenarioConfig[]>([]);
  const [selectedScenario, setSelectedScenario] = useState<ScenarioConfig | null>(null);
  const [activeImportSource, setActiveImportSource] = useState<ActiveImportSource | null>(null);
  const [directUploading, setDirectUploading] = useState(false);

  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [settings, setSettings] = useState<WorkbenchSettings | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);

  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [liveSamples, setLiveSamples] = useState<TimeSeriesSample[]>([]);
  const [liveTotals, setLiveTotals] = useState({ requests: 0, errors: 0 });
  const eventSourceRef = useRef<EventSource | null>(null);
  const finalizedRunIdRef = useRef<string | null>(null);

  const [completionState, setCompletionState] = useState<{
    run: RunRecord;
    detail: RunDetailResponse | null;
    error: string | null;
  } | null>(null);

  const [selectedReportDetail, setSelectedReportDetail] = useState<RunDetailResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const [confirmTargetScenario, setConfirmTargetScenario] = useState<ScenarioConfig | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(MENU_PREFS_STORAGE_KEY, JSON.stringify(menuPrefs));
    } catch {
      // Ignore storage quota issues
    }
  }, [menuPrefs]);

  useEffect(() => {
    if (!menuPrefs.visibleNav[section]) {
      const firstVisible = NAV_ITEMS.find((item) => menuPrefs.visibleNav[item.id]);
      if (firstVisible) {
        setSection(firstVisible.id);
      }
    }
  }, [menuPrefs.visibleNav, section]);

  const loadAll = useCallback(async () => {
    const [scenRes, runsRes, setRes, engRes] = await Promise.all([
      fetch('/api/scenarios'),
      fetch('/api/runs'),
      fetch('/api/settings'),
      fetch('/api/engine/status'),
    ]);
    const scenData = (await scenRes.json()) as ScenarioConfig[];
    const runsData = (await runsRes.json()) as RunListItem[];
    const setData = (await setRes.json()) as WorkbenchSettings;
    const engData = (await engRes.json()) as EngineStatus;

    setScenarios(scenData);
    setRuns(runsData);
    setSettings(setData);
    setEngineStatus(engData);
    setSelectedScenario((prev) => {
      if (prev && (scenData.some((s) => s.id === prev.id) || prev.targetUrl.trim().length > 0)) {
        return prev;
      }
      return scenData[0] ?? null;
    });
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      eventSourceRef.current?.close();
    };
  }, [loadAll]);

  const toggleNavVisibility = (id: ActiveSection) => {
    setMenuPrefs((prev) => {
      const currentlyVisible = prev.visibleNav[id];
      const visibleCount = NAV_ITEMS.filter((item) => prev.visibleNav[item.id]).length;
      if (currentlyVisible && visibleCount <= 1) {
        return prev;
      }
      return {
        ...prev,
        visibleNav: {
          ...prev.visibleNav,
          [id]: !currentlyVisible,
        },
      };
    });
  };

  const openReport = useCallback(async (runId: string) => {
    setMenuPrefs((prev) =>
      prev.visibleNav.report
        ? prev
        : { ...prev, visibleNav: { ...prev.visibleNav, report: true } },
    );
    setSection('report');
    setReportLoading(true);
    try {
      const res = await fetch(`/api/runs/${runId}`);
      if (!res.ok) throw new Error('Could not load run report.');
      const data = (await res.json()) as RunDetailResponse;
      setSelectedReportDetail(data);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setReportLoading(false);
    }
  }, []);

  const handleCreateNewTest = useCallback(() => {
    if (!settings) return;
    setBannerError(null);
    setBannerNotice(null);
    setCompletionState(null);
    setActiveRun(null);
    setActiveImportSource(null);
    setSelectedScenario(createBlankScenario(settings));
    setSection('workbench');
  }, [settings]);

  const applyImportedScenarios = useCallback(
    (imported: ScenarioConfig[], sourceFilename?: string, warnings: string[] = []) => {
      if (imported.length === 0) return;
      const primaryScenario = imported[0];
      const epCount = getEnabledEndpoints(primaryScenario).length;
      const importedIds = new Set(imported.map((s) => s.id));
      setScenarios((prev) => [...imported, ...prev.filter((s) => !importedIds.has(s.id))]);
      setSelectedScenario(primaryScenario);
      setActiveImportSource({
        filename: sourceFilename || 'uploaded plan',
        scenarioId: primaryScenario.id,
      });
      setActiveRun(null);
      setCompletionState(null);
      setBannerError(null);
      setBannerNotice(
        warnings.length > 0
          ? `Loaded ${epCount} ${epCount === 1 ? 'endpoint' : 'endpoints'} from ${sourceFilename || 'uploaded file'} (${warnings[0]}).`
          : `Loaded ${epCount} ${epCount === 1 ? 'endpoint' : 'endpoints'} into thread group from ${sourceFilename || 'uploaded file'}.`,
      );
      setSection('workbench');
    },
    [],
  );

  const handleDirectUpload = useCallback(
    async (file: File) => {
      setDirectUploading(true);
      setBannerError(null);
      setBannerNotice(null);
      try {
        const content = await file.text();
        const parseRes = await fetch('/api/scenarios/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, filename: file.name, format: 'auto' }),
        });
        const parsed = await parseRes.json();
        if (!parseRes.ok) {
          setBannerError(parsed.error || 'Could not parse uploaded file.');
          return;
        }
        const parsedList = parsed.scenarios as ScenarioConfig[];
        if (!parsedList || parsedList.length === 0) {
          setBannerError('No HTTP endpoints were found in the uploaded file.');
          return;
        }

        const merged = mergeScenariosIntoThreadGroup(parsedList, file.name);
        const saveRes = await fetch('/api/scenarios', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(merged),
        });
        const saved = await saveRes.json();
        if (!saveRes.ok) {
          setBannerError(saved.error || 'Failed to save uploaded endpoints.');
          return;
        }
        applyImportedScenarios([saved as ScenarioConfig], file.name, parsed.warnings || []);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Failed to upload file.');
      } finally {
        setDirectUploading(false);
      }
    },
    [applyImportedScenarios],
  );

  const handleSaveScenario = async (scenario: ScenarioConfig) => {
    setBannerError(null);
    const res = await fetch('/api/scenarios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scenario),
    });
    const data = await res.json();
    if (!res.ok) {
      setBannerError(data.error || 'Failed to save scenario.');
      return false;
    }
    const saved = data as ScenarioConfig;
    setSelectedScenario(saved);
    setScenarios((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      return exists ? prev.map((s) => (s.id === saved.id ? saved : s)) : [saved, ...prev];
    });
    return true;
  };

  const handleDeleteScenario = async (id: string) => {
    await fetch(`/api/scenarios/${id}`, { method: 'DELETE' });
    const remaining = scenarios.filter((s) => s.id !== id);
    setScenarios(remaining);
    setActiveImportSource((prev) => (prev?.scenarioId === id ? null : prev));
    setSelectedScenario(remaining[0] ?? null);
  };

  const finalizeRun = useCallback(
    (finalRun: RunRecord, errorMessage?: string | null) => {
      if (finalizedRunIdRef.current === finalRun.id) return;
      finalizedRunIdRef.current = finalRun.id;

      setActiveRun(finalRun);
      setCompletionState({
        run: finalRun,
        detail: null,
        error: errorMessage ?? null,
      });
      if (errorMessage) {
        setBannerError(errorMessage);
      }

      void loadAll();
      void fetch(`/api/runs/${finalRun.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((detail: RunDetailResponse | null) => {
          if (!detail) return;
          if (detail.report) {
            const reportErrors = detail.report.endpoints.reduce(
              (sum, ep) => sum + ep.errorCount,
              0,
            );
            setLiveTotals({
              requests: detail.report.headline.totalRequests,
              errors: reportErrors,
            });
          }
          setSelectedReportDetail(detail);
          setCompletionState((prev) =>
            prev && prev.run.id === finalRun.id ? { ...prev, run: detail.run, detail } : prev,
          );
        })
        .catch(() => {});
    },
    [loadAll],
  );

  const dispatchRun = async (scenario: ScenarioConfig) => {
    setBannerError(null);
    setBannerNotice(null);
    setConfirmTargetScenario(null);
    setCompletionState(null);
    finalizedRunIdRef.current = null;

    const savedOk = await handleSaveScenario(scenario);
    if (!savedOk) return;

    const res = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario }),
    });
    const data = await res.json();
    if (!res.ok) {
      setBannerError(data.error || 'Failed to start load test.');
      return;
    }

    const run = data as RunRecord;
    setActiveRun(run);
    setLiveSamples([]);
    setLiveTotals({ requests: 0, errors: 0 });
    setSection('workbench');

    eventSourceRef.current?.close();
    const es = new EventSource(`/api/runs/${run.id}/stream`);
    eventSourceRef.current = es;

    const pollUntilDone = async () => {
      for (let i = 0; i < 120; i++) {
        if (finalizedRunIdRef.current === run.id) return;
        await new Promise((r) => setTimeout(r, 1000));
        if (finalizedRunIdRef.current === run.id) return;
        try {
          const detailRes = await fetch(`/api/runs/${run.id}`);
          if (!detailRes.ok) continue;
          const detail = (await detailRes.json()) as RunDetailResponse;
          const status = detail.run.status;
          if (status === 'completed' || status === 'cancelled' || status === 'failed') {
            finalizeRun(
              detail.run,
              status === 'failed' ? 'Performance test execution failed.' : null,
            );
            return;
          }
        } catch {
          // Ignore transient poll error
        }
      }
    };

    es.onmessage = (msg) => {
      const evt = JSON.parse(msg.data) as
        | { type: 'started'; run: RunRecord }
        | { type: 'sample'; sample: TimeSeriesSample; totalRequests: number; totalErrors: number }
        | { type: 'completed'; run: RunRecord; totalRequests?: number; totalErrors?: number }
        | { type: 'cancelled'; run: RunRecord; totalRequests?: number; totalErrors?: number }
        | { type: 'failed'; run: RunRecord; error: string };

      if (evt.type === 'started') {
        setActiveRun(evt.run);
      } else if (evt.type === 'sample') {
        setLiveSamples((prev) => {
          const idx = prev.findIndex((s) => s.secondOffset === evt.sample.secondOffset);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = evt.sample;
            return next;
          }
          return [...prev, evt.sample];
        });
        setLiveTotals({ requests: evt.totalRequests, errors: evt.totalErrors });
      } else if (evt.type === 'completed' || evt.type === 'cancelled') {
        es.close();
        if (typeof evt.totalRequests === 'number' && typeof evt.totalErrors === 'number') {
          setLiveTotals({ requests: evt.totalRequests, errors: evt.totalErrors });
        }
        finalizeRun(evt.run, null);
      } else if (evt.type === 'failed') {
        es.close();
        finalizeRun(evt.run, evt.error);
      }
    };

    es.onerror = () => {
      es.close();
      if (finalizedRunIdRef.current !== run.id) {
        void pollUntilDone();
      }
    };
  };

  const handleRequestRun = async (scenario: ScenarioConfig) => {
    const enabledEndpoints = getEnabledEndpoints(scenario);
    if (enabledEndpoints.length === 0) {
      setBannerError('Select at least one endpoint in the thread group before running.');
      return;
    }
    let hasExternal = false;
    for (const ep of enabledEndpoints) {
      if (!ep.targetUrl.trim()) {
        setBannerError(`Enter a Target URL for "${ep.name}" before running.`);
        return;
      }
      try {
        const parsed = new URL(ep.targetUrl);
        if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
          hasExternal = true;
        }
      } catch {
        setBannerError(`Target URL for "${ep.name}" must be a valid http:// or https:// URL.`);
        return;
      }
    }
    if (hasExternal) {
      setConfirmTargetScenario(scenario);
      return;
    }
    await dispatchRun(scenario);
  };

  const handleCancelRun = async (runId: string) => {
    await fetch(`/api/runs/${runId}/cancel`, { method: 'POST' });
  };

  const handlePinBaseline = async (runId: string) => {
    await fetch(`/api/runs/${runId}/baseline`, { method: 'POST' });
    await loadAll();
    if (selectedReportDetail?.run.id === runId) {
      await openReport(runId);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    await fetch(`/api/runs/${runId}`, { method: 'DELETE' });
    if (selectedReportDetail?.run.id === runId) {
      setSelectedReportDetail(null);
    }
    await loadAll();
  };

  const handleSaveSettings = async (next: WorkbenchSettings) => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const updated = (await res.json()) as WorkbenchSettings;
    setSettings(updated);
  };

  const handleNarrativeSaved = (runId: string, narrative: AiNarrative) => {
    setSelectedReportDetail((prev) => {
      if (!prev || prev.run.id !== runId || !prev.report) return prev;
      return {
        ...prev,
        report: {
          ...prev.report,
          aiNarrative: narrative,
        },
      };
    });
  };

  const visibleNavItems = NAV_ITEMS.filter((item) => menuPrefs.visibleNav[item.id]);
  const hiddenCount =
    NAV_ITEMS.filter((item) => !menuPrefs.visibleNav[item.id]).length +
    (menuPrefs.showSavedTests ? 0 : 1) +
    (menuPrefs.showEngineFooter ? 0 : 1);

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'queued';

  const breadcrumbLabel =
    section === 'workbench'
      ? isRunning && activeRun
        ? `Running / ${activeRun.scenarioName}`
        : selectedScenario
          ? `Test Builder / ${selectedScenario.name || 'Untitled'}`
          : 'Test Builder'
      : section === 'report'
        ? `Reports / ${selectedReportDetail?.run.scenarioName ?? 'Report'}`
        : section === 'history'
          ? 'Run History'
          : 'Engine & Settings';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Collapsible Sidebar Navigation */}
      {!menuPrefs.sidebarCollapsed && (
        <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between">
          <div className="p-4 space-y-5">
            {/* Brand + Menu Options Controls */}
            <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" />
                </span>
                <span className="font-display text-base font-bold tracking-tight text-slate-900 truncate">
                  PulseForge
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowMenuOptions((v) => !v)}
                  title="Menu Options — hide or show menu items"
                  aria-label="Menu Options"
                  className={`p-1.5 rounded-lg transition-colors ${
                    showMenuOptions || hiddenCount > 0
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <ListFilter className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMenuPrefs((prev) => ({ ...prev, sidebarCollapsed: true }))
                  }
                  title="Collapse sidebar"
                  aria-label="Collapse sidebar"
                  className="p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 rounded-lg transition-colors"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Menu Options Customizer Panel */}
            {showMenuOptions && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">Menu Options</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMenuPrefs(DEFAULT_MENU_PREFS)}
                      className="text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      Show All
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setMenuPrefs((prev) => ({
                          ...prev,
                          visibleNav: {
                            workbench: true,
                            report: true,
                            history: false,
                            settings: false,
                          },
                          showEngineFooter: false,
                        }))
                      }
                      className="text-[11px] font-medium text-indigo-600 hover:underline"
                    >
                      Minimal
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500">Navigation Items</div>
                  {NAV_ITEMS.map((item) => {
                    const visible = menuPrefs.visibleNav[item.id];
                    const visibleCount = visibleNavItems.length;
                    const disabled = visible && visibleCount <= 1;
                    return (
                      <label
                        key={item.id}
                        className={`flex items-center justify-between gap-2 text-xs ${
                          disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      >
                        <span className="text-slate-700">{item.label}</span>
                        <input
                          type="checkbox"
                          checked={visible}
                          disabled={disabled}
                          onChange={() => toggleNavVisibility(item.id)}
                          className="rounded border-slate-300"
                        />
                      </label>
                    );
                  })}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-200">
                  <div className="text-[11px] font-medium text-slate-500">Sidebar Sections</div>
                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span className="text-slate-700">Saved Tests</span>
                    <input
                      type="checkbox"
                      checked={menuPrefs.showSavedTests}
                      onChange={(e) =>
                        setMenuPrefs((prev) => ({ ...prev, showSavedTests: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span className="text-slate-700">Engine Status Footer</span>
                    <input
                      type="checkbox"
                      checked={menuPrefs.showEngineFooter}
                      onChange={(e) =>
                        setMenuPrefs((prev) => ({
                          ...prev,
                          showEngineFooter: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Primary Navigation Links */}
            <nav className="space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const canHide = visibleNavItems.length > 1;
                return (
                  <div key={item.id} className="flex items-center gap-1 group">
                    <button
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={`flex-1 flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-blue-50 text-blue-900'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : item.color}`} />
                      {item.label}
                    </button>
                    {showMenuOptions && canHide && (
                      <button
                        type="button"
                        onClick={() => toggleNavVisibility(item.id)}
                        title={`Hide ${item.label}`}
                        aria-label={`Hide ${item.label}`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

              {hiddenCount > 0 && !showMenuOptions && (
                <button
                  type="button"
                  onClick={() => setShowMenuOptions(true)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-[11px] font-medium text-slate-500 hover:text-indigo-600 rounded-lg"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {hiddenCount} menu {hiddenCount === 1 ? 'item' : 'items'} hidden · Customize
                </button>
              )}
            </nav>

            {/* Saved Tests & Quick Actions (Create New Test replaces Sample Files) */}
            {menuPrefs.showSavedTests && (
              <div className="space-y-2.5 pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between px-2">
                  <span className="text-xs font-semibold text-slate-500">Tests</span>
                  <button
                    type="button"
                    onClick={() => setShowImportModal(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                    Import
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCreateNewTest}
                  disabled={isRunning}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create New Test
                </button>

                {scenarios.length === 0 ? (
                  <div className="px-2.5 py-3 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500 space-y-2">
                    <p>No saved tests yet.</p>
                    <button
                      type="button"
                      onClick={() => setShowImportModal(true)}
                      className="font-medium text-indigo-600 hover:underline"
                    >
                      Upload Postman / JMX file
                    </button>
                  </div>
                ) : (
                  <div className="space-y-0.5 max-h-72 overflow-y-auto">
                    {scenarios.map((s) => {
                      const isSelected = selectedScenario?.id === s.id && section === 'workbench';
                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={isRunning}
                          onClick={() => {
                            setSelectedScenario(s);
                            setSection('workbench');
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                            isSelected
                              ? 'bg-blue-50 text-blue-950'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="text-xs font-semibold truncate">{s.name}</div>
                          <div className="text-[11px] text-slate-500 capitalize font-mono">
                            <span className={TYPE_ACCENTS[s.type] || 'text-slate-600'}>{s.type}</span> ·{' '}
                            {s.method}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {menuPrefs.showEngineFooter && (
            <div className="p-4 border-t border-slate-100 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    engineStatus?.ready ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
                <span>
                  {engineStatus?.ready ? 'Apache JMeter 5.6.3 Ready' : 'JMeter Setup Available'}
                </span>
              </div>
              <div className="text-slate-500">
                {runs.length} recorded {runs.length === 1 ? 'run' : 'runs'} stored locally
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {menuPrefs.sidebarCollapsed && (
              <button
                type="button"
                onClick={() =>
                  setMenuPrefs((prev) => ({ ...prev, sidebarCollapsed: false }))
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
              >
                <PanelLeftOpen className="w-3.5 h-3.5" />
                Menu
              </button>
            )}
            <div className="text-xs font-medium text-slate-500 truncate">
              PulseForge / <span className="text-slate-900">{breadcrumbLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (menuPrefs.sidebarCollapsed) {
                  setMenuPrefs((prev) => ({ ...prev, sidebarCollapsed: false }));
                }
                setShowMenuOptions((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ListFilter className="w-3.5 h-3.5" />
              Menu Options
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-6 max-w-6xl w-full mx-auto space-y-5">
          {bannerError && (
            <div className="flex items-center justify-between gap-3 p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{bannerError}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                className="font-medium hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {bannerNotice && !isRunning && (
            <div className="flex items-center justify-between gap-3 p-3.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-800">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-indigo-600" />
                <span>{bannerNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                className="font-medium hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {section === 'workbench' && settings && (
            <ScenarioWorkbench
              scenario={selectedScenario}
              activeImportSource={activeImportSource}
              settings={settings}
              activeRun={activeRun}
              liveSamples={liveSamples}
              liveTotals={liveTotals}
              directUploading={directUploading}
              onChange={setSelectedScenario}
              onCreateNewTest={handleCreateNewTest}
              onDirectUpload={handleDirectUpload}
              onSave={async (s) => {
                await handleSaveScenario(s);
              }}
              onDelete={handleDeleteScenario}
              onStartRun={handleRequestRun}
              onCancelRun={handleCancelRun}
              onOpenImport={() => setShowImportModal(true)}
            />
          )}

          {section === 'report' && (
            <ReportView
              detail={selectedReportDetail}
              loading={reportLoading}
              aiEnabled={settings?.aiEnabled ?? true}
              onPinBaseline={handlePinBaseline}
              onNarrativeSaved={handleNarrativeSaved}
            />
          )}

          {section === 'history' && (
            <HistoryView
              runs={runs}
              onOpenReport={openReport}
              onPinBaseline={handlePinBaseline}
              onDeleteRun={handleDeleteRun}
            />
          )}

          {section === 'settings' && settings && (
            <SettingsView
              settings={settings}
              onSave={handleSaveSettings}
              onEngineUpdated={setEngineStatus}
            />
          )}
        </main>
      </div>

      {/* External Target Confirmation Modal */}
      {confirmTargetScenario && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center gap-2.5 text-slate-900">
              <Activity className="w-5 h-5 text-amber-600" />
              <h2 className="text-base font-semibold">Confirm External Load Target</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              You are about to send HTTP load traffic via Apache JMeter to an external host. Confirm you own or have permission to test this endpoint:
            </p>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono space-y-1 max-h-40 overflow-y-auto">
              {getEnabledEndpoints(confirmTargetScenario).map((ep) => (
                <div key={ep.id} className="truncate">
                  {ep.method} {ep.targetUrl}
                </div>
              ))}
              <div className="pt-1 border-t border-slate-200 text-slate-600">
                Profile: {confirmTargetScenario.type} · Users: {confirmTargetScenario.users} ·{' '}
                {(confirmTargetScenario.type === 'load' || confirmTargetScenario.type === 'soak') &&
                confirmTargetScenario.loopCount &&
                confirmTargetScenario.loopCount > 0
                  ? `Loops: ${confirmTargetScenario.loopCount} per user`
                  : `Duration: ${confirmTargetScenario.durationSeconds}s`}{' '}
                · Rate Cap:{' '}
                {confirmTargetScenario.targetRps ? `${confirmTargetScenario.targetRps} req/s` : 'Uncapped'}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmTargetScenario(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => dispatchRun(confirmTargetScenario)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                Confirm & Start Test
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Test Completion Modal */}
      {completionState && (
        <RunCompleteModal
          run={completionState.run}
          detail={completionState.detail}
          liveTotals={liveTotals}
          errorMessage={completionState.error}
          onClose={() => {
            setCompletionState(null);
            setActiveRun(null);
          }}
          onViewReport={(runId) => {
            setCompletionState(null);
            setActiveRun(null);
            void openReport(runId);
          }}
          onCreateNewTest={handleCreateNewTest}
        />
      )}

      {/* Postman Collection & JMX Import Modal */}
      {showImportModal && (
        <ImportModal
          onClose={() => setShowImportModal(false)}
          onImported={(imported, sourceFilename) => {
            setShowImportModal(false);
            applyImportedScenarios(imported, sourceFilename);
          }}
        />
      )}
    </div>
  );
}
