# Phase 1 changes: make verdicts trustworthy

Implements Phase 1 of `pulseforge-architecture-review.md` (items 6 to 12).

| Item | Status | What changed | Where |
|---|---|---|---|
| 6. Measure the JVM, not the server | Done on Linux and macOS | In JMeter mode, CPU and memory come from the JMeter child process PID (`/proc` on Linux, `ps` on macOS). On Windows the value is `-1` ("not measured"); the analyzer ignores those samples and adds a warning, so the verdict cannot be Pass. | `src/server/processStats.ts`, `src/server/runner.ts`, `src/server/analyzer.ts` |
| 7. Low-fidelity Node engine | Partly done | Node-engine runs get a warning finding and can never Pass. In production the Node engine is refused unless `PULSEFORGE_ALLOW_NODE_ENGINE=1`. The engine still runs inside the API process in development; moving it to its own process is still open. | `src/server/runner.ts` |
| 8. Baseline comparisons | Done | A baseline is compared only when engine, target URL, profile, and virtual users match. Otherwise the report shows why the comparison is blocked and hides the deltas. | `src/shared/baseline.ts`, `src/server/db.ts`, `src/client/components/ReportView.tsx`, `src/shared/types.ts` |
| 9. CLI command matches the run | Done | The displayed command and the executed arguments come from one function, `buildEngineArgs`, with correct shell quoting. Spike duration now matches the run. | `src/shared/engineArgs.ts`, `src/server/generator.ts`, `src/server/runner.ts` |
| 10. Pin and verify downloads | Done for JMeter; open for the JRE | The JMeter archive is checked against Apache's SHA-512 file before it is extracted, and deleted on mismatch. The JRE comes from Adoptium's "latest" endpoint and is not yet pinned or checked. | `src/server/checksum.ts`, `src/server/jmeterManager.ts` |
| 11. AI model from Settings | Done | The primary model comes from `aiModel`. The fallback tier stays fixed. | `src/server/ai.ts`, `server.ts` |
| 12. Reconcile JMeter `statistics.json` | Prepared, not run | `scripts/spike-jmeter-statistics.sh` generates the dashboard from a real JTL and prints the field names. It could not be run here because JMeter is not installed and the sandbox has no network. | `scripts/spike-jmeter-statistics.sh` |

## Verification

- `node --test tests/security/security.test.ts tests/phase1/phase1.test.ts`: 47 tests pass. Phase 1 covers argument building and quoting, the spike-duration fix, baseline matching rules, `/proc` and `ps` parsing, CPU percent clamping, checksum parsing, and SHA-512 hashing.
- Type-check of `server.ts`, `src/server/**`, `src/shared/**`, and `tests/**`: no errors apart from missing third-party packages (`express`, `vite`, `@google/genai`) and Node type definitions, which are absent from this sandbox.

## Not verified

- The server, runner, and UI have not been started. The changes to the JMeter command, the JVM sampler, the report, and the download path have been read, not executed.
- The Apache `.sha512` files are assumed to exist next to the archives. Confirm this on the first install. If the files are missing, the install will fail safely rather than extract an unverified archive.
- The `/proc` reader assumes 100 clock ticks per second, which holds on mainstream Linux.

## Behaviour changes to know about

- Windows runs using JMeter always report generator CPU as not measured, so they cannot Pass until a Windows reader is added.
- `generatorHeapMb` in JMeter mode now holds the JMeter process's resident memory, not the server's heap. The name is misleading and should be renamed in Phase 2.
- Charts show `-1` for unmeasured CPU samples. The chart should hide these in a later pass.
- Baseline comparisons that used to work across engines or user counts are now blocked, so older reports may show a blocked-comparison note instead of deltas.

## Known gaps left open

- Item 7: move the Node engine into its own process.
- Item 10: pin and verify the Adoptium JRE.
- Item 12: run the spike on a real JMeter 5.6.3 install and record the percentile method. Until then, the analyzer's percentile method is not reconciled with JMeter's.
- The JMeter spawn-error path does not clear the tail timer. This is in Phase 2 with the other memory work.
