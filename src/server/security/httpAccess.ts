// Access helpers for the HTTP layer (Phase 0, review section 3.1).

import crypto from 'node:crypto';

export const COOKIE_NAME = 'pf_token';

export function isLoopbackBind(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

// Stops DNS-rebinding attacks: a malicious page cannot reach the loopback
// server under a hostname it controls, because the Host header will not match.
export function isAllowedHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  const value = hostHeader.toLowerCase();
  return [
    `localhost:${port}`,
    `127.0.0.1:${port}`,
    `[::1]:${port}`,
    'localhost',
    '127.0.0.1',
  ].includes(value);
}

export function tokensMatch(presented: string, expected: string): boolean {
  if (!expected) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

// Tokens are restricted to URL- and cookie-safe characters so they can be
// placed in a cookie without escaping.
export function isUsableToken(token: string): boolean {
  return token.length >= 24 && /^[A-Za-z0-9_-]+$/.test(token);
}
