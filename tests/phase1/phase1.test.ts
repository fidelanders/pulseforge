import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildEngineArgs, formatCommand, getTotalDurationSeconds, shellQuote } from '../../src/shared/engineArgs.ts';
import { baselineMismatchReason } from '../../src/shared/baseline.ts';
import {
  cpuPercent,
  parsePsCpuTime,
  parseProcStatCpuSeconds,
  parseStatusRssMb,
} from '../../src/server/processStats.ts';
import { parseChecksumText, sha512File } from '../../src/server/checksum.ts';
import type { ScenarioConfig } from '../../src/shared/types.ts';

function scenario(overrides: Partial<ScenarioConfig> = {}): ScenarioConfig {
  return {
    id: 's1',
    name: 'Load',
    type: 'load',
    targetUrl: 'https://api.example.com/checkout',
    method: 'GET',
    headers: [],
    bodyTemplate: '',
    users: 10,
    rampUpSeconds: 0,
    durationSeconds: 60,
    loopCount: null,
    targetRps: null,
    thinkTimeMs: 0,
    timeoutMs: 5000,
    allowInsecureSsl: false,
    stressConfig: { startUsers: 1, stepUsers: 1, stepDurationSeconds: 10, maxUsers: 10, stopOnErrorRatePct: 5 },
    spikeConfig: { baselineUsers: 1, spikeUsers: 50, spikeDelaySeconds: 10, spikeHoldSeconds: 20, recoverySeconds: 30 },
    slos: { p95MaxMs: 500, p99MaxMs: 900, errorRateMaxPct: 1, useDefaults: true },
    assertions: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('engine arguments (single source of truth)', () => {
  it('uses the same duration the run uses for spike tests', () => {
    const spike = scenario({ type: 'spike', durationSeconds: 5 });
    assert.equal(getTotalDurationSeconds(spike), 60);
    const args = buildEngineArgs(spike, { jmxPath: 'plan.jmx', jtlPath: 'r.jtl' });
    assert.ok(args.includes('-Jduration=60'));
  });

  it('includes the logging properties and optional RPS cap', () => {
    const args = buildEngineArgs(scenario({ targetRps: 25 }), { jmxPath: 'a.jmx', jtlPath: 'a.jtl', logPath: 'j.log' });
    assert.deepEqual(args.slice(0, 8), ['-n', '-t', 'a.jmx', '-l', 'a.jtl', '-j', 'j.log', '-Jjmeter.save.saveservice.output_format=csv']);
    assert.ok(args.includes('-Jtarget_rps=25'));
    assert.ok(args.includes('-Jusers=10'));
  });

  it('quotes arguments that contain spaces or shell metacharacters', () => {
    assert.equal(shellQuote('plan.jmx'), 'plan.jmx');
    assert.equal(shellQuote('my plan.jmx'), "'my plan.jmx'");
    assert.equal(shellQuote("it's"), `'it'\\''s'`);
    assert.equal(shellQuote('a;rm -rf /'), "'a;rm -rf /'");
    assert.equal(shellQuote(''), "''");
  });

  it('formats a full command line', () => {
    const cmd = formatCommand('jmeter', buildEngineArgs(scenario(), { jmxPath: './data/runs/r1/plan.jmx', jtlPath: './data/runs/r1/results.jtl' }));
    assert.ok(cmd.startsWith('jmeter -n -t ./data/runs/r1/plan.jmx -l ./data/runs/r1/results.jtl'));
  });
});

describe('baseline comparability', () => {
  const base = { engineUsed: 'jmeter-5.6.3', targetUrl: 'https://api.example.com/checkout', scenarioType: 'load', users: 10 };

  it('allows comparison when engine, target, profile and users match', () => {
    assert.equal(baselineMismatchReason(base, { ...base }), null);
  });

  it('blocks comparison across engines', () => {
    const reason = baselineMismatchReason({ ...base, engineUsed: 'node-http' }, base);
    assert.match(reason ?? '', /node-http/);
  });

  it('treats a missing engine as unknown and blocks it against a known engine', () => {
    assert.notEqual(baselineMismatchReason({ ...base, engineUsed: undefined }, base), null);
  });

  it('blocks comparison across targets, profiles and user counts', () => {
    assert.notEqual(baselineMismatchReason({ ...base, targetUrl: 'https://other.example.com' }, base), null);
    assert.notEqual(baselineMismatchReason({ ...base, scenarioType: 'stress' }, base), null);
    assert.notEqual(baselineMismatchReason({ ...base, users: 50 }, base), null);
  });
});

describe('generator process metrics', () => {
  it('reads utime and stime from /proc/<pid>/stat, even when the command name contains spaces and parentheses', () => {
    // Fields 14 and 15 (utime, stime) are 1000 and 250 clock ticks.
    const stat = '4242 (java (jmeter) run) S 1 4242 4242 0 -1 4194560 100 0 0 0 1000 250 0 0 20 0 30 0 1 0 0';
    assert.equal(parseProcStatCpuSeconds(stat), 12.5);
  });

  it('returns null for a malformed stat line', () => {
    assert.equal(parseProcStatCpuSeconds('garbage'), null);
  });

  it('reads VmRSS in MB from /proc/<pid>/status', () => {
    assert.equal(parseStatusRssMb('Name:\tjava\nVmRSS:\t  204800 kB\n'), 200);
    assert.equal(parseStatusRssMb('Name:\tjava\n'), null);
  });

  it('parses ps cumulative CPU time in its common formats', () => {
    assert.equal(parsePsCpuTime('0:12.50'), 12.5);
    assert.equal(parsePsCpuTime('1:02:03'), 3723);
    assert.equal(parsePsCpuTime('2-01:00:00'), 2 * 86400 + 3600);
    assert.equal(parsePsCpuTime('abc'), null);
  });

  it('computes CPU percent of all cores and clamps to 0..100', () => {
    assert.equal(cpuPercent(10, 12, 1, 4), 50);
    assert.equal(cpuPercent(10, 100, 1, 4), 100);
    assert.equal(cpuPercent(10, 5, 1, 4), 0);
    assert.equal(cpuPercent(10, 12, 0, 4), 0);
  });
});

describe('engine archive checksums', () => {
  it('finds the checksum for the named archive in an Apache-style file', () => {
    const hashA = 'a'.repeat(128);
    const hashB = 'b'.repeat(128);
    const text = `${hashA}  apache-jmeter-5.6.3.zip\n${hashB}  apache-jmeter-5.6.3.tgz\n`;
    assert.equal(parseChecksumText(text, 'apache-jmeter-5.6.3.tgz'), hashB);
  });

  it('accepts a binary-mode marker and a path before the file name', () => {
    const hash = 'c'.repeat(128);
    assert.equal(parseChecksumText(`${hash} *dist/apache-jmeter-5.6.3.tgz`, 'apache-jmeter-5.6.3.tgz'), hash);
  });

  it('returns null when no SHA-512 value is present', () => {
    assert.equal(parseChecksumText('<html>not found</html>', 'x.tgz'), null);
    assert.equal(parseChecksumText('abc123  x.tgz', 'x.tgz'), null);
  });

  it('hashes a file with SHA-512', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sha-'));
    const file = path.join(dir, 'payload.bin');
    fs.writeFileSync(file, 'pulseforge');
    const expected = crypto.createHash('sha512').update('pulseforge').digest('hex');
    assert.equal(await sha512File(file), expected);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
