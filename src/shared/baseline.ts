// Decides whether two runs can be compared (Phase 1, review section 4.3).
// A comparison across engines, targets, profiles, or user counts measures the
// difference in setup, not a change in the system under test.

export interface RunIdentity {
  engineUsed: string | null | undefined;
  targetUrl: string;
  scenarioType: string;
  users: number;
}

export function baselineMismatchReason(current: RunIdentity, baseline: RunIdentity): string | null {
  const currentEngine = current.engineUsed ?? 'unknown';
  const baselineEngine = baseline.engineUsed ?? 'unknown';
  if (currentEngine !== baselineEngine) {
    return `the baseline used ${baselineEngine} and this run used ${currentEngine}`;
  }
  if (current.targetUrl !== baseline.targetUrl) {
    return 'the target URL differs from the baseline';
  }
  if (current.scenarioType !== baseline.scenarioType) {
    return `the baseline is a ${baseline.scenarioType} test and this run is a ${current.scenarioType} test`;
  }
  if (current.users !== baseline.users) {
    return `the baseline used ${baseline.users} virtual users and this run used ${current.users}`;
  }
  return null;
}
