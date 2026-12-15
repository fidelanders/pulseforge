// Reads CPU time and memory of the load-generator process (Phase 1, review section 4.1).
// In JMeter mode the generator is the Java child process, not this server, so
// these readings must come from that PID. Linux reads /proc; macOS uses ps.
// Windows is not supported yet and reports -1, meaning "not measured".

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLOCK_TICKS_PER_SECOND = 100; // Linux USER_HZ is 100 on all mainstream distributions.

export function parseProcStatCpuSeconds(statText: string, clockTicks = CLOCK_TICKS_PER_SECOND): number | null {
  const close = statText.lastIndexOf(')');
  if (close < 0) return null;
  // Fields after "pid (comm)" start at field 3 (state). utime is field 14 and stime is field 15.
  const fields = statText.slice(close + 2).trim().split(/\s+/);
  const utime = Number(fields[11]);
  const stime = Number(fields[12]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null;
  return (utime + stime) / clockTicks;
}

export function parseStatusRssMb(statusText: string): number | null {
  const match = /^VmRSS:\s+(\d+)\s+kB/m.exec(statusText);
  return match ? Number(match[1]) / 1024 : null;
}

// ps prints cumulative CPU time as [dd-][hh:]mm:ss(.ss).
export function parsePsCpuTime(text: string): number | null {
  const value = text.trim();
  if (!value) return null;
  let days = 0;
  let rest = value;
  const dash = value.indexOf('-');
  if (dash > 0) {
    days = Number(value.slice(0, dash));
    rest = value.slice(dash + 1);
  }
  const parts = rest.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  let seconds: number;
  if (parts.length === 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  } else {
    return null;
  }
  return days * 86400 + seconds;
}

export function cpuPercent(prevSeconds: number, nowSeconds: number, wallSeconds: number, cores: number): number {
  if (wallSeconds <= 0 || cores <= 0) return 0;
  const pct = ((nowSeconds - prevSeconds) / (wallSeconds * cores)) * 100;
  return Math.max(0, Math.min(100, Number(pct.toFixed(1))));
}

export interface ProcessReading {
  cpuSeconds: number;
  rssMb: number;
}

export async function readProcessReading(pid: number): Promise<ProcessReading | null> {
  if (!pid) return null;
  if (process.platform === 'linux') {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const cpuSeconds = parseProcStatCpuSeconds(stat);
      const rssMb = parseStatusRssMb(status);
      return cpuSeconds === null || rssMb === null ? null : { cpuSeconds, rssMb };
    } catch {
      return null;
    }
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('ps', ['-o', 'time=,rss=', '-p', String(pid)], { timeout: 3000 });
      const tokens = stdout.trim().split(/\s+/);
      if (tokens.length < 2) return null;
      const cpuSeconds = parsePsCpuTime(tokens[0]);
      const rssKb = Number(tokens[1]);
      if (cpuSeconds === null || !Number.isFinite(rssKb)) return null;
      return { cpuSeconds, rssMb: rssKb / 1024 };
    } catch {
      return null;
    }
  }
  return null;
}

// Keeps the previous reading so each call returns CPU percent over the interval.
// Returns cpuPct -1 when the platform cannot measure the process.
export class JvmCpuSampler {
  pid: number;
  cores: number;
  prevSeconds: number | null;
  prevAtMs: number;

  constructor(pid: number, cores: number) {
    this.pid = pid;
    this.cores = cores;
    this.prevSeconds = null;
    this.prevAtMs = Date.now();
  }

  async sample(): Promise<{ cpuPct: number; rssMb: number }> {
    const reading = await readProcessReading(this.pid);
    const nowMs = Date.now();
    if (!reading) {
      return { cpuPct: -1, rssMb: 0 };
    }
    const wallSeconds = (nowMs - this.prevAtMs) / 1000;
    const cpuPct =
      this.prevSeconds === null ? 0 : cpuPercent(this.prevSeconds, reading.cpuSeconds, wallSeconds, this.cores);
    this.prevSeconds = reading.cpuSeconds;
    this.prevAtMs = nowMs;
    return { cpuPct, rssMb: Number(reading.rssMb.toFixed(1)) };
  }
}
