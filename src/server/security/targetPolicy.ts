// Limits where the load generator may send traffic (Phase 0, review section 3.3).
// Blocks loopback, private, link-local (including cloud metadata), and CGNAT
// addresses unless the host is on the user's allow-list.
//
// Known limit: the check resolves the hostname once before the run. A DNS
// server that changes its answer after this check (DNS rebinding) can still
// reach an internal address. Closing that gap needs the engine to connect to
// the pre-resolved IP, which is tracked for Phase 1.

import dns from 'node:dns/promises';
import net from 'node:net';

export type TargetCheck = { ok: true; host: string } | { ok: false; reason: string };

type Resolver = (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: number }>>;

function isBlockedV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function isBlockedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) {
    return isBlockedV4(address);
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) {
      return isBlockedV4(mapped[1]);
    }
    return (
      lower === '::' ||
      lower === '::1' ||
      /^f[cd]/.test(lower) || // fc00::/7 unique local
      /^fe[89ab]/.test(lower) // fe80::/10 link-local
    );
  }
  // Not an IP literal: treat as blocked so the caller must resolve it first.
  return true;
}

export async function checkTargetUrl(
  rawUrl: string,
  allowedHosts: string[],
  resolve: Resolver = dns.lookup as unknown as Resolver,
): Promise<TargetCheck> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Target URL is not a valid URL.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'Only http and https targets are allowed.' };
  }

  const host = url.hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  if (allowed.has(host)) {
    return { ok: true, host };
  }

  if (net.isIP(host)) {
    if (isBlockedAddress(host)) {
      return {
        ok: false,
        reason: `${host} is a private or internal address. Add it to Settings > Allowed target hosts to permit it.`,
      };
    }
    return { ok: true, host };
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await resolve(host, { all: true });
  } catch {
    return { ok: false, reason: `Could not resolve ${host}.` };
  }
  const blocked = addresses.find((a) => isBlockedAddress(a.address));
  if (blocked) {
    return {
      ok: false,
      reason: `${host} resolves to a private or internal address (${blocked.address}). Add it to Settings > Allowed target hosts to permit it.`,
    };
  }
  return { ok: true, host };
}
