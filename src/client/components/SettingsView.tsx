import { useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Save, Server } from 'lucide-react';
import type { WorkbenchSettings } from '../../shared/types.ts';

export interface EngineStatus {
  javaAvailable: boolean;
  javaPath: string | null;
  javaVersion: string | null;
  jmeterAvailable: boolean;
  jmeterHomePath: string;
  jmeterJarPath: string | null;
  jmeterVersion: string | null;
  ready: boolean;
}

interface SettingsViewProps {
  settings: WorkbenchSettings;
  onSave: (next: WorkbenchSettings) => Promise<void>;
  onEngineUpdated?: (status: EngineStatus) => void;
}

export function SettingsView({ settings, onSave, onEngineUpdated }: SettingsViewProps) {
  const [form, setForm] = useState<WorkbenchSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const fetchEngine = async () => {
    const res = await fetch('/api/engine/status');
    const data = (await res.json()) as EngineStatus;
    setEngine(data);
    onEngineUpdated?.(data);
  };

  useEffect(() => {
    void fetchEngine();
  }, []);

  const handleInstallJMeter = async () => {
    setInstalling(true);
    setInstallError(null);
    try {
      const res = await fetch('/api/engine/install', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setInstallError(data.error || 'Failed to download Apache JMeter 5.6.3.');
      } else {
        setEngine(data as EngineStatus);
        onEngineUpdated?.(data as EngineStatus);
      }
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'Download error.');
    } finally {
      setInstalling(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSave(form);
      await fetchEngine();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Engine & Settings</h1>
        <p className="text-sm text-slate-600">
          Manage your local Apache JMeter 5.6.3 installation, default SLO thresholds, and safety limits.
        </p>
      </div>

      {/* Apache JMeter 5.6.3 Runtime Card */}
      <section
        className={`border rounded-xl p-6 space-y-4 ${
          engine?.ready ? 'bg-emerald-50/60 border-emerald-200' : 'bg-amber-50/60 border-amber-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`p-2.5 rounded-lg ${
                engine?.ready ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
              }`}
            >
              {engine?.ready ? <CheckCircle2 className="w-5 h-5" /> : <Server className="w-5 h-5" />}
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900">
                Apache JMeter {engine?.jmeterVersion ?? '5.6.3'} Runtime
              </h2>
              <p className="text-xs text-slate-700">
                {engine?.ready
                  ? `Ready for native subprocess execution · Java ${engine.javaVersion} · ${engine.jmeterHomePath}`
                  : 'Click Download & Install to fetch Apache JMeter 5.6.3 and Java 17 locally into ./tools/.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchEngine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-check
            </button>
            <button
              type="button"
              onClick={handleInstallJMeter}
              disabled={installing}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {installing
                ? 'Downloading...'
                : engine?.ready
                  ? 'Verify / Reinstall JMeter 5.6.3'
                  : 'Download JMeter 5.6.3 + Java 17'}
            </button>
          </div>
        </div>

        {engine && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono bg-white/80 border border-slate-200 rounded-lg p-3">
            <div>
              <span className="text-slate-500">Java 17:</span>{' '}
              <span className="text-slate-900">
                {engine.javaAvailable ? `${engine.javaVersion} (${engine.javaPath})` : 'Not found'}
              </span>
            </div>
            <div>
              <span className="text-slate-500">JMeter JAR:</span>{' '}
              <span className="text-slate-900">
                {engine.jmeterAvailable ? engine.jmeterJarPath : 'Not installed'}
              </span>
            </div>
          </div>
        )}

        {installError && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
            {installError}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-900">Default SLO Thresholds</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">p95 Max Latency (ms)</label>
            <input
              type="number"
              min={10}
              value={form.defaultP95MaxMs}
              onChange={(e) =>
                setForm({ ...form, defaultP95MaxMs: Math.max(10, Number(e.target.value) || 500) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">p99 Max Latency (ms)</label>
            <input
              type="number"
              min={10}
              value={form.defaultP99MaxMs}
              onChange={(e) =>
                setForm({ ...form, defaultP99MaxMs: Math.max(10, Number(e.target.value) || 900) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Max Error Rate (%)</label>
            <input
              type="number"
              min={0}
              step={0.1}
              value={form.defaultErrorRateMaxPct}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultErrorRateMaxPct: Math.max(0, Number(e.target.value) || 1),
                })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-900">Safety Caps & JMeter Directory</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Max Virtual Users Guard</label>
            <input
              type="number"
              min={1}
              max={500}
              value={form.maxAllowedUsers}
              onChange={(e) =>
                setForm({ ...form, maxAllowedUsers: Math.max(1, Number(e.target.value) || 120) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Max Allowed RPS Guard</label>
            <input
              type="number"
              min={1}
              max={5000}
              value={form.maxAllowedRps}
              onChange={(e) =>
                setForm({ ...form, maxAllowedRps: Math.max(1, Number(e.target.value) || 500) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700">
            Apache JMeter 5.6.3 Home Directory
          </label>
          <input
            type="text"
            value={form.jmeterHomePath}
            onChange={(e) => setForm({ ...form, jmeterHomePath: e.target.value })}
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Optional AI Insights Layer</h2>
            <p className="text-xs text-slate-500">
              Uses server-side Gemini ({form.aiModel}) over redacted summary metrics and deterministic findings.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.aiEnabled}
              onChange={(e) => setForm({ ...form, aiEnabled: e.target.checked })}
              className="rounded border-slate-300"
            />
            Enabled
          </label>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
        {savedNotice && <span className="text-xs text-emerald-700 font-medium">Settings saved.</span>}
      </div>
    </form>
  );
}
