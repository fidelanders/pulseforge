import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeJmx, extractJmxHttpHosts, findJmxViolations } from '../../src/server/security/jmxGuard.ts';
import { checkTargetUrl, isBlockedAddress } from '../../src/server/security/targetPolicy.ts';
import { sanitizeSettingsPatch } from '../../src/server/security/settingsPolicy.ts';
import {
  isAllowedHostHeader,
  isUsableToken,
  readCookie,
  tokensMatch,
} from '../../src/server/security/httpAccess.ts';

const SAFE_PLAN = `<?xml version="1.0" encoding="UTF-8"?>
<jmeterTestPlan version="1.2">
  <hashTree>
    <TestPlan guiclass="TestPlanGui" testclass="TestPlan" testname="Plan" enabled="true"/>
    <hashTree>
      <ThreadGroup guiclass="ThreadGroupGui" testclass="ThreadGroup" testname="TG" enabled="true"/>
      <hashTree>
        <HTTPSamplerProxy guiclass="HttpTestSampleGui" testclass="HTTPSamplerProxy" testname="GET /" enabled="true"/>
        <hashTree/>
      </hashTree>
    </hashTree>
  </hashTree>
</jmeterTestPlan>`;

describe('JMX guard', () => {
  it('accepts a plain HTTP plan', () => {
    assert.deepEqual(findJmxViolations(SAFE_PLAN), []);
    assert.doesNotThrow(() => assertSafeJmx(SAFE_PLAN));
  });

  it('rejects JSR223 scripting elements by tag name and by testclass', () => {
    const byTag = SAFE_PLAN.replace('<hashTree/>', '<JSR223Sampler guiclass="x" testclass="JSR223Sampler" testname="s"/><hashTree/>');
    assert.ok(findJmxViolations(byTag).some((r) => r.includes('JSR223Sampler')));
    const byClass = SAFE_PLAN.replace('testclass="HTTPSamplerProxy"', 'testclass="BeanShellSampler"');
    assert.ok(findJmxViolations(byClass).some((r) => r.includes('BeanShellSampler')));
  });

  it('rejects OS process, Java sampler, include and result-file elements', () => {
    for (const cls of ['OSProcessSampler', 'JavaSampler', 'IncludeController', 'ResultCollector']) {
      const xml = SAFE_PLAN.replace('testclass="HTTPSamplerProxy"', `testclass="${cls}"`);
      assert.ok(findJmxViolations(xml).length > 0, `${cls} should be rejected`);
    }
  });

  it('rejects JDBC, FTP, LDAP, TCP and mail samplers that reach other protocols', () => {
    for (const cls of ['JDBCSampler', 'FTPSampler', 'LDAPSampler', 'TCPSampler', 'SMTPSampler', 'MailReaderSampler']) {
      const xml = SAFE_PLAN.replace('testclass="HTTPSamplerProxy"', `testclass="${cls}"`);
      assert.ok(findJmxViolations(xml).length > 0, `${cls} should be rejected`);
    }
  });

  it('extracts HTTP sampler hosts and proxy hosts', () => {
    const xml = SAFE_PLAN.replace(
      '<hashTree/>',
      '<stringProp name="HTTPSampler.domain">api.example.com</stringProp><stringProp name="HTTPSampler.proxyHost">proxy.example.com</stringProp><stringProp name="HTTPSampler.domain"></stringProp><hashTree/>',
    );
    const result = extractJmxHttpHosts(xml);
    assert.deepEqual(result.hosts.sort(), ['api.example.com', 'proxy.example.com']);
    assert.deepEqual(result.problems, []);
  });

  it('flags variable host names that cannot be checked before the run', () => {
    const xml = SAFE_PLAN.replace('<hashTree/>', '<stringProp name="HTTPSampler.domain">${target_host}</stringProp><hashTree/>');
    const result = extractJmxHttpHosts(xml);
    assert.equal(result.hosts.length, 0);
    assert.equal(result.problems.length, 1);
  });

  it('matches forbidden names case-insensitively', () => {
    const xml = SAFE_PLAN.replace('testclass="HTTPSamplerProxy"', 'testclass="jsr223sampler"');
    assert.ok(findJmxViolations(xml).length > 0);
  });

  it('rejects DOCTYPE and ENTITY declarations', () => {
    const xml = `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>\n${SAFE_PLAN}`;
    assert.ok(findJmxViolations(xml).some((r) => r.includes('DOCTYPE')));
  });

  it('rejects content that is not a JMeter plan', () => {
    assert.ok(findJmxViolations('<html></html>').some((r) => r.includes('jmeterTestPlan')));
  });

  it('throws a typed error when rejecting', () => {
    const xml = SAFE_PLAN.replace('testclass="HTTPSamplerProxy"', 'testclass="JSR223Sampler"');
    assert.throws(() => assertSafeJmx(xml), (err: Error) => err.name === 'JmxRejectedError');
  });
});

describe('address classification', () => {
  it('blocks loopback, private, link-local, metadata, CGNAT and multicast IPv4', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '0.0.0.0']) {
      assert.equal(isBlockedAddress(ip), true, ip);
    }
  });

  it('allows public IPv4', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34']) {
      assert.equal(isBlockedAddress(ip), false, ip);
    }
  });

  it('blocks loopback, unique-local, link-local and mapped private IPv6', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.5']) {
      assert.equal(isBlockedAddress(ip), true, ip);
    }
  });

  it('allows public IPv6', () => {
    assert.equal(isBlockedAddress('2606:4700:4700::1111'), false);
  });
});

describe('target URL policy', () => {
  const publicResolver = async () => [{ address: '93.184.216.34', family: 4 }];
  const internalResolver = async () => [{ address: '10.0.0.7', family: 4 }];
  const failingResolver = async () => {
    throw new Error('ENOTFOUND');
  };

  it('allows a public hostname', async () => {
    const result = await checkTargetUrl('https://api.example.com/v1', [], publicResolver);
    assert.equal(result.ok, true);
  });

  it('blocks a hostname that resolves to a private address', async () => {
    const result = await checkTargetUrl('https://internal.example.com', [], internalResolver);
    assert.equal(result.ok, false);
    assert.match(result.ok ? '' : result.reason, /10\.0\.0\.7/);
  });

  it('blocks IP literals that are internal', async () => {
    assert.equal((await checkTargetUrl('http://169.254.169.254/latest/meta-data', [])).ok, false);
    assert.equal((await checkTargetUrl('http://[::1]:8080/', [])).ok, false);
  });

  it('allows loopback when the host is on the allow-list', async () => {
    assert.equal((await checkTargetUrl('http://127.0.0.1:3000/api/bench/session', ['127.0.0.1'])).ok, true);
    assert.equal((await checkTargetUrl('http://localhost:3000/', ['localhost'])).ok, true);
  });

  it('rejects non-http schemes', async () => {
    assert.equal((await checkTargetUrl('file:///etc/passwd', [], publicResolver)).ok, false);
    assert.equal((await checkTargetUrl('ftp://example.com', [], publicResolver)).ok, false);
  });

  it('rejects unparseable URLs and unresolvable hosts', async () => {
    assert.equal((await checkTargetUrl('not a url', [])).ok, false);
    assert.equal((await checkTargetUrl('https://nope.invalid', [], failingResolver)).ok, false);
  });
});

describe('settings policy', () => {
  it('accepts a full settings object as the UI sends it', () => {
    const result = sanitizeSettingsPatch({
      defaultP95MaxMs: 500,
      defaultP99MaxMs: 900,
      defaultErrorRateMaxPct: 1,
      maxAllowedRps: 500,
      maxAllowedUsers: 120,
      jmeterHomePath: './tools/apache-jmeter-5.6.3',
      aiEnabled: true,
      aiModel: 'gemini-4-hydrogen',
      allowedTargetHosts: ['127.0.0.1', 'LOCALHOST'],
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.value.allowedTargetHosts, ['127.0.0.1', 'localhost']);
    }
  });

  it('rejects unknown keys', () => {
    const result = sanitizeSettingsPatch({ maxAllowedUsers: 10, shellCommand: 'rm -rf /' });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.errors.join(' '), /shellCommand/);
  });

  it('rejects out-of-range and non-numeric values', () => {
    assert.equal(sanitizeSettingsPatch({ maxAllowedUsers: 0 }).ok, false);
    assert.equal(sanitizeSettingsPatch({ maxAllowedUsers: '10' }).ok, false);
    assert.equal(sanitizeSettingsPatch({ defaultErrorRateMaxPct: 150 }).ok, false);
    assert.equal(sanitizeSettingsPatch({ defaultP95MaxMs: Number.NaN }).ok, false);
  });

  it('rejects multi-line or overlong JMeter paths', () => {
    assert.equal(sanitizeSettingsPatch({ jmeterHomePath: '/opt/jmeter\n/evil' }).ok, false);
    assert.equal(sanitizeSettingsPatch({ jmeterHomePath: 'a'.repeat(501) }).ok, false);
  });

  it('rejects model names with unexpected characters and bad host entries', () => {
    assert.equal(sanitizeSettingsPatch({ aiModel: 'model; drop' }).ok, false);
    assert.equal(sanitizeSettingsPatch({ allowedTargetHosts: ['https://example.com/path'] }).ok, false);
    assert.equal(sanitizeSettingsPatch({ allowedTargetHosts: 'localhost' }).ok, false);
  });

  it('rejects non-object bodies', () => {
    assert.equal(sanitizeSettingsPatch(null).ok, false);
    assert.equal(sanitizeSettingsPatch([]).ok, false);
  });
});

describe('HTTP access helpers', () => {
  it('accepts only loopback Host headers for the expected port', () => {
    assert.equal(isAllowedHostHeader('localhost:3000', 3000), true);
    assert.equal(isAllowedHostHeader('127.0.0.1:3000', 3000), true);
    assert.equal(isAllowedHostHeader('evil.example.com:3000', 3000), false);
    assert.equal(isAllowedHostHeader('localhost:9999', 3000), false);
    assert.equal(isAllowedHostHeader(undefined, 3000), false);
  });

  it('compares tokens in constant time and refuses an empty expected token', () => {
    assert.equal(tokensMatch('abc', 'abc'), true);
    assert.equal(tokensMatch('abd', 'abc'), false);
    assert.equal(tokensMatch('ab', 'abc'), false);
    assert.equal(tokensMatch('', ''), false);
  });

  it('reads a named cookie from a header', () => {
    assert.equal(readCookie('a=1; pf_token=secret%2Dvalue; b=2', 'pf_token'), 'secret-value');
    assert.equal(readCookie('a=1', 'pf_token'), undefined);
    assert.equal(readCookie(undefined, 'pf_token'), undefined);
  });

  it('requires long URL-safe tokens', () => {
    assert.equal(isUsableToken('short'), false);
    assert.equal(isUsableToken('abcdefghijklmnopqrstuvwx'), true);
    assert.equal(isUsableToken('abc def ghi jkl mno pqr stu'), false);
  });
});
