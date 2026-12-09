import { useEffect, useState } from 'react';
import { Clock, Flame, FolderOpen, Gauge, X, Zap } from 'lucide-react';
import type { ScenarioConfig, ScenarioType } from '../../shared/types.ts';

export interface SampleLibraryItem {
  sampleId: string;
  group: 'Load Testing' | 'Stress Testing' | 'Spike Testing' | 'Endurance Soak';
  title: string;
  description: string;
  endpointLabel: string;
  scenario: Omit<ScenarioConfig, 'id' | 'createdAt' | 'updatedAt'>;
}

interface SampleLibraryModalProps {
  onClose: () => void;
  onLoaded: (scenario: ScenarioConfig, savedToLibrary: boolean) => void;
}

const GROUP_STYLE: Record<
  ScenarioType,
  { icon: typeof Gauge; cardBorder: string; iconBox: string; accentText: string }
> = {
  load: {
    icon: Gauge,
    cardBorder: 'border-blue-200 hover:border-blue-400',
    iconBox: 'bg-blue-100 text-blue-600',
    accentText: 'text-blue-700',
  },
  stress: {
    icon: Flame,
    cardBorder: 'border-amber-200 hover:border-amber-400',
    iconBox: 'bg-amber-100 text-amber-600',
    accentText: 'text-amber-700',
  },
  spike: {
    icon: Zap,
    cardBorder: 'border-rose-200 hover:border-rose-400',
    iconBox: 'bg-rose-100 text-rose-600',
    accentText: 'text-rose-700',
  },
  soak: {
    icon: Clock,
    cardBorder: 'border-emerald-200 hover:border-emerald-400',
    iconBox: 'bg-emerald-100 text-emerald-600',
    accentText: 'text-emerald-700',
  },
};

export function SampleLibraryModal({ onClose, onLoaded }: SampleLibraryModalProps) {
  const [samples, setSamples] = useState<SampleLibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [saveToLibrary, setSaveToLibrary] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/samples')
      .then((r) => r.json())
      .then((data: SampleLibraryItem[]) => {
        if (!cancelled) setSamples(data);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load sample library.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectSample = async (sampleId: string) => {
    setLoadingId(sampleId);
    setError(null);
    try {
      const res = await fetch('/api/samples/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleId, saveToLibrary }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to load sample file.');
        return;
      }
      onLoaded(data as ScenarioConfig, saveToLibrary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading sample.');
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-teal-50 text-teal-600">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Load Sample File</h2>
              <p className="text-xs text-slate-500">
                Built-in local benchmark templates grouped by profile. Loading creates an isolated copy that never conflicts with your uploads.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sample library"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-36 bg-slate-100 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {samples.map((item) => {
                const style = GROUP_STYLE[item.scenario.type];
                const Icon = style.icon;
                const isBusy = loadingId === item.sampleId;
                return (
                  <div
                    key={item.sampleId}
                    className={`border rounded-xl p-4 bg-white transition-colors flex flex-col justify-between gap-4 ${style.cardBorder}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className={`p-2 rounded-lg shrink-0 ${style.iconBox}`}>
                            <Icon className="w-4 h-4" />
                          </span>
                          <div>
                            <div className={`text-[11px] font-semibold uppercase tracking-wide ${style.accentText}`}>
                              {item.group}
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>

                      <div className="text-[11px] font-mono text-slate-500">
                        {item.endpointLabel} · {item.scenario.users} VUs · {item.scenario.durationSeconds}s
                      </div>
                    </div>

                    <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => handleSelectSample(item.sampleId)}
                        disabled={loadingId !== null}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {isBusy ? 'Loading...' : 'Load Sample File'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 rounded-b-xl">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={saveToLibrary}
              onChange={(e) => setSaveToLibrary(e.target.checked)}
              className="rounded border-slate-300"
            />
            Also add a copy to Saved Tests list
          </label>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
