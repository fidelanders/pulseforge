import type { ScenarioConfig } from '../shared/types.ts';

export type SampleGroupName =
  | 'Load Testing'
  | 'Stress Testing'
  | 'Spike Testing'
  | 'Endurance Soak';

export interface SampleScenarioDefinition {
  sampleId: string;
  group: SampleGroupName;
  title: string;
  description: string;
  endpointLabel: string;
  scenario: Omit<ScenarioConfig, 'id' | 'createdAt' | 'updatedAt'>;
}

const SAMPLE_DEFINITIONS: SampleScenarioDefinition[] = [
  {
    sampleId: 'sample-load-checkout',
    group: 'Load Testing',
    title: 'Checkout API Steady Load',
    description:
      'Steady 12 virtual users capped at 45 req/s posting JSON payloads against the local checkout benchmark endpoint.',
    endpointLabel: 'POST /api/bench/checkout',
    scenario: {
      name: 'Checkout API Steady Load',
      type: 'load',
      targetUrl: 'http://127.0.0.1:3000/api/bench/checkout',
      method: 'POST',
      headers: [
        { key: 'Content-Type', value: 'application/json' },
        { key: 'Accept', value: 'application/json' },
      ],
      bodyTemplate: '{"cartId":"cart-8492","currency":"USD","items":3}',
      users: 12,
      rampUpSeconds: 3,
      durationSeconds: 15,
      targetRps: 45,
      thinkTimeMs: 120,
      timeoutMs: 3000,
      allowInsecureSsl: false,
      stressConfig: {
        startUsers: 5,
        stepUsers: 5,
        stepDurationSeconds: 5,
        maxUsers: 40,
        stopOnErrorRatePct: 10,
      },
      spikeConfig: {
        baselineUsers: 4,
        spikeUsers: 28,
        spikeDelaySeconds: 5,
        spikeHoldSeconds: 6,
        recoverySeconds: 6,
      },
      slos: {
        p95MaxMs: 500,
        p99MaxMs: 900,
        errorRateMaxPct: 1,
        useDefaults: true,
      },
      assertions: [
        { id: 'assert-sample-1', field: 'status', expected: '200' },
        { id: 'assert-sample-2', field: 'body_contains', expected: 'authorized' },
      ],
    },
  },
  {
    sampleId: 'sample-stress-catalog',
    group: 'Stress Testing',
    title: 'Catalog Search Stress Step',
    description:
      'Stepped concurrency ramp starting at 5 users and adding +8 users every 4s to reveal queueing knees and pool exhaustion.',
    endpointLabel: 'GET /api/bench/catalog',
    scenario: {
      name: 'Catalog Search Stress Step',
      type: 'stress',
      targetUrl: 'http://127.0.0.1:3000/api/bench/catalog',
      method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }],
      bodyTemplate: '',
      users: 35,
      rampUpSeconds: 2,
      durationSeconds: 20,
      targetRps: null,
      thinkTimeMs: 40,
      timeoutMs: 2500,
      allowInsecureSsl: false,
      stressConfig: {
        startUsers: 5,
        stepUsers: 8,
        stepDurationSeconds: 4,
        maxUsers: 45,
        stopOnErrorRatePct: 15,
      },
      spikeConfig: {
        baselineUsers: 4,
        spikeUsers: 30,
        spikeDelaySeconds: 5,
        spikeHoldSeconds: 6,
        recoverySeconds: 6,
      },
      slos: {
        p95MaxMs: 500,
        p99MaxMs: 900,
        errorRateMaxPct: 1,
        useDefaults: true,
      },
      assertions: [{ id: 'assert-cat-1', field: 'status', expected: '200' }],
    },
  },
  {
    sampleId: 'sample-spike-flash',
    group: 'Spike Testing',
    title: 'Flash Drop Spike & Recovery',
    description:
      'Holds 4 baseline users, bursts instantly to 32 users for 6s, then watches latency recovery back to baseline.',
    endpointLabel: 'GET /api/bench/flash',
    scenario: {
      name: 'Flash Drop Spike & Recovery',
      type: 'spike',
      targetUrl: 'http://127.0.0.1:3000/api/bench/flash',
      method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }],
      bodyTemplate: '',
      users: 30,
      rampUpSeconds: 1,
      durationSeconds: 18,
      targetRps: null,
      thinkTimeMs: 50,
      timeoutMs: 3000,
      allowInsecureSsl: false,
      stressConfig: {
        startUsers: 5,
        stepUsers: 5,
        stepDurationSeconds: 5,
        maxUsers: 30,
        stopOnErrorRatePct: 10,
      },
      spikeConfig: {
        baselineUsers: 4,
        spikeUsers: 32,
        spikeDelaySeconds: 4,
        spikeHoldSeconds: 6,
        recoverySeconds: 8,
      },
      slos: {
        p95MaxMs: 500,
        p99MaxMs: 950,
        errorRateMaxPct: 2,
        useDefaults: false,
      },
      assertions: [{ id: 'assert-flash-1', field: 'status', expected: '200' }],
    },
  },
  {
    sampleId: 'sample-soak-session',
    group: 'Endurance Soak',
    title: 'Session Token Endurance Soak',
    description:
      'Sustained 10 virtual users over 20s at 30 req/s to evaluate latency drift and long-running connection stability.',
    endpointLabel: 'GET /api/bench/session',
    scenario: {
      name: 'Session Token Endurance Soak',
      type: 'soak',
      targetUrl: 'http://127.0.0.1:3000/api/bench/session',
      method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }],
      bodyTemplate: '',
      users: 10,
      rampUpSeconds: 2,
      durationSeconds: 20,
      targetRps: 30,
      thinkTimeMs: 100,
      timeoutMs: 3000,
      allowInsecureSsl: false,
      stressConfig: {
        startUsers: 5,
        stepUsers: 5,
        stepDurationSeconds: 5,
        maxUsers: 30,
        stopOnErrorRatePct: 10,
      },
      spikeConfig: {
        baselineUsers: 4,
        spikeUsers: 24,
        spikeDelaySeconds: 5,
        spikeHoldSeconds: 5,
        recoverySeconds: 5,
      },
      slos: {
        p95MaxMs: 500,
        p99MaxMs: 900,
        errorRateMaxPct: 1,
        useDefaults: true,
      },
      assertions: [{ id: 'assert-soak-1', field: 'status', expected: '200' }],
    },
  },
];

export function listSampleDefinitions(): SampleScenarioDefinition[] {
  return SAMPLE_DEFINITIONS;
}

export function instantiateSampleScenario(
  sampleId: string,
  existingNames: string[] = [],
): ScenarioConfig | null {
  const found = SAMPLE_DEFINITIONS.find((item) => item.sampleId === sampleId);
  if (!found) return null;

  const now = new Date().toISOString();
  const baseName = found.scenario.name;
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  let resolvedName = baseName;
  if (taken.has(resolvedName.toLowerCase())) {
    let idx = 2;
    while (taken.has(`${baseName} (Sample ${idx})`.toLowerCase())) {
      idx += 1;
    }
    resolvedName = `${baseName} (Sample ${idx})`;
  }

  return {
    ...structuredClone(found.scenario),
    id: `scen-${sampleId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: resolvedName,
    createdAt: now,
    updatedAt: now,
  };
}
