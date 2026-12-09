# PulseForge — Step-by-Step Setup & Run Guide

A local performance-testing studio powered by **Apache JMeter 5.6.3**, **Java 17**, **Express**, **SQLite**, **React**, and **ECharts**.

---

## 1. Prerequisites

Before running locally on your machine (Windows, macOS, or Linux), make sure you have:

1. **Node.js v22.13+** (uses Node's built-in `node:sqlite` module—no C++ build tools required).
   - Check your version:
     ```bash
     node -v
     ```
2. **npm** (included with Node.js).
3. **Optional — Gemini API Key** (only needed if you want to generate AI Engineering Briefs inside reports; all load testing, JMeter execution, charts, and deterministic SLO reports work without it).
4. **Java 17 & Apache JMeter 5.6.3** — You do **not** need to install these manually beforehand. The app includes a one-click installer in the UI that downloads both into `./tools/` automatically for Windows, macOS, or Linux.

---

## 2. Step-by-Step Installation

### Step 1: Open the project folder
Navigate into the project directory in your terminal (Command Prompt / PowerShell on Windows, or Terminal on macOS/Linux):

```bash
cd pulseforge
```

### Step 2: Install Node dependencies
```bash
npm install
```

### Step 3: Configure environment variables (optional)
Copy `.env.example` to `.env`:

**macOS / Linux:**
```bash
cp .env.example .env
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

Open `.env` if you want to add your optional Gemini API key for AI report summaries:
```env
GEMINI_API_KEY="your_gemini_api_key_here"
APP_URL="http://localhost:3000"
```

---

## 3. Running the Application

### Option A: Development Mode (Recommended for local use)
Starts the Express API server, SQLite database, JMeter runner, and Vite frontend together on port `3000`:

```bash
npm run dev
```

### Option B: Production Build Mode
Builds the frontend bundle into `dist/` and runs the server directly with Node.js:

```bash
npm run build
NODE_ENV=production npm start
```

*(On Windows PowerShell:)*
```powershell
npm run build
$env:NODE_ENV="production"; npm start
```

### Open PulseForge
Once started, open your browser and go to:

```
http://localhost:3000
```

---

## 4. Setting Up Apache JMeter 5.6.3 & Java 17

On first launch, check the bottom-left corner of the sidebar:

- If it says **`Apache JMeter 5.6.3 Ready`**, both Java 17 and Apache JMeter 5.6.3 are already detected and ready.
- If it says **`JMeter Setup Available`**:
  1. Click **Engine & Settings** in the left sidebar.
  2. Click **Download JMeter 5.6.3 + Java 17**.
  3. Wait for the download and extraction into `./tools/` to complete (this fetches official Apache JMeter 5.6.3 binaries and Eclipse Temurin JRE 17 for your OS).
  4. The status card will turn green and show your active Java 17 and `ApacheJMeter.jar` paths.

> **Using an existing local JMeter installation:**  
> If you already have Apache JMeter 5.6.3 installed elsewhere on your machine, enter its folder path in **Engine & Settings → Apache JMeter 5.6.3 Home Directory** (for example `C:\apache-jmeter-5.6.3` on Windows or `/opt/apache-jmeter-5.6.3` on Linux/macOS), click **Save Settings**, and click **Re-check**.

---

## 5. How to Use PulseForge

### A. Run a New or Sample Performance Test
1. Go to **Test Builder** in the sidebar (you can customize or hide unused sidebar items anytime via **Menu Options**).
2. Pick one of the four test styles:
   - **Load Test:** Steady traffic to verify normal expected load.
   - **Stress Test:** Ramps virtual users in steps to uncover latency knees and breaking points.
   - **Soak Test:** Sustained moderate traffic to detect latency drift or resource leaks.
   - **Spike Test:** Sudden jump from baseline to burst concurrency and recovery measurement.
3. Enter your **Target URL** and **HTTP Method**, or click **Load Sample File** to pick from the grouped built-in `/api/bench/*` templates (isolated from your uploaded files).
4. Set **Virtual Users**, **Duration**, and optional **Max Requests / sec** (`-Jtarget_rps`).
5. Expand **Advanced Options** if you need custom **Headers**, **Request Body**, **Response Assertions**, **SLO thresholds**, or want to copy the equivalent `jmeter -n -t plan.jmx -l results.jtl` CLI command.
6. Click **Run Test** inside the Test Builder (external non-localhost URLs prompt a quick safety confirmation). Live throughput, latency percentiles, and error metrics stream in real time.

### B. Import from Postman or an Existing `.jmx` File
1. Click **Import** in the sidebar (or **Import Postman / JMX** on the test builder).
2. Drag and drop, browse for, or paste:
   - **Postman Collection JSON (`v2.0` / `v2.1`)**: Extracts nested folders, requests, methods, URLs, `{{collection}}` variables, headers, auth (`Bearer`, `Basic`, `API Key`), and bodies.
   - **Apache JMeter Plan (`.jmx`)**: Extracts thread groups, user counts, durations, `-Jtarget_rps` timers, headers, bodies, and assertions, and preserves your uploaded `.jmx` XML for direct execution.
3. Review or edit extracted URLs, check the scenarios you want, and click **Import Scenarios**.

### C. Inspect Reports, History & Exports
1. When a run finishes, click **Open Performance Report** (or open any past run from **Run History**).
2. Read the four report layers:
   - **Verdict** (`Pass`, `Warn`, `Fail`, or `Inconclusive` if the load generator CPU saturated)
   - **Headline Numbers** (`p95`, `Error Rate`, `Peak/Avg RPS`, `p99`, `Total Requests`, `Degradation/Recovery`)
   - **Deterministic Findings** (expand **Evidence** on any check to inspect exact metrics)
   - **Engineering Drill-Down** (ECharts time-series charts, per-endpoint table, error breakdown, raw `.jtl` CSV, `.jmx` plan, JUnit XML for CI, JSON, static HTML share export, and Print-to-PDF)
3. **Compare Runs:** In **Run History**, pin any run with **Set as Baseline** to see automatic regression deltas on future runs, or check two runs to view a side-by-side comparison table.
4. **AI Insights (Optional):** In a report, click **Preview Sent Data** to verify that only redacted summary metrics and findings are included (never request/response bodies), then click **Generate AI Brief**.

---

## 6. Local Data & File Locations

All generated files stay locally on your device:

- `./data/workbench.db` — SQLite database storing scenarios, run history, 1-second telemetry samples, findings, reports, and settings.
- `./data/runs/<run-id>/` — Generated `plan.jmx`, raw JMeter `results.jtl` CSV, and `jmeter.log` for every run.
- `./tools/` — Downloaded Java 17 JRE and Apache JMeter 5.6.3 binaries (ignored by git).

---

## 7. Useful Scripts & Troubleshooting

- **Type-check the codebase:** `npm run lint`
- **Port 3000 already in use:** Stop any other process listening on port `3000` before starting `npm run dev`.
- **SQLite error on startup:** Verify `node -v` is **v22.13.0 or higher** (`node:sqlite` requires Node 22).
- **Windows JMeter installation:** Ensure PowerShell is available (`Expand-Archive` is used to extract `.zip` archives on Windows).
