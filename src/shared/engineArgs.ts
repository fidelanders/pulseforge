// Single source for the JMeter command line (Phase 1, review section 4.4).
// The runner executes these arguments and the UI shows the same string, so the
// displayed command cannot drift from what actually runs.

import type { ScenarioConfig } from './types.ts';

export function getTotalDurationSeconds(scenario: ScenarioConfig): number {
  if (scenario.type === 'spike') {
    const sp = scenario.spikeConfig;
    return Math.max(3, sp.spikeDelaySeconds + sp.spikeHoldSeconds + sp.recoverySeconds);
  }
  return Math.max(2, scenario.durationSeconds);
}

export interface EnginePaths {
  jmxPath: string;
  jtlPath: string;
  logPath?: string;
}

export function buildEngineArgs(scenario: ScenarioConfig, paths: EnginePaths): string[] {
  const args = ['-n', '-t', paths.jmxPath, '-l', paths.jtlPath];
  if (paths.logPath) {
    args.push('-j', paths.logPath);
  }
  args.push(
    '-Jjmeter.save.saveservice.output_format=csv',
    '-Jjmeter.save.saveservice.print_field_names=true',
    '-Jjmeter.save.saveservice.autoflush=true',
    '-Jjmeter.save.saveservice.assertion_results_failure_message=true',
    '-Jjmeter.save.saveservice.url=true',
    '-Jjmeter.save.saveservice.latency=true',
    '-Jjmeter.save.saveservice.connect_time=true',
    `-Jusers=${scenario.users}`,
    `-Jduration=${getTotalDurationSeconds(scenario)}`,
  );
  if (scenario.targetRps && scenario.targetRps > 0) {
    args.push(`-Jtarget_rps=${scenario.targetRps}`);
  }
  return args;
}

const SHELL_SAFE = /^[A-Za-z0-9_/.,:=@%+-]+$/;

export function shellQuote(arg: string): string {
  if (arg.length > 0 && SHELL_SAFE.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(program: string, args: string[]): string {
  return [program, ...args.map(shellQuote)].join(' ');
}
