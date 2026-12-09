# JMeter Workbench: Full Project Breakdown

## 1. Vision

A Java-based performance-testing workbench that wraps Apache JMeter. Users describe a test in a simple form, run it from the browser, and get a report that a non-engineer can read. Engineers keep full access to the underlying test plans and raw data. AI assists the analysis, but deterministic checks produce the findings.

## 2. Goals

1. **Simple interface.** Users never edit JMX. They fill in a form, see the equivalent command, and run the test.
2. **Simpler reports.** A verdict, a handful of headline numbers, and drill-down detail on demand.
3. **Stakeholder comprehension.** Load, stress, soak, and spike results explained in plain language.
4. **Run from the UI.** The tool generates the test, runs JMeter as a subprocess, streams progress, and shows results when the run finishes.
5. **AI insights.** Optional, configured with the user's own API key, and grounded in computed findings.
6. **Modern Java architecture.** Clean layers, up-to-date frameworks, and a testable core.

## 3. Scope

**In scope (initial release):**

- HTTP and HTTPS load testing through JMeter
- Four scenario types: load, stress, soak, spike
- Web UI for configuration, execution, and reporting
- Run history stored locally
- Deterministic analysis with SLO evaluation
- Optional AI explanation layer
- Windows support (Linux deferred to a later phase)

**Out of scope (for now):**

- Distributed load generation across multiple machines
- Protocols beyond HTTP (WebSocket, gRPC, JDBC)
- Multi-user accounts and permissions
- Hosted SaaS deployment

These are listed as later phases below, not dropped.

## 4. Architecture

The app is a single Spring Boot application with clear module boundaries:

- **Scenario module:** the domain model. Describes a test: target, scenario type, user count, ramp, duration, SLOs. This is the only thing the UI and API speak.
- **Generator module:** converts a scenario into a JMX file using templates per scenario type. Produces the equivalent CLI command.
- **Runner module:** launches `jmeter -n -t plan.jmx -l results.jtl` as a subprocess, captures stdout, tracks process state, and handles cancellation and timeouts.
- **Parser module:** reads the JTL file incrementally, both during and after the run. Produces time-series samples and aggregate statistics.
- **Analysis module:** runs deterministic rules over the parsed data and produces findings with evidence.
- **AI module:** takes the findings and summary metrics, sends them to a configured provider, and returns a narrative. Optional and isolated behind an interface.
- **Report module:** assembles the verdict, summary, charts, and findings into a view model.
- **Storage module:** persists runs, settings, and reports in SQLite.
- **Web layer:** REST endpoints for the API, WebSocket or SSE for live progress, and static serving of the frontend.

**Frontend:** React with TypeScript, built with Vite, charts with ECharts. Kept as a separate build that the Spring Boot app serves.

**Key technical choices:**

| Concern | Choice | Reason |
| --- | --- | --- |
| Engine integration | Subprocess, not embedded API | Stable across JMeter versions |
| Results format | JTL (CSV) parsed incrementally | Works with JMeter's native output |
| Storage | SQLite | Zero setup, enough for personal use |
| Live updates | Server-Sent Events | Simpler than WebSockets for one-way streams |
| Secrets | Environment variable or OS keystore | Keeps API keys out of files |

## 5. Test scenarios

Each scenario is a template plus a set of form fields.

**Load:** holds a target user count or request rate for a fixed duration. Answers "does it handle expected traffic?"

**Stress:** ramps users in steps until the system degrades or errors exceed a threshold. Answers "where does it break?" Uses JMeter's Concurrency Thread Group.

**Soak:** holds moderate load for an extended period, typically hours. Answers "does it stay healthy over time?" Analysis focuses on drift.

**Spike:** jumps from baseline to a high load abruptly, holds briefly, then drops back. Answers "how does it react to sudden bursts, and how long does recovery take?" Uses the Throughput Shaping Timer.

**Rate limiting** is a first-class field, not an afterthought. The rate cap is enforced by a timer inside the generated plan, so it applies regardless of how the test is launched.

## 6. Analysis rules

The analyzer is deterministic and testable. Each rule has a name, input metrics, threshold, and output finding.

**Universal checks:**

- Error rate above the configured threshold
- p95 and p99 response time against SLOs
- Error breakdown by HTTP code and assertion failure
- Client health: whether the load generator itself was saturated, using Little's law as a consistency check

**Scenario-specific checks:**

- **Load:** SLO pass or fail, throughput stability over the run
- **Stress:** the latency knee, the point where response time grows faster than load, and the breaking point
- **Soak:** latency and error drift over time, using a linear regression slope, plus memory-related signals where available
- **Spike:** peak response time during the burst, recovery time to baseline, and error spikes around the transition

**Verdict logic:** Pass, Warn, or Fail, derived from the findings. A test where the generator was saturated can never produce a Pass; it reports as "inconclusive."

**Defaults when no SLOs are given:** the tool uses p95 response time under 500 ms and error rate under 1% as starting thresholds, labeled as defaults and not standards.

## 7. Reports

Every report has four layers, and each one answers a deeper question than the last:

1. **Verdict:** one word, a color, and a one-sentence summary.
2. **Headline numbers:** five to six figures, such as p95 response time, error rate, peak throughput, and the user count at degradation.
3. **Findings:** a short list of issues, each with severity, evidence, and a plain-language explanation.
4. **Detail:** charts over time, per-endpoint breakdown, error samples, raw JTL download.

Stakeholders read layers one and two. Engineers go deeper. Reports are local-only by default. An optional network share link and PDF export are available.

## 8. AI layer

**Provider support:** Anthropic, OpenAI, and local models via Ollama. Configured in settings with a provider, model, and key.

**What gets sent:** computed metrics, findings, and scenario configuration. Raw request and response bodies are never sent. The user sees exactly what will be sent before the first request.

**What AI produces:** a plain-language explanation of the verdict, a prioritized list of next steps, and suggested follow-up tests. It doesn't override findings.

**Behavior without AI:** the app is fully functional. The AI panel shows a setup prompt instead.

**Quality control:** prompts are versioned, and a small set of seeded test runs with known bottlenecks checks whether the AI's explanations still match the findings.

## 9. Data model (core entities)

| Entity | Key fields |
| --- | --- |
| Scenario | id, name, type, target URL, method, headers, body template, user count, ramp settings, duration, SLOs, created date |
| Run | id, scenario reference, status (queued, running, completed, failed, cancelled), start and end times, JMX path, JTL path, CLI command |
| Sample | aggregated per-second metrics for charting: throughput, latency percentiles, error count, active users |
| Finding | run reference, rule name, severity, evidence JSON, explanation |
| Report | run reference, verdict, headline metrics, generated timestamp, AI narrative (optional) |
| Settings | AI provider configuration, default SLO thresholds, JMeter executable path |

## 10. Phases and deliverables

1. **Foundation.** Scenario model, JMX generation for load tests, subprocess runner with live progress, JTL parser, and a basic load report with verdict and headline numbers. Ends with a working load test from the browser.
2. **Scenarios.** Stress, soak, and spike templates, form variations per scenario, CLI command preview, and rate limiting enforced in the plan. Ends with all four scenario types working end to end.
3. **Analysis.** Full rule set, findings with evidence, and the stakeholder report layout with drill-down. Ends with reports that explain what happened, not just the numbers.
4. **AI.** Provider settings, data-redaction preview, prompt-based explanation, and the AI panel in the report. Ends with optional, grounded AI insights.
5. **History and comparison.** Run history, side-by-side comparison, baseline setting, regression flags, and PDF export.
6. **Integration.** CI exit codes, JUnit and JSON output, OpenTelemetry or Prometheus export, and notifications.

Later: distributed agents, additional engines (k6 or Gatling backends), and additional protocols.

Each phase should be usable on its own. You can stop after any phase and still have a useful tool.

## 11. Fixes to carry into the rewrite

From the existing repository:

- Replace the hardcoded `C:\Users\fidel` paths in the `.bat` runners with relative paths or a configurable home directory.
- Wire the `-Jtarget_rps` throttle into the generated plan with a timer. Today the value is passed in but never read, so the cap isn't enforced.

## 12. Risks and how to handle them

| Risk | Mitigation |
| --- | --- |
| Scope creep | Phase boundaries above; later ideas stay in the backlog until their phase begins |
| JMeter internals change | Subprocess integration and JTL parsing, not the embedded API |
| Misleading results from a saturated load generator | Client-health check, which can block a Pass verdict |
| AI overstating conclusions | Deterministic findings first, evidence links on every claim, seeded quality checks |
| Accidental load on systems you don't control | Confirmation of target and scale before each run, and a maximum rate setting |
| Sensitive data sent to AI providers | Only computed metrics are sent, and the user previews them first |

## 13. Decisions

All five decisions are resolved.

1. **Target environment:** Windows only for now. Resolved.
2. **JMeter version:** pin to 5.6.3, the newest release confirmed in the Apache changelog. It requires Java 17 to build. Resolved.
3. **Frontend preference:** React with TypeScript, built with Vite, as described in the architecture. Resolved.
4. **Default SLO thresholds:** p95 response time under 500 ms and error rate under 1%, labeled as defaults and overridable per scenario. Resolved.
5. **Local-only or shareable:** both. Reports are local-only by default, with an optional network share link and PDF export. Resolved.

The first concrete step, once these are settled, is defining the Scenario model and the load-test JMX template, since everything else depends on them.
