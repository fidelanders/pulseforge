import { useRef, useState } from 'react';
import { AlertTriangle, FileCode2, FileJson, Upload, X } from 'lucide-react';
import type { ScenarioConfig } from '../../shared/types.ts';
import { mergeScenariosIntoThreadGroup } from '../../shared/scenarioHelpers.ts';

interface ImportModalProps {
  onClose: () => void;
  onImported: (scenarios: ScenarioConfig[], sourceFilename?: string) => void;
}

export function ImportModal({ onClose, onImported }: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [formatHint, setFormatHint] = useState<'auto' | 'postman' | 'jmx'>('auto');
  const [filename, setFilename] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detectedFormat, setDetectedFormat] = useState<'postman' | 'jmx' | null>(null);
  const [parsedScenarios, setParsedScenarios] = useState<ScenarioConfig[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const runParse = async (content: string, name: string, format: 'auto' | 'postman' | 'jmx') => {
    setParsing(true);
    setError(null);
    try {
      const res = await fetch('/api/scenarios/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, filename: name, format }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not parse uploaded file.');
        setParsedScenarios([]);
        setDetectedFormat(null);
        return;
      }
      const list = data.scenarios as ScenarioConfig[];
      setDetectedFormat(data.detectedFormat);
      setParsedScenarios(list);
      setWarnings(data.warnings || []);
      const initialSel: Record<string, boolean> = {};
      for (const s of list) initialSel[s.id] = true;
      setSelectedIds(initialSel);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setParsing(false);
    }
  };

  const handleFile = async (file: File) => {
    const text = await file.text();
    setFilename(file.name);
    setRawContent(text);
    await runParse(text, file.name, formatHint);
  };

  const handleConfirmImport = async () => {
    const chosen = parsedScenarios.filter((s) => selectedIds[s.id]);
    if (chosen.length === 0) return;

    setSaving(true);
    setError(null);
    try {
      const merged = mergeScenariosIntoThreadGroup(chosen, filename || undefined);
      const res = await fetch('/api/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merged),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to save imported endpoints.');
        return;
      }
      onImported([data as ScenarioConfig], filename || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import scenarios.');
    } finally {
      setSaving(false);
    }
  };

  const selectedCount = parsedScenarios.filter((s) => selectedIds[s.id]).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col shadow-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Import Postman Collection or JMeter Plan
            </h2>
            <p className="text-xs text-slate-500">
              Upload a Postman Collection v2.0/v2.1 (.json) or Apache JMeter test plan (.jmx) to create runnable scenarios.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Format Selector + File Dropzone */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {[
                { id: 'auto', label: 'Auto-Detect' },
                { id: 'postman', label: 'Postman JSON' },
                { id: 'jmx', label: 'JMeter .jmx' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const nextFmt = opt.id as 'auto' | 'postman' | 'jmx';
                    setFormatHint(nextFmt);
                    if (rawContent) void runParse(rawContent, filename, nextFmt);
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    formatHint === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {filename && (
              <span className="text-xs font-mono text-slate-600 truncate max-w-xs">
                {filename}
              </span>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFile(file);
            }}
            className={`border-2 border-dashed rounded-lg p-6 text-center space-y-3 transition-colors ${
              isDragging ? 'border-blue-500 bg-blue-50/50' : 'border-slate-300 bg-slate-50/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.jmx,.xml,application/json,text/xml,application/xml"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            <div className="flex justify-center gap-3 text-slate-400">
              <FileJson className="w-6 h-6" />
              <FileCode2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-800">
                Drop a `.json` Postman collection or `.jmx` JMeter plan here
              </p>
              <p className="text-xs text-slate-500">
                Extracts HTTP requests, headers, auth tokens, bodies, assertions, timers, and thread schedules.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              {parsing ? 'Parsing...' : 'Choose File'}
            </button>
          </div>

          {/* Optional Paste Area */}
          {parsedScenarios.length === 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">
                  Or paste Postman JSON / JMX XML directly
                </label>
                {rawContent.trim() && (
                  <button
                    type="button"
                    onClick={() => runParse(rawContent, filename || 'pasted', formatHint)}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    Parse Content
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={rawContent}
                onChange={(e) => setRawContent(e.target.value)}
                placeholder='Paste Postman collection JSON or <jmeterTestPlan> XML here...'
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          {warnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <AlertTriangle className="w-3.5 h-3.5" />
                Import Notes
              </div>
              <ul className="text-xs text-amber-800 list-disc pl-4 space-y-0.5">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Parsed Scenarios Preview */}
          {parsedScenarios.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Detected {detectedFormat === 'jmx' ? 'Apache JMeter (.jmx)' : 'Postman Collection (.json)'} ·{' '}
                  {parsedScenarios.length} {parsedScenarios.length === 1 ? 'request' : 'requests'} found
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      for (const s of parsedScenarios) next[s.id] = true;
                      setSelectedIds(next);
                    }}
                    className="text-blue-600 hover:underline"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds({})}
                    className="text-slate-500 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {parsedScenarios.map((scen, idx) => (
                  <div key={scen.id} className="p-3 space-y-2 hover:bg-slate-50">
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={!!selectedIds[scen.id]}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [scen.id]: e.target.checked }))
                        }
                        className="mt-1 rounded border-slate-300"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {scen.name}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 shrink-0">
                            {scen.type} · {scen.method} · {scen.users} VUs · {scen.durationSeconds}s
                          </span>
                        </div>
                        <input
                          type="url"
                          value={scen.targetUrl}
                          onChange={(e) => {
                            const next = [...parsedScenarios];
                            next[idx] = { ...scen, targetUrl: e.target.value };
                            setParsedScenarios(next);
                          }}
                          className="w-full px-2.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmImport}
            disabled={saving || selectedCount === 0}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {saving
              ? 'Applying...'
              : `Apply ${selectedCount} ${selectedCount === 1 ? 'Endpoint' : 'Endpoints'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
