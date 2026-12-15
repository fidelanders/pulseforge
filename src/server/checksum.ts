// SHA-512 verification for downloaded engine archives (Phase 1, review item 3.5).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SHA512_HEX = /^[a-fA-F0-9]{128}$/;

// Apache publishes checksum files as "<hex>  <filename>". Some files list a path or a
// binary marker before the name, so the name is matched on its basename.
export function parseChecksumText(text: string, fileName: string): string | null {
  const wanted = path.basename(fileName).toLowerCase();
  let fallback: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const [hash, ...rest] = line.trim().split(/\s+/);
    if (!hash || !SHA512_HEX.test(hash)) continue;
    const named = rest.join(' ').replace(/^\*/, '');
    if (named && path.basename(named).toLowerCase() === wanted) {
      return hash.toLowerCase();
    }
    fallback ??= hash.toLowerCase();
  }
  return fallback;
}

export function sha512File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function verifySha512Download(
  filePath: string,
  downloadUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const name = path.basename(filePath);
  const res = await fetchFn(`${downloadUrl}.sha512`, { redirect: 'follow' });
  if (!res.ok) {
    fs.rmSync(filePath, { force: true });
    throw new Error(`Could not fetch the SHA-512 checksum for ${name} (HTTP ${res.status}). The download was discarded.`);
  }
  const expected = parseChecksumText(await res.text(), path.basename(downloadUrl));
  if (!expected) {
    fs.rmSync(filePath, { force: true });
    throw new Error(`The checksum file for ${name} did not contain a SHA-512 value. The download was discarded.`);
  }
  const actual = await sha512File(filePath);
  if (actual !== expected) {
    fs.rmSync(filePath, { force: true });
    throw new Error(`${name} failed SHA-512 verification and was deleted. Try the download again.`);
  }
}
