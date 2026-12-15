// Rejects JMX content that would let a plan run code, run OS commands, read
// external files, write files outside the load test, or connect to hosts
// outside the target policy. Phase 0 of the review (sections 3.2 and 3.3).
//
// This is a deny-list. The stronger fix is an allow-list of element types that
// PulseForge's own plans use; that is tracked for Phase 1.

const FORBIDDEN_PATTERN =
  /jsr223|beanshell|javasampler|osprocess|systemsampler|includecontroller|resultcollector|jdbc|ftp|ldap|tcp|smtp|mail|jms|ajp|webservice|jndi|mongo|mqtt|kafka|ssh/i;

export class JmxRejectedError extends Error {
  reasons: string[];

  constructor(reasons: string[]) {
    super(`Rejected JMX: ${reasons.join('; ')}`);
    this.name = 'JmxRejectedError';
    this.reasons = reasons;
  }
}

export function findJmxViolations(xml: string): string[] {
  const reasons: string[] = [];

  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    reasons.push('XML DOCTYPE and ENTITY declarations are not allowed');
  }
  if (!/<jmeterTestPlan[\s>]/.test(xml)) {
    reasons.push('not a JMeter test plan (missing <jmeterTestPlan> root)');
  }

  const offending = new Set<string>();
  const tagPattern = /<\s*([A-Za-z_][\w.-]*)([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(xml)) !== null) {
    const tagName = match[1];
    const testClass = /testclass="([^"]*)"/.exec(match[2])?.[1] ?? '';
    for (const name of [tagName, testClass]) {
      if (name && FORBIDDEN_PATTERN.test(name)) {
        offending.add(name);
      }
    }
  }
  for (const name of offending) {
    reasons.push(`element "${name}" can run scripts, reach other protocols, or touch files and is not allowed`);
  }

  return reasons;
}

// Collects every host the HTTP samplers will contact, so the target policy can
// check them. JMX that uses variables in host names cannot be checked before the
// run, so it is rejected.
export function extractJmxHttpHosts(xml: string): { hosts: string[]; problems: string[] } {
  const hosts = new Set<string>();
  const problems = new Set<string>();
  const pattern = /<stringProp name="(HTTPSampler\.domain|HTTPSampler\.proxyHost)">([^<]*)<\/stringProp>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const value = match[2].trim();
    if (!value) continue;
    if (value.includes('${')) {
      problems.add('JMX host names that use variables (${...}) cannot be checked against the target policy and are not allowed');
      continue;
    }
    hosts.add(value);
  }
  return { hosts: [...hosts], problems: [...problems] };
}

export function assertSafeJmx(xml: string): void {
  const reasons = findJmxViolations(xml);
  if (reasons.length > 0) {
    throw new JmxRejectedError(reasons);
  }
}
