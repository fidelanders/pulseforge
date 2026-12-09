import crypto from 'node:crypto';
import type {
  AssertionRule,
  HeaderEntry,
  HttpMethod,
  ScenarioConfig,
  ScenarioType,
  WorkbenchSettings,
} from '../shared/types.ts';

export interface ImportResult {
  detectedFormat: 'postman' | 'jmx';
  scenarios: ScenarioConfig[];
  warnings: string[];
}

const VALID_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

function normalizeMethod(raw?: string): HttpMethod {
  const upper = (raw || 'GET').trim().toUpperCase();
  return (VALID_METHODS.includes(upper as HttpMethod) ? upper : 'GET') as HttpMethod;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function resolveJMeterProp(raw: string, vars?: Map<string, string>): string {
  let current = raw.trim();
  for (let pass = 0; pass < 3; pass++) {
    const before = current;
    // Matches ${__P(propName,defaultVal)} or ${__property(propName,,defaultVal)}
    current = current
      .replace(/\$\{__P\([^,]+,\s*([^}]+)\)\}/g, (_m, def) => String(def).trim())
      .replace(/\$\{__property\([^,]+,\s*[^,]*,\s*([^}]+)\)\}/g, (_m, def) => String(def).trim());
    if (vars && vars.size > 0) {
      current = current.replace(/\$\{([A-Za-z0-9_.-]+)\}/g, (match, key) => {
        const k = String(key).trim();
        return vars.has(k) ? (vars.get(k) as string) : match;
      });
    }
    if (current === before) break;
  }
  return current.trim();
}

function extractNumeric(
  raw: string | undefined,
  fallback: number,
  vars?: Map<string, string>,
): number {
  if (!raw) return fallback;
  const resolved = resolveJMeterProp(raw, vars);
  const num = Number(resolved);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function createBaseScenario(
  name: string,
  settings: WorkbenchSettings,
  overrides: Partial<ScenarioConfig>,
): ScenarioConfig {
  const now = new Date().toISOString();
  return {
    id: `scen-${crypto.randomUUID().slice(0, 8)}`,
    name: name.trim() || 'Imported Scenario',
    type: 'load',
    targetUrl: 'http://127.0.0.1:3000/api/bench/checkout',
    method: 'GET',
    headers: [],
    bodyTemplate: '',
    users: 10,
    rampUpSeconds: 2,
    durationSeconds: 15,
    loopCount: null,
    targetRps: null,
    thinkTimeMs: 0,
    timeoutMs: 3000,
    allowInsecureSsl: false,
    stressConfig: {
      startUsers: 5,
      stepUsers: 5,
      stepDurationSeconds: 5,
      maxUsers: 40,
      stopOnErrorRatePct: 15,
    },
    spikeConfig: {
      baselineUsers: 4,
      spikeUsers: 28,
      spikeDelaySeconds: 4,
      spikeHoldSeconds: 6,
      recoverySeconds: 6,
    },
    slos: {
      p95MaxMs: settings.defaultP95MaxMs,
      p99MaxMs: settings.defaultP99MaxMs,
      errorRateMaxPct: settings.defaultErrorRateMaxPct,
      useDefaults: true,
    },
    assertions: [{ id: `assert-${crypto.randomUUID().slice(0, 6)}`, field: 'status', expected: '200' }],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

// ---------------- POSTMAN COLLECTION JSON PARSER ----------------

interface PostmanUrlObject {
  raw?: string;
  protocol?: string;
  host?: string[] | string;
  path?: string[] | string;
  query?: Array<{ key?: string; value?: string; disabled?: boolean }>;
}

interface PostmanRequest {
  method?: string;
  url?: string | PostmanUrlObject;
  header?: Array<{ key?: string; value?: string; disabled?: boolean }>;
  body?: {
    mode?: string;
    raw?: string;
    urlencoded?: Array<{ key?: string; value?: string; disabled?: boolean }>;
    formdata?: Array<{ key?: string; value?: string; type?: string; disabled?: boolean }>;
  };
  auth?: {
    type?: string;
    bearer?: Array<{ key?: string; value?: string }>;
    basic?: Array<{ key?: string; value?: string }>;
    apikey?: Array<{ key?: string; value?: string }>;
  };
}

interface PostmanItem {
  name?: string;
  item?: PostmanItem[];
  request?: PostmanRequest | string;
}

interface PostmanCollection {
  info?: { name?: string; schema?: string };
  item?: PostmanItem[];
  variable?: Array<{ key?: string; value?: string; disabled?: boolean }>;
}

function substituteVars(text: string, vars: Map<string, string>): string {
  return text.replace(/\{\{([^}]+)\}\}/g, (match, key) => {
    const trimmed = String(key).trim();
    return vars.has(trimmed) ? (vars.get(trimmed) as string) : match;
  });
}

function buildPostmanUrl(
  rawUrl: string | PostmanUrlObject | undefined,
  vars: Map<string, string>,
): string {
  if (!rawUrl) return '';
  if (typeof rawUrl === 'string') {
    return substituteVars(rawUrl.trim(), vars);
  }
  if (rawUrl.raw) {
    return substituteVars(rawUrl.raw.trim(), vars);
  }
  const protocol = rawUrl.protocol ? `${rawUrl.protocol.replace(/:$/, '')}://` : 'https://';
  const host = Array.isArray(rawUrl.host) ? rawUrl.host.join('.') : rawUrl.host || '';
  const pathParts = Array.isArray(rawUrl.path) ? rawUrl.path.join('/') : rawUrl.path || '';
  const queryParts = (rawUrl.query || [])
    .filter((q) => !q.disabled && q.key)
    .map((q) => `${encodeURIComponent(q.key || '')}=${encodeURIComponent(q.value || '')}`);
  const qs = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  const combined = `${protocol}${host}/${pathParts.replace(/^\/+/, '')}${qs}`;
  return substituteVars(combined, vars);
}

function parsePostmanCollection(content: string, settings: WorkbenchSettings): ImportResult {
  let doc: PostmanCollection;
  try {
    doc = JSON.parse(content) as PostmanCollection;
  } catch {
    throw new Error('Invalid JSON file. Could not parse Postman collection.');
  }

  if (!doc || !Array.isArray(doc.item)) {
    throw new Error('JSON does not look like a Postman Collection v2.0/v2.1 (missing "item" array).');
  }

  const vars = new Map<string, string>();
  for (const v of doc.variable || []) {
    if (!v.disabled && v.key && v.value !== undefined) {
      vars.set(v.key.trim(), String(v.value));
    }
  }

  const warnings: string[] = [];
  const scenarios: ScenarioConfig[] = [];
  const collectionName = doc.info?.name?.trim() || '';

  const walkItems = (items: PostmanItem[], prefix: string[]) => {
    for (const item of items) {
      const label = item.name?.trim() || 'Untitled Request';
      if (Array.isArray(item.item) && item.item.length > 0) {
        walkItems(item.item, [...prefix, label]);
        continue;
      }
      if (!item.request) continue;

      const req: PostmanRequest =
        typeof item.request === 'string'
          ? { method: 'GET', url: item.request }
          : item.request;

      const method = normalizeMethod(req.method);
      let targetUrl = buildPostmanUrl(req.url, vars);

      if (targetUrl && !/^https?:\/\//i.test(targetUrl) && !targetUrl.startsWith('{{')) {
        targetUrl = `https://${targetUrl}`;
      }

      if (!targetUrl || /\{\{[^}]+\}\}/.test(targetUrl)) {
        warnings.push(
          `"${label}" contains unresolved Postman variables (${targetUrl || 'empty URL'}); update Target URL before running.`,
        );
      }

      const headers: HeaderEntry[] = (req.header || [])
        .filter((h) => !h.disabled && h.key)
        .map((h) => ({
          key: substituteVars(String(h.key || '').trim(), vars),
          value: substituteVars(String(h.value || ''), vars),
        }));

      // Auth mapping
      if (req.auth?.type === 'bearer') {
        const token = req.auth.bearer?.find((b) => b.key === 'token')?.value || '';
        if (token && !headers.some((h) => h.key.toLowerCase() === 'authorization')) {
          headers.push({
            key: 'Authorization',
            value: `Bearer ${substituteVars(token, vars)}`,
          });
        }
      } else if (req.auth?.type === 'basic') {
        const user = req.auth.basic?.find((b) => b.key === 'username')?.value || '';
        const pass = req.auth.basic?.find((b) => b.key === 'password')?.value || '';
        if ((user || pass) && !headers.some((h) => h.key.toLowerCase() === 'authorization')) {
          const encoded = Buffer.from(
            `${substituteVars(user, vars)}:${substituteVars(pass, vars)}`,
          ).toString('base64');
          headers.push({ key: 'Authorization', value: `Basic ${encoded}` });
        }
      } else if (req.auth?.type === 'apikey') {
        const keyName = req.auth.apikey?.find((b) => b.key === 'key')?.value || 'X-API-Key';
        const keyVal = req.auth.apikey?.find((b) => b.key === 'value')?.value || '';
        const loc = req.auth.apikey?.find((b) => b.key === 'in')?.value || 'header';
        if (loc === 'header' && keyVal) {
          headers.push({ key: keyName, value: substituteVars(keyVal, vars) });
        }
      }

      // Body mapping
      let bodyTemplate = '';
      if (req.body) {
        if (req.body.mode === 'raw' && req.body.raw) {
          bodyTemplate = substituteVars(req.body.raw, vars);
          if (
            !headers.some((h) => h.key.toLowerCase() === 'content-type') &&
            (bodyTemplate.trim().startsWith('{') || bodyTemplate.trim().startsWith('['))
          ) {
            headers.push({ key: 'Content-Type', value: 'application/json' });
          }
        } else if (req.body.mode === 'urlencoded' && Array.isArray(req.body.urlencoded)) {
          const params = new URLSearchParams();
          for (const f of req.body.urlencoded) {
            if (!f.disabled && f.key) {
              params.append(f.key, substituteVars(f.value || '', vars));
            }
          }
          bodyTemplate = params.toString();
          if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
            headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
          }
        } else if (req.body.mode === 'formdata' && Array.isArray(req.body.formdata)) {
          const obj: Record<string, string> = {};
          for (const f of req.body.formdata) {
            if (!f.disabled && f.key) {
              obj[f.key] = substituteVars(f.value || '', vars);
            }
          }
          bodyTemplate = JSON.stringify(obj, null, 2);
          warnings.push(`"${label}" uses Postman formdata; converted fields to JSON body template.`);
        }
      }

      const fullName = [...prefix, label].filter(Boolean).join(' / ');
      const displayName = collectionName && prefix.length === 0 ? `${collectionName}: ${fullName}` : fullName;

      scenarios.push(
        createBaseScenario(displayName, settings, {
          targetUrl: targetUrl || 'http://127.0.0.1:3000/api/bench/checkout',
          method,
          headers,
          bodyTemplate,
        }),
      );
    }
  };

  walkItems(doc.item, []);

  if (scenarios.length === 0) {
    throw new Error('No HTTP requests were found inside this Postman collection.');
  }

  return {
    detectedFormat: 'postman',
    scenarios,
    warnings,
  };
}

// ---------------- JMETER .JMX XML PARSER ----------------

function getAttr(tagOpen: string, attrName: string): string {
  const re = new RegExp(`${attrName}="([^"]*)"`, 'i');
  const m = tagOpen.match(re);
  return m ? unescapeXml(m[1]) : '';
}

function extractPropValue(block: string, propName: string): string | undefined {
  const escapedName = propName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const openRe = new RegExp(
    `<(stringProp|intProp|boolProp|longProp)\\b([^>]*\\bname=["']${escapedName}["'][^>]*)>`,
    'i',
  );
  const openMatch = openRe.exec(block);
  if (!openMatch) return undefined;
  const tagName = openMatch[1];
  const restAttrs = openMatch[2] || '';
  if (restAttrs.trimEnd().endsWith('/')) {
    return '';
  }
  const valueStart = openMatch.index + openMatch[0].length;
  const closeRe = new RegExp(`<\\/${tagName}>`, 'i');
  const closeMatch = closeRe.exec(block.slice(valueStart));
  if (!closeMatch) return undefined;
  return unescapeXml(block.slice(valueStart, valueStart + closeMatch.index)).trim();
}

function isElementDisabled(attrs: string, body: string): boolean {
  if (/\benabled\s*=\s*["']false["']/i.test(attrs)) return true;
  const propEnabled = extractPropValue(body, 'TestElement.enabled');
  return propEnabled?.toLowerCase() === 'false';
}

function extractTagBlocks(xml: string, tagName: string): Array<{ attrs: string; body: string }> {
  const results: Array<{ attrs: string; body: string }> = [];
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagTokenRe = new RegExp(`<(\\/)?${escaped}(\\s[^>]*)?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = tagTokenRe.exec(xml)) !== null) {
    if (match[1]) continue; // skip stray closing tag
    const attrs = match[2] || '';
    if (match[0].endsWith('/>')) {
      results.push({ attrs, body: '' });
      continue;
    }
    const contentStart = match.index + match[0].length;
    let depth = 1;
    let innerMatch: RegExpExecArray | null;
    while ((innerMatch = tagTokenRe.exec(xml)) !== null) {
      if (innerMatch[1]) {
        depth -= 1;
        if (depth === 0) {
          results.push({
            attrs,
            body: xml.slice(contentStart, innerMatch.index),
          });
          break;
        }
      } else if (!innerMatch[0].endsWith('/>')) {
        depth += 1;
      }
    }
  }
  return results;
}

function extractJmxVariables(content: string): Map<string, string> {
  const vars = new Map<string, string>();
  const argBlocks = [
    ...extractTagBlocks(content, 'Arguments'),
    ...extractTagBlocks(content, 'elementProp').filter((b) =>
      b.attrs.includes('elementType="Arguments"'),
    ),
  ];
  for (const ab of argBlocks) {
    if (ab.attrs.includes('enabled="false"')) continue;
    const entries = extractTagBlocks(ab.body, 'elementProp').filter((el) =>
      el.attrs.includes('elementType="Argument"'),
    );
    for (const entry of entries) {
      const k = extractPropValue(entry.body, 'Argument.name')?.trim();
      const v = extractPropValue(entry.body, 'Argument.value');
      if (k && v !== undefined) {
        vars.set(k, v);
      }
    }
  }
  return vars;
}

interface HttpDefaults {
  protocol: string;
  domain: string;
  port: string;
  path: string;
  connectTimeout: number;
  responseTimeout: number;
}

function extractHttpDefaults(content: string, vars: Map<string, string>): HttpDefaults {
  const defaults: HttpDefaults = {
    protocol: '',
    domain: '',
    port: '',
    path: '',
    connectTimeout: 0,
    responseTimeout: 0,
  };
  const cfgBlocks = extractTagBlocks(content, 'ConfigTestElement');
  for (const cfg of cfgBlocks) {
    if (cfg.attrs.includes('enabled="false"')) continue;
    const isHttpDefaults =
      cfg.attrs.includes('HttpDefaultsGui') ||
      extractPropValue(cfg.body, 'HTTPSampler.domain') !== undefined ||
      extractPropValue(cfg.body, 'HTTPSampler.protocol') !== undefined;
    if (!isHttpDefaults) continue;

    const proto = resolveJMeterProp(extractPropValue(cfg.body, 'HTTPSampler.protocol') || '', vars);
    const dom = resolveJMeterProp(extractPropValue(cfg.body, 'HTTPSampler.domain') || '', vars);
    const port = resolveJMeterProp(extractPropValue(cfg.body, 'HTTPSampler.port') || '', vars);
    const pth = resolveJMeterProp(extractPropValue(cfg.body, 'HTTPSampler.path') || '', vars);
    const ct = extractNumeric(extractPropValue(cfg.body, 'HTTPSampler.connect_timeout'), 0, vars);
    const rt = extractNumeric(extractPropValue(cfg.body, 'HTTPSampler.response_timeout'), 0, vars);

    if (proto && !defaults.protocol) defaults.protocol = proto.toLowerCase();
    if (dom && !defaults.domain) defaults.domain = dom;
    if (port && !defaults.port) defaults.port = port;
    if (pth && !defaults.path) defaults.path = pth;
    if (ct && !defaults.connectTimeout) defaults.connectTimeout = ct;
    if (rt && !defaults.responseTimeout) defaults.responseTimeout = rt;
  }
  return defaults;
}

function buildUrlFromJmxParts(params: {
  protocol: string;
  domain: string;
  port: string;
  path: string;
  defaultPath: string;
}): string {
  const { port, defaultPath } = params;
  let { protocol, domain, path } = params;

  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  // Handle cases where a user pasted a full URL (with scheme/path) into HTTPSampler.domain
  let embeddedBasePath = '';
  const domainSchemeMatch = domain.match(/^(https?):\/\/([^/]+)(\/.*)?$/i);
  if (domainSchemeMatch) {
    protocol = protocol || domainSchemeMatch[1].toLowerCase();
    domain = domainSchemeMatch[2];
    embeddedBasePath = domainSchemeMatch[3] || '';
  }

  if (!domain) return '';

  const effectiveProtocol = (protocol || (port === '443' ? 'https' : 'http')).toLowerCase();
  const basePrefix =
    embeddedBasePath ||
    (defaultPath && defaultPath !== '/' ? defaultPath.replace(/\/+$/, '') : '');

  let normalizedPath = path || '/';
  if (basePrefix && normalizedPath === '/') {
    normalizedPath = basePrefix;
  } else if (basePrefix && !normalizedPath.startsWith(basePrefix)) {
    normalizedPath = `${basePrefix}${normalizedPath.startsWith('/') ? '' : '/'}${normalizedPath}`;
  } else if (!normalizedPath.startsWith('/')) {
    normalizedPath = `/${normalizedPath}`;
  }

  const hasPortInDomain = /:\d+$/.test(domain);
  const omitPort =
    hasPortInDomain ||
    !port ||
    (effectiveProtocol === 'http' && port === '80') ||
    (effectiveProtocol === 'https' && port === '443');

  return `${effectiveProtocol}://${domain}${omitPort ? '' : `:${port}`}${normalizedPath}`;
}

interface ScopedBlock {
  attrs: string;
  body: string;
  start: number;
  end: number;
}

function extractTagBlocksWithRanges(xml: string, tagName: string): ScopedBlock[] {
  const results: ScopedBlock[] = [];
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagTokenRe = new RegExp(`<(\\/)?${escaped}(\\s[^>]*)?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = tagTokenRe.exec(xml)) !== null) {
    if (match[1]) continue;
    const attrs = match[2] || '';
    if (match[0].endsWith('/>')) {
      results.push({
        attrs,
        body: '',
        start: match.index,
        end: match.index + match[0].length,
      });
      continue;
    }
    const contentStart = match.index + match[0].length;
    let depth = 1;
    let innerMatch: RegExpExecArray | null;
    while ((innerMatch = tagTokenRe.exec(xml)) !== null) {
      if (innerMatch[1]) {
        depth -= 1;
        if (depth === 0) {
          results.push({
            attrs,
            body: xml.slice(contentStart, innerMatch.index),
            start: match.index,
            end: innerMatch.index + innerMatch[0].length,
          });
          break;
        }
      } else if (!innerMatch[0].endsWith('/>')) {
        depth += 1;
      }
    }
  }
  return results;
}

function findImmediateChildHashTree(
  xml: string,
  afterOffset: number,
): { start: number; end: number; body: string } | null {
  const rest = xml.slice(afterOffset);
  const wsMatch = rest.match(/^(?:\s|<!--[\s\S]*?-->)*/);
  const offset = afterOffset + (wsMatch ? wsMatch[0].length : 0);
  if (!xml.slice(offset).toLowerCase().startsWith('<hashtree')) {
    return null;
  }
  const tokenRe = /<(\/)?hashTree(\s[^>]*)?>/gi;
  tokenRe.lastIndex = offset;
  const open = tokenRe.exec(xml);
  if (!open || open.index !== offset || open[1]) return null;
  if (open[0].endsWith('/>')) {
    return { start: open.index, end: open.index + open[0].length, body: '' };
  }
  const bodyStart = open.index + open[0].length;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) {
        return {
          start: open.index,
          end: m.index + m[0].length,
          body: xml.slice(bodyStart, m.index),
        };
      }
    } else if (!m[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return null;
}

function extractAssertionsFromScope(scopeXml: string, vars: Map<string, string>): AssertionRule[] {
  const rules: AssertionRule[] = [];
  const assertionBlocks = extractTagBlocks(scopeXml, 'ResponseAssertion');
  for (const ab of assertionBlocks) {
    if (isElementDisabled(ab.attrs, ab.body)) continue;

    const scope = (extractPropValue(ab.body, 'Assertion.scope') || '').toLowerCase();
    // "children" only asserts sub-samples (redirects/embedded resources), not the main sample
    if (scope === 'children') continue;

    const testTypeRaw = extractPropValue(ab.body, 'Assertion.test_type');
    const testType = testTypeRaw ? Number(testTypeRaw) : 0;
    // Bit 4 in JMeter ResponseAssertion means NOT (negated assertion); skip rather than inverting
    if (Number.isFinite(testType) && (testType & 4) !== 0) continue;
    const isOrMode = Number.isFinite(testType) && (testType & 32) !== 0;

    const testField = extractPropValue(ab.body, 'Assertion.test_field') || '';
    if (
      testField &&
      !testField.includes('response_code') &&
      !testField.includes('response_data') &&
      !testField.includes('sample_label') &&
      !testField.includes('request_data')
    ) {
      continue;
    }

    // Match both standard "Assertion.test_strings" and JMeter's historical typo "Asserion.test_strings"
    const collections = extractTagBlocks(ab.body, 'collectionProp').filter((col) =>
      /name=["'](?:Asserion|Assertion)\.test_strings["']/i.test(col.attrs),
    );
    const values: string[] = [];
    for (const col of collections) {
      const propMatches = col.body.matchAll(
        /<stringProp\b[^>]*>([\s\S]*?)<\/stringProp>/gi,
      );
      for (const pm of propMatches) {
        const val = resolveJMeterProp(unescapeXml(pm[1]).trim(), vars);
        if (val) values.push(val);
      }
    }
    if (values.length === 0) continue;

    if (testField.includes('response_code')) {
      rules.push({
        id: `assert-${crypto.randomUUID().slice(0, 6)}`,
        field: 'status',
        expected: values.join(','),
      });
    } else if (testField.includes('sample_label') || testField.includes('request_data')) {
      if (isOrMode && values.length > 1) {
        rules.push({
          id: `assert-${crypto.randomUUID().slice(0, 6)}`,
          field: 'url_contains',
          expected: values.join('|'),
        });
      } else {
        for (const val of values) {
          rules.push({
            id: `assert-${crypto.randomUUID().slice(0, 6)}`,
            field: 'url_contains',
            expected: val,
          });
        }
      }
    } else if (isOrMode && values.length > 1) {
      const escapedAlts = values.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      rules.push({
        id: `assert-${crypto.randomUUID().slice(0, 6)}`,
        field: 'body_contains',
        expected: escapedAlts.join('|'),
      });
    } else {
      for (const val of values) {
        rules.push({
          id: `assert-${crypto.randomUUID().slice(0, 6)}`,
          field: 'body_contains',
          expected: val,
        });
      }
    }
  }

  const jsonPathBlocks = extractTagBlocks(scopeXml, 'JSONPathAssertion');
  for (const jb of jsonPathBlocks) {
    if (isElementDisabled(jb.attrs, jb.body)) continue;
    const jp = resolveJMeterProp(extractPropValue(jb.body, 'JSON_PATH') || '', vars);
    if (jp) {
      rules.push({
        id: `assert-${crypto.randomUUID().slice(0, 6)}`,
        field: 'json_path_exists',
        expected: jp,
      });
    }
  }

  return rules;
}

function extractHeadersFromScope(scopeXml: string, vars: Map<string, string>): HeaderEntry[] {
  const headerMap = new Map<string, HeaderEntry>();
  const headerManagers = extractTagBlocks(scopeXml, 'HeaderManager');
  for (const hm of headerManagers) {
    if (hm.attrs.includes('enabled="false"')) continue;
    const headerProps = extractTagBlocks(hm.body, 'elementProp');
    for (const hp of headerProps) {
      if (!hp.attrs.includes('Header')) continue;
      const name = resolveJMeterProp(extractPropValue(hp.body, 'Header.name') || '', vars);
      const value = resolveJMeterProp(extractPropValue(hp.body, 'Header.value') || '', vars);
      if (name) {
        headerMap.set(name.toLowerCase(), { key: name, value });
      }
    }
  }
  return Array.from(headerMap.values());
}

function parseJmxPlan(content: string, settings: WorkbenchSettings): ImportResult {
  if (!content.includes('<jmeterTestPlan') && !content.includes('<HTTPSamplerProxy')) {
    throw new Error('XML does not appear to be an Apache JMeter .jmx test plan.');
  }

  const warnings: string[] = [];
  const vars = extractJmxVariables(content);
  const httpDefaults = extractHttpDefaults(content, vars);

  // 1. TestPlan name
  const testPlans = extractTagBlocks(content, 'TestPlan');
  const planName = testPlans[0] ? getAttr(testPlans[0].attrs, 'testname') : '';

  // 2. Thread group / profile detection
  let detectedType: ScenarioType = 'load';
  let users = 10;
  let rampUpSeconds = 2;
  let durationSeconds = 15;
  let loopCount: number | null = null;
  let stressConfig = {
    startUsers: 5,
    stepUsers: 5,
    stepDurationSeconds: 5,
    maxUsers: 40,
    stopOnErrorRatePct: 15,
  };
  let spikeConfig = {
    baselineUsers: 4,
    spikeUsers: 28,
    spikeDelaySeconds: 4,
    spikeHoldSeconds: 6,
    recoverySeconds: 6,
  };

  const concurrencyGroups = extractTagBlocks(
    content,
    'com.blazemeter.jmeter.threads.concurrency.ConcurrencyThreadGroup',
  );
  const stdThreadGroups = extractTagBlocks(content, 'ThreadGroup');
  const spikeTimers = extractTagBlocks(
    content,
    'kg.apc.jmeter.timers.VariableThroughputTimer',
  );

  if (concurrencyGroups.length > 0) {
    detectedType = 'stress';
    const g = concurrencyGroups[0].body;
    const maxU = extractNumeric(extractPropValue(g, 'TargetLevel'), 40, vars);
    const steps = Math.max(1, extractNumeric(extractPropValue(g, 'Steps'), 4, vars));
    const hold = extractNumeric(extractPropValue(g, 'Hold'), 5, vars);
    const ramp = extractNumeric(extractPropValue(g, 'RampUp'), steps * hold, vars);
    users = maxU;
    durationSeconds = Math.max(5, ramp);
    stressConfig = {
      startUsers: Math.max(1, Math.round(maxU / (steps + 1))),
      stepUsers: Math.max(1, Math.round(maxU / steps)),
      stepDurationSeconds: hold,
      maxUsers: maxU,
      stopOnErrorRatePct: 15,
    };
  } else if (stdThreadGroups.length > 0) {
    const firstAttrs = stdThreadGroups[0].attrs;
    const g = stdThreadGroups[0].body;
    users = extractNumeric(extractPropValue(g, 'ThreadGroup.num_threads'), 10, vars);
    rampUpSeconds = extractNumeric(extractPropValue(g, 'ThreadGroup.ramp_time'), 2, vars);
    durationSeconds = extractNumeric(extractPropValue(g, 'ThreadGroup.duration'), 15, vars);

    const schedulerEnabled =
      (extractPropValue(g, 'ThreadGroup.scheduler') || '').toLowerCase() === 'true';
    const continueForever =
      (extractPropValue(g, 'LoopController.continue_forever') || '').toLowerCase() === 'true';
    const loopsRaw = resolveJMeterProp(extractPropValue(g, 'LoopController.loops') || '', vars);
    const loopsNum = loopsRaw ? Number(loopsRaw) : NaN;
    if (!continueForever && Number.isFinite(loopsNum) && loopsNum > 0) {
      // In Apache JMeter, finite LoopController.loops caps iterations even when scheduler=true
      loopCount = Math.round(loopsNum);
    } else if (!schedulerEnabled && loopsRaw === '' && extractPropValue(g, 'ThreadGroup.duration') === undefined) {
      loopCount = null;
    }

    if (stdThreadGroups.length > 1 && firstAttrs.toLowerCase().includes('stress')) {
      detectedType = 'stress';
      const totalVUs = stdThreadGroups.reduce(
        (sum, tg) => sum + extractNumeric(extractPropValue(tg.body, 'ThreadGroup.num_threads'), 0, vars),
        0,
      );
      const secondDelay = extractNumeric(extractPropValue(stdThreadGroups[1].body, 'ThreadGroup.delay'), 4, vars);
      const secondStep = extractNumeric(extractPropValue(stdThreadGroups[1].body, 'ThreadGroup.num_threads'), 5, vars);
      stressConfig = {
        startUsers: users,
        stepUsers: secondStep,
        stepDurationSeconds: secondDelay,
        maxUsers: Math.max(users, totalVUs),
        stopOnErrorRatePct: 15,
      };
      users = Math.max(users, totalVUs);
    } else if (stdThreadGroups.length === 2 && firstAttrs.toLowerCase().includes('spike')) {
      detectedType = 'spike';
      const burstBody = stdThreadGroups[1].body;
      const burstAdd = extractNumeric(extractPropValue(burstBody, 'ThreadGroup.num_threads'), 20, vars);
      const burstDelay = extractNumeric(extractPropValue(burstBody, 'ThreadGroup.delay'), 4, vars);
      const burstDur = extractNumeric(extractPropValue(burstBody, 'ThreadGroup.duration'), 6, vars);
      spikeConfig = {
        baselineUsers: users,
        spikeUsers: users + burstAdd,
        spikeDelaySeconds: burstDelay,
        spikeHoldSeconds: burstDur,
        recoverySeconds: Math.max(2, durationSeconds - (burstDelay + burstDur)),
      };
      users = users + burstAdd;
    } else if (durationSeconds >= 300) {
      detectedType = 'soak';
    }
  }

  if (spikeTimers.length > 0) {
    detectedType = 'spike';
    const props = [...spikeTimers[0].body.matchAll(/<stringProp\s+name="(?:start|end|dur)"[^>]*>([^<]+)<\/stringProp>/gi)];
    if (props.length >= 9) {
      const dur1 = Number(props[2]?.[1]) || 4;
      const dur2 = Number(props[5]?.[1]) || 6;
      const dur3 = Number(props[8]?.[1]) || 6;
      spikeConfig = {
        baselineUsers: Math.max(1, Math.round(users * 0.2)),
        spikeUsers: users,
        spikeDelaySeconds: dur1,
        spikeHoldSeconds: dur2,
        recoverySeconds: dur3,
      };
      durationSeconds = dur1 + dur2 + dur3;
    }
  }

  // 3. Rate limiting timer (-Jtarget_rps or ConstantThroughputTimer)
  let targetRps: number | null = null;
  const cttBlocks = extractTagBlocks(content, 'ConstantThroughputTimer');
  if (cttBlocks.length > 0) {
    const throughputRaw = extractPropValue(cttBlocks[0].body, 'throughput') || '';
    const targetRpsProp = throughputRaw.match(/target_rps\s*,\s*([0-9.]+)/i);
    if (targetRpsProp) {
      targetRps = Math.max(1, Math.round(Number(targetRpsProp[1])));
    } else {
      const rpm = Number(resolveJMeterProp(throughputRaw, vars));
      if (Number.isFinite(rpm) && rpm > 0) {
        targetRps = Math.max(1, Math.round(rpm / 60));
      }
    }
  }

  // 4. Identify samplers and their child <hashTree> scopes
  const allSamplerBlocks = extractTagBlocksWithRanges(content, 'HTTPSamplerProxy');
  if (allSamplerBlocks.length === 0) {
    throw new Error('No <HTTPSamplerProxy> HTTP requests found in the .jmx file.');
  }

  const allSamplerTrees = allSamplerBlocks.map((s) => findImmediateChildHashTree(content, s.end));

  // Build plan-level XML excluding sampler child hashTrees so shared elements don't cross-contaminate samplers
  let sharedXml = '';
  let cursor = 0;
  for (const tree of allSamplerTrees) {
    if (!tree) continue;
    if (tree.start > cursor) {
      sharedXml += content.slice(cursor, tree.start);
    }
    cursor = Math.max(cursor, tree.end);
  }
  sharedXml += content.slice(cursor);

  const enabledPairs = allSamplerBlocks
    .map((sampler, idx) => ({ sampler, tree: allSamplerTrees[idx] }))
    .filter(({ sampler }) => !isElementDisabled(sampler.attrs, sampler.body));
  const activePairs =
    enabledPairs.length > 0
      ? enabledPairs
      : allSamplerBlocks.map((sampler, idx) => ({ sampler, tree: allSamplerTrees[idx] }));

  const samplerBlocks = activePairs.map((p) => p.sampler);
  const samplerTrees = activePairs.map((p) => p.tree);

  const sharedHeaders = extractHeadersFromScope(sharedXml, vars);
  const sharedAssertions = extractAssertionsFromScope(sharedXml, vars);
  const sharedTimers = extractTagBlocks(sharedXml, 'ConstantTimer');
  const sharedThinkTimeMs =
    sharedTimers.length > 0
      ? Math.max(
          0,
          Math.round(
            Number(
              resolveJMeterProp(
                extractPropValue(sharedTimers[0].body, 'ConstantTimer.delay') || '0',
                vars,
              ),
            ) || 0,
          ),
        )
      : 0;

  const scenarios: ScenarioConfig[] = samplerBlocks.map((sampler, idx) => {
    const childXml = samplerTrees[idx]?.body ?? '';
    const samplerTitle = getAttr(sampler.attrs, 'testname') || `HTTP Request ${idx + 1}`;
    const scenarioName =
      samplerBlocks.length === 1 && planName
        ? planName
        : planName
          ? `${planName}: ${samplerTitle}`
          : samplerTitle;

    const samplerProto = resolveJMeterProp(
      extractPropValue(sampler.body, 'HTTPSampler.protocol') || '',
      vars,
    ).toLowerCase();
    const samplerDomain = resolveJMeterProp(
      extractPropValue(sampler.body, 'HTTPSampler.domain') || '',
      vars,
    );
    const samplerPort = resolveJMeterProp(
      extractPropValue(sampler.body, 'HTTPSampler.port') || '',
      vars,
    );
    const rawPath = resolveJMeterProp(
      extractPropValue(sampler.body, 'HTTPSampler.path') || '',
      vars,
    );
    const method = normalizeMethod(
      resolveJMeterProp(extractPropValue(sampler.body, 'HTTPSampler.method') || 'GET', vars),
    );

    const protocol = samplerProto || httpDefaults.protocol;
    const domain = samplerDomain || httpDefaults.domain;
    const port = samplerPort || httpDefaults.port;

    const connectTimeout = extractNumeric(
      extractPropValue(sampler.body, 'HTTPSampler.connect_timeout'),
      httpDefaults.connectTimeout,
      vars,
    );
    const respTimeout = extractNumeric(
      extractPropValue(sampler.body, 'HTTPSampler.response_timeout'),
      httpDefaults.responseTimeout,
      vars,
    );
    const timeoutMs = Math.max(500, respTimeout || connectTimeout || 3000);

    let targetUrl = buildUrlFromJmxParts({
      protocol,
      domain,
      port,
      path: rawPath,
      defaultPath: httpDefaults.path,
    });

    if (!targetUrl) {
      const fallbackPath = rawPath || '/';
      targetUrl = `http://127.0.0.1:3000${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
      warnings.push(
        `"${samplerTitle}" had no HTTPSampler.domain or HTTP Request Defaults host; defaulted host to 127.0.0.1:3000.`,
      );
    }

    // Scoped headers: shared + sampler-specific (sampler overrides shared on same key)
    const samplerHeaders = extractHeadersFromScope(childXml, vars);
    const mergedHeaderMap = new Map<string, HeaderEntry>();
    for (const h of sharedHeaders) mergedHeaderMap.set(h.key.toLowerCase(), h);
    for (const h of samplerHeaders) mergedHeaderMap.set(h.key.toLowerCase(), h);
    const headers = Array.from(mergedHeaderMap.values());

    // Scoped assertions: shared + sampler-specific
    const samplerAssertions = extractAssertionsFromScope(childXml, vars);
    const combinedAssertions = [...sharedAssertions, ...samplerAssertions];

    // Scoped think time
    const samplerTimers = extractTagBlocks(childXml, 'ConstantTimer');
    const thinkTimeMs =
      samplerTimers.length > 0
        ? Math.max(
            0,
            Math.round(
              Number(
                resolveJMeterProp(
                  extractPropValue(samplerTimers[0].body, 'ConstantTimer.delay') || '0',
                  vars,
                ),
              ) || 0,
            ),
          )
        : sharedThinkTimeMs;

    // Body & Query Parameters
    let bodyTemplate = '';
    const isRawBody = extractPropValue(sampler.body, 'HTTPSampler.postBodyRaw') === 'true';
    const argCollections = extractTagBlocks(sampler.body, 'collectionProp');
    const argElements = argCollections
      .flatMap((col) => extractTagBlocks(col.body, 'elementProp'))
      .filter((el) => el.attrs.includes('HTTPArgument'));
    if (argElements.length > 0) {
      if (isRawBody) {
        bodyTemplate = resolveJMeterProp(
          extractPropValue(argElements[0].body, 'Argument.value') || '',
          vars,
        );
      } else {
        const params = new URLSearchParams();
        for (const el of argElements) {
          const k = resolveJMeterProp(extractPropValue(el.body, 'Argument.name') || '', vars);
          const v = resolveJMeterProp(extractPropValue(el.body, 'Argument.value') || '', vars);
          if (k) params.append(k, v);
        }
        const qs = params.toString();
        if (qs) {
          if (method === 'GET' || method === 'HEAD') {
            targetUrl += targetUrl.includes('?') ? `&${qs}` : `?${qs}`;
          } else {
            bodyTemplate = qs;
          }
        }
      }
    }

    if (/\$\{[^}]+\}/.test(targetUrl)) {
      warnings.push(
        `"${samplerTitle}" contains unresolved JMeter variables in URL (${targetUrl}); update Target URL before running.`,
      );
    }

    const defaultExpectedStatus = method === 'POST' ? '200,201,202,204' : '200';

    return createBaseScenario(scenarioName, settings, {
      type: detectedType,
      targetUrl,
      method,
      headers,
      bodyTemplate,
      users,
      rampUpSeconds,
      durationSeconds,
      loopCount,
      targetRps,
      thinkTimeMs,
      timeoutMs,
      stressConfig,
      spikeConfig,
      assertions:
        combinedAssertions.length > 0
          ? combinedAssertions
          : [
              {
                id: `assert-${crypto.randomUUID().slice(0, 6)}`,
                field: 'status',
                expected: defaultExpectedStatus,
              },
            ],
      sourceJmxXml: samplerBlocks.length === 1 ? content : undefined,
    });
  });

  return {
    detectedFormat: 'jmx',
    scenarios,
    warnings,
  };
}

export function parseImportPayload(params: {
  format: 'auto' | 'postman' | 'jmx';
  filename?: string;
  content: string;
  settings: WorkbenchSettings;
}): ImportResult {
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new Error('Uploaded file is empty.');
  }

  let detected: 'postman' | 'jmx';
  if (params.format === 'postman' || params.format === 'jmx') {
    detected = params.format;
  } else {
    const ext = (params.filename || '').toLowerCase();
    if (ext.endsWith('.jmx') || trimmed.startsWith('<')) {
      detected = 'jmx';
    } else {
      detected = 'postman';
    }
  }

  return detected === 'jmx'
    ? parseJmxPlan(trimmed, params.settings)
    : parsePostmanCollection(trimmed, params.settings);
}
