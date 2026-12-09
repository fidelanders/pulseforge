import type { EndpointStep, ScenarioConfig } from '../shared/types.ts';
import { getEnabledEndpoints } from '../shared/scenarioHelpers.ts';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseUrlParts(rawUrl: string): {
  protocol: string;
  host: string;
  port: string;
  path: string;
} {
  try {
    const parsed = new URL(rawUrl);
    return {
      protocol: parsed.protocol.replace(':', ''),
      host: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80'),
      path: `${parsed.pathname}${parsed.search}` || '/',
    };
  } catch {
    return {
      protocol: 'http',
      host: 'localhost',
      port: '80',
      path: '/',
    };
  }
}

export function buildCliCommand(
  scenario: ScenarioConfig,
  jmxRelativePath = 'plan.jmx',
  jtlRelativePath = 'results.jtl',
): string {
  const parts = ['jmeter', '-n', `-t "${jmxRelativePath}"`, `-l "${jtlRelativePath}"`];
  if (scenario.targetRps && scenario.targetRps > 0) {
    parts.push(`-Jtarget_rps=${scenario.targetRps}`);
  }
  parts.push(`-Jusers=${scenario.users}`);
  parts.push(`-Jduration=${scenario.durationSeconds}`);
  return parts.join(' ');
}

function buildSamplerBlockForEndpoint(
  scenario: ScenarioConfig,
  endpoint: EndpointStep,
): string {
  const url = parseUrlParts(endpoint.targetUrl);
  const samplerName = escapeXml(endpoint.name?.trim() || `${endpoint.method} ${url.path}`);

  const headerXml = endpoint.headers
    .filter((h) => h.key.trim().length > 0)
    .map(
      (h) => `          <elementProp name="" elementType="Header">
            <stringProp name="Header.name">${escapeXml(h.key.trim())}</stringProp>
            <stringProp name="Header.value">${escapeXml(h.value)}</stringProp>
          </elementProp>`,
    )
    .join('\n');

  const assertionsXml = endpoint.assertions
    .filter((rule) => rule.expected.trim().length > 0)
    .map((rule, idx) => {
      if (rule.field === 'json_path_exists') {
        const jsonPath = rule.expected.trim().startsWith('$')
          ? rule.expected.trim()
          : `$.${rule.expected.trim()}`;
        return `        <JSONPathAssertion guiclass="JSONPathAssertionGui" testclass="JSONPathAssertion" testname="Assertion ${idx + 1}: JSON Path" enabled="true">
          <stringProp name="JSON_PATH">${escapeXml(jsonPath)}</stringProp>
          <stringProp name="EXPECTED_VALUE"></stringProp>
          <boolProp name="JSONVALIDATION">false</boolProp>
          <boolProp name="EXPECT_NULL">false</boolProp>
          <boolProp name="INVERT">false</boolProp>
          <boolProp name="ISREGEX">true</boolProp>
        </JSONPathAssertion>
        <hashTree/>`;
      }

      const testField =
        rule.field === 'status'
          ? 'Assertion.response_code'
          : rule.field === 'url_contains'
            ? 'Assertion.sample_label'
            : 'Assertion.response_data';
      const values =
        rule.field === 'status'
          ? rule.expected
              .split(/[,|]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : rule.field === 'url_contains' && rule.expected.includes('|')
            ? rule.expected
                .split('|')
                .map((s) => s.trim())
                .filter(Boolean)
            : [rule.expected];
      // 8 = Equals, 40 = Equals | OR (32), 16 = Substring, 48 = Substring | OR (32), 2 = Regex Contains
      const hasPipeAlt = rule.field === 'body_contains' && /(?<!\\)\|/.test(rule.expected);
      const testType =
        rule.field === 'status'
          ? values.length > 1
            ? '40'
            : '8'
          : rule.field === 'url_contains'
            ? values.length > 1
              ? '48'
              : '16'
            : hasPipeAlt
              ? '2'
              : '16';
      const testStringsXml = values
        .map(
          (val, vIdx) =>
            `            <stringProp name="assert_${idx}_${vIdx}">${escapeXml(val)}</stringProp>`,
        )
        .join('\n');
      return `        <ResponseAssertion guiclass="AssertionGui" testclass="ResponseAssertion" testname="Assertion ${idx + 1}: ${escapeXml(rule.field)}" enabled="true">
          <collectionProp name="Asserion.test_strings">
${testStringsXml}
          </collectionProp>
          <stringProp name="Assertion.custom_message">Expected ${escapeXml(rule.field)} = ${escapeXml(rule.expected)}</stringProp>
          <stringProp name="Assertion.test_field">${testField}</stringProp>
          <boolProp name="Assertion.assume_success">false</boolProp>
          <intProp name="Assertion.test_type">${testType}</intProp>
        </ResponseAssertion>
        <hashTree/>`;
    })
    .join('\n');

  const thinkMs = endpoint.thinkTimeMs ?? scenario.thinkTimeMs;
  const thinkTimerXml =
    thinkMs > 0
      ? `        <ConstantTimer guiclass="ConstantTimerGui" testclass="ConstantTimer" testname="Think Time (${thinkMs} ms)" enabled="true">
          <stringProp name="ConstantTimer.delay">${thinkMs}</stringProp>
        </ConstantTimer>
        <hashTree/>`
      : '';

  const bodyArgumentsXml =
    endpoint.method !== 'GET' &&
    endpoint.method !== 'HEAD' &&
    endpoint.bodyTemplate.trim().length > 0
      ? `          <boolProp name="HTTPSampler.postBodyRaw">true</boolProp>
          <elementProp name="HTTPsampler.Arguments" elementType="Arguments">
            <collectionProp name="Arguments.arguments">
              <elementProp name="" elementType="HTTPArgument">
                <boolProp name="HTTPArgument.always_encode">false</boolProp>
                <stringProp name="Argument.value">${escapeXml(endpoint.bodyTemplate)}</stringProp>
                <stringProp name="Argument.metadata">=</stringProp>
              </elementProp>
            </collectionProp>
          </elementProp>`
      : `          <elementProp name="HTTPsampler.Arguments" elementType="Arguments" guiclass="HTTPArgumentsPanel" testclass="Arguments" enabled="true">
            <collectionProp name="Arguments.arguments"/>
          </elementProp>`;

  return `        <HeaderManager guiclass="HeaderPanel" testclass="HeaderManager" testname="HTTP Header Manager (${samplerName})" enabled="true">
          <collectionProp name="HeaderManager.headers">
${headerXml}
          </collectionProp>
        </HeaderManager>
        <hashTree/>
        <HTTPSamplerProxy guiclass="HttpTestSampleGui" testclass="HTTPSamplerProxy" testname="${samplerName}" enabled="true">
${bodyArgumentsXml}
          <stringProp name="HTTPSampler.domain">${escapeXml(url.host)}</stringProp>
          <stringProp name="HTTPSampler.port">${escapeXml(url.port)}</stringProp>
          <stringProp name="HTTPSampler.protocol">${escapeXml(url.protocol)}</stringProp>
          <stringProp name="HTTPSampler.path">${escapeXml(url.path)}</stringProp>
          <stringProp name="HTTPSampler.method">${escapeXml(endpoint.method)}</stringProp>
          <boolProp name="HTTPSampler.follow_redirects">true</boolProp>
          <boolProp name="HTTPSampler.use_keepalive">true</boolProp>
          <stringProp name="HTTPSampler.connect_timeout">${scenario.timeoutMs}</stringProp>
          <stringProp name="HTTPSampler.response_timeout">${scenario.timeoutMs}</stringProp>
        </HTTPSamplerProxy>
        <hashTree>
${assertionsXml}
${thinkTimerXml}
        </hashTree>`;
}

function buildThreadGroupInnerBody(scenario: ScenarioConfig): string {
  const endpoints = getEnabledEndpoints(scenario);
  const samplersXml = endpoints
    .map((ep) => buildSamplerBlockForEndpoint(scenario, ep))
    .join('\n');

  const rpsDefault = scenario.targetRps && scenario.targetRps > 0 ? scenario.targetRps : 0;
  const throttleTimerXml =
    rpsDefault > 0
      ? `        <ConstantThroughputTimer guiclass="TestBeanGUI" testclass="ConstantThroughputTimer" testname="Target RPS Throttle (-Jtarget_rps)" enabled="true">
          <intProp name="calcMode">2</intProp>
          <stringProp name="throughput">\${__jexl3(\${__P(target_rps,${rpsDefault})} * 60)}</stringProp>
        </ConstantThroughputTimer>
        <hashTree/>`
      : '';

  return [throttleTimerXml, samplersXml].filter(Boolean).join('\n');
}

function buildThreadGroupXml(params: {
  name: string;
  numThreads: string;
  rampTime: number;
  duration: string;
  delay: number;
  loops?: number | null;
  innerBody: string;
}): string {
  const finiteLoops = params.loops && params.loops > 0 ? Math.round(params.loops) : null;
  return `      <ThreadGroup guiclass="ThreadGroupGui" testclass="ThreadGroup" testname="${escapeXml(params.name)}" enabled="true">
        <stringProp name="ThreadGroup.on_sample_error">continue</stringProp>
        <elementProp name="ThreadGroup.main_controller" elementType="LoopController" guiclass="LoopControlPanel" testclass="LoopController" enabled="true">
          <boolProp name="LoopController.continue_forever">false</boolProp>
          <intProp name="LoopController.loops">${finiteLoops ?? -1}</intProp>
        </elementProp>
        <stringProp name="ThreadGroup.num_threads">${params.numThreads}</stringProp>
        <stringProp name="ThreadGroup.ramp_time">${params.rampTime}</stringProp>
        <boolProp name="ThreadGroup.scheduler">${finiteLoops ? 'false' : 'true'}</boolProp>
        <stringProp name="ThreadGroup.duration">${finiteLoops ? '' : params.duration}</stringProp>
        <stringProp name="ThreadGroup.delay">${params.delay}</stringProp>
      </ThreadGroup>
      <hashTree>
${params.innerBody}
      </hashTree>`;
}

export function generateJmxPlan(scenario: ScenarioConfig): string {
  const safeName = escapeXml(scenario.name);
  const samplerBody = buildThreadGroupInnerBody(scenario);

  const threadGroups: string[] = [];

  if (scenario.type === 'stress') {
    // Stock Apache JMeter 5.6.3 native stepped ThreadGroups (no external plugins required)
    const s = scenario.stressConfig;
    const totalDuration = Math.max(5, scenario.durationSeconds);
    const stepDur = Math.max(2, s.stepDurationSeconds);
    const stepCount = Math.max(1, Math.min(8, Math.ceil(totalDuration / stepDur)));

    // Initial baseline thread group running for full duration
    threadGroups.push(
      buildThreadGroupXml({
        name: `Stress Baseline (${s.startUsers} VUs)`,
        numThreads: String(s.startUsers),
        rampTime: 1,
        duration: String(totalDuration),
        delay: 0,
        innerBody: samplerBody,
      }),
    );

    let cumulativeUsers = s.startUsers;
    for (let i = 1; i < stepCount && cumulativeUsers < s.maxUsers; i++) {
      const addUsers = Math.min(s.stepUsers, s.maxUsers - cumulativeUsers);
      if (addUsers <= 0) break;
      const delay = i * stepDur;
      const remDur = totalDuration - delay;
      if (remDur <= 0) break;
      cumulativeUsers += addUsers;
      threadGroups.push(
        buildThreadGroupXml({
          name: `Stress Step ${i} (+${addUsers} VUs -> ${cumulativeUsers} total)`,
          numThreads: String(addUsers),
          rampTime: 1,
          duration: String(remDur),
          delay,
          innerBody: samplerBody,
        }),
      );
    }
  } else if (scenario.type === 'spike') {
    // Stock Apache JMeter 5.6.3 native 3-phase Spike schedule
    const sp = scenario.spikeConfig;
    const totalDuration = sp.spikeDelaySeconds + sp.spikeHoldSeconds + sp.recoverySeconds;
    const extraSpikeUsers = Math.max(1, sp.spikeUsers - sp.baselineUsers);

    threadGroups.push(
      buildThreadGroupXml({
        name: `Spike Baseline (${sp.baselineUsers} VUs)`,
        numThreads: String(sp.baselineUsers),
        rampTime: 1,
        duration: String(totalDuration),
        delay: 0,
        innerBody: samplerBody,
      }),
    );

    threadGroups.push(
      buildThreadGroupXml({
        name: `Spike Burst (+${extraSpikeUsers} VUs -> ${sp.spikeUsers} peak)`,
        numThreads: String(extraSpikeUsers),
        rampTime: 0,
        duration: String(sp.spikeHoldSeconds),
        delay: sp.spikeDelaySeconds,
        innerBody: samplerBody,
      }),
    );
  } else {
    threadGroups.push(
      buildThreadGroupXml({
        name: scenario.type === 'soak' ? 'Soak Endurance Group' : 'Steady Load Group',
        numThreads: `\${__P(users,${scenario.users})}`,
        rampTime: scenario.rampUpSeconds,
        duration: `\${__P(duration,${scenario.durationSeconds})}`,
        delay: 0,
        loops: scenario.loopCount ?? null,
        innerBody: samplerBody,
      }),
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<jmeterTestPlan version="1.2" properties="5.0" jmeter="5.6.3">
  <hashTree>
    <TestPlan guiclass="TestPlanGui" testclass="TestPlan" testname="${safeName}" enabled="true">
      <stringProp name="TestPlan.comments">Generated by PulseForge (${scenario.type}) for stock Apache JMeter 5.6.3</stringProp>
      <boolProp name="TestPlan.functional_mode">false</boolProp>
      <boolProp name="TestPlan.serialize_threadgroups">false</boolProp>
    </TestPlan>
    <hashTree>
${threadGroups.join('\n')}
    </hashTree>
  </hashTree>
</jmeterTestPlan>
`;
}
