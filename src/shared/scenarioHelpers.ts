import type { EndpointStep, ScenarioConfig } from './types.ts';

export function getScenarioEndpoints(scenario: ScenarioConfig): EndpointStep[] {
  if (Array.isArray(scenario.endpoints) && scenario.endpoints.length > 0) {
    return scenario.endpoints;
  }
  return [
    {
      id: `ep-${scenario.id}`,
      name: scenario.name || `${scenario.method} Endpoint`,
      targetUrl: scenario.targetUrl,
      method: scenario.method,
      headers: scenario.headers,
      bodyTemplate: scenario.bodyTemplate,
      assertions: scenario.assertions,
      thinkTimeMs: scenario.thinkTimeMs,
      enabled: true,
    },
  ];
}

export function getEnabledEndpoints(scenario: ScenarioConfig): EndpointStep[] {
  return getScenarioEndpoints(scenario).filter((ep) => ep.enabled !== false);
}

export function syncPrimaryFieldsFromEndpoints(
  scenario: ScenarioConfig,
  endpoints: EndpointStep[],
): ScenarioConfig {
  const primary = endpoints.find((ep) => ep.enabled !== false) ?? endpoints[0];
  if (!primary) {
    return { ...scenario, endpoints };
  }
  return {
    ...scenario,
    targetUrl: primary.targetUrl,
    method: primary.method,
    headers: primary.headers,
    bodyTemplate: primary.bodyTemplate,
    assertions: primary.assertions,
    endpoints,
  };
}

export function mergeScenariosIntoThreadGroup(
  items: ScenarioConfig[],
  sourceFilename?: string,
): ScenarioConfig {
  if (items.length === 0) {
    throw new Error('At least one endpoint is required.');
  }
  const first = items[0];

  // Derive clean suite name when items share a "<PlanName>: <EndpointName>" prefix
  let groupName = first.name;
  let prefixToStrip = '';
  const firstColon = first.name.indexOf(': ');
  if (items.length > 1 && firstColon > 0) {
    const candidatePrefix = first.name.slice(0, firstColon);
    if (items.every((item) => item.name.startsWith(`${candidatePrefix}: `))) {
      groupName = candidatePrefix;
      prefixToStrip = `${candidatePrefix}: `;
    }
  } else if (items.length > 1 && sourceFilename) {
    groupName = sourceFilename.replace(/\.(jmx|xml|json)$/i, '');
  }

  const endpoints: EndpointStep[] = items.map((item, idx) => {
    const cleanName =
      prefixToStrip && item.name.startsWith(prefixToStrip)
        ? item.name.slice(prefixToStrip.length)
        : item.name;
    return {
      id: `ep-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName || `${item.method} Endpoint ${idx + 1}`,
      targetUrl: item.targetUrl,
      method: item.method,
      headers: item.headers,
      bodyTemplate: item.bodyTemplate,
      assertions: item.assertions,
      thinkTimeMs: item.thinkTimeMs,
      enabled: true,
    };
  });

  const primary = endpoints[0];
  const now = new Date().toISOString();

  return {
    ...first,
    id: first.id,
    name: groupName,
    targetUrl: primary.targetUrl,
    method: primary.method,
    headers: primary.headers,
    bodyTemplate: primary.bodyTemplate,
    assertions: primary.assertions,
    endpoints,
    sourceJmxXml: items.length === 1 ? first.sourceJmxXml : undefined,
    updatedAt: now,
  };
}
