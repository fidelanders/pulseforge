import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { getSettings, updateSettings } from './db.ts';
import { verifySha512Download } from './checksum.ts';

const execFileAsync = promisify(execFile);

const TOOLS_DIR = path.resolve(process.cwd(), 'tools');
const LOCAL_JRE_DIR = path.join(TOOLS_DIR, 'jre17');
const LOCAL_JMETER_DIR = path.join(TOOLS_DIR, 'apache-jmeter-5.6.3');
const JMETER_TGZ_URL =
  'https://archive.apache.org/dist/jmeter/binaries/apache-jmeter-5.6.3.tgz';
const JMETER_ZIP_URL =
  'https://archive.apache.org/dist/jmeter/binaries/apache-jmeter-5.6.3.zip';

export interface EngineStatus {
  javaAvailable: boolean;
  javaPath: string | null;
  javaVersion: string | null;
  jmeterAvailable: boolean;
  jmeterHomePath: string;
  jmeterJarPath: string | null;
  jmeterVersion: string | null;
  ready: boolean;
}

function getJavaCandidatePaths(): string[] {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const candidates = [
    path.join(LOCAL_JRE_DIR, 'bin', exe),
    path.join(LOCAL_JRE_DIR, 'Contents', 'Home', 'bin', exe),
  ];
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  }
  candidates.push(exe);
  return candidates;
}

async function probeJava(): Promise<{
  available: boolean;
  javaPath: string | null;
  version: string | null;
}> {
  for (const candidate of getJavaCandidatePaths()) {
    if (candidate !== 'java' && candidate !== 'java.exe' && !fs.existsSync(candidate)) {
      continue;
    }
    try {
      const { stdout, stderr } = await execFileAsync(candidate, ['-version'], {
        timeout: 5000,
      });
      const out = `${stdout}\n${stderr}`;
      const match = out.match(/version\s+"([^"]+)"/i);
      return {
        available: true,
        javaPath: candidate,
        version: match ? match[1] : 'detected',
      };
    } catch {
      // Try next candidate
    }
  }
  return { available: false, javaPath: null, version: null };
}

export function resolveJMeterHome(): string {
  const settings = getSettings();
  const configured = settings.jmeterHomePath
    ? path.resolve(process.cwd(), settings.jmeterHomePath)
    : LOCAL_JMETER_DIR;
  if (fs.existsSync(path.join(configured, 'bin', 'ApacheJMeter.jar'))) {
    return configured;
  }
  if (fs.existsSync(path.join(LOCAL_JMETER_DIR, 'bin', 'ApacheJMeter.jar'))) {
    return LOCAL_JMETER_DIR;
  }
  return configured;
}

export async function getEngineStatus(): Promise<EngineStatus> {
  const java = await probeJava();
  const home = resolveJMeterHome();
  const jarPath = path.join(home, 'bin', 'ApacheJMeter.jar');
  const jmeterAvailable = fs.existsSync(jarPath);

  return {
    javaAvailable: java.available,
    javaPath: java.javaPath,
    javaVersion: java.version,
    jmeterAvailable,
    jmeterHomePath: home,
    jmeterJarPath: jmeterAvailable ? jarPath : null,
    jmeterVersion: jmeterAvailable ? '5.6.3' : null,
    ready: java.available && jmeterAvailable,
  };
}

let installPromise: Promise<EngineStatus> | null = null;

export async function installJMeterRuntime(): Promise<EngineStatus> {
  if (installPromise) return installPromise;
  installPromise = (async () => {
    fs.mkdirSync(TOOLS_DIR, { recursive: true });

    const status = await getEngineStatus();

    // 1. Install Temurin JRE 17 if Java not found
    if (!status.javaAvailable) {
      const osName =
        process.platform === 'win32'
          ? 'windows'
          : process.platform === 'darwin'
            ? 'mac'
            : 'linux';
      const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
      const jreUrl = `https://api.adoptium.net/v3/binary/latest/17/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;

      fs.mkdirSync(LOCAL_JRE_DIR, { recursive: true });
      const res = await fetch(jreUrl, { redirect: 'follow' });
      if (!res.ok || !res.body) {
        throw new Error(`Failed to download Java 17 JRE (HTTP ${res.status}).`);
      }

      if (process.platform === 'win32') {
        const zipPath = path.join(TOOLS_DIR, 'jre17.zip');
        await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(zipPath));
        const extractTmp = path.join(TOOLS_DIR, 'jre17-tmp');
        fs.rmSync(extractTmp, { recursive: true, force: true });
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -Path '${zipPath}' -DestinationPath '${extractTmp}' -Force`,
        ]);
        const entries = fs.readdirSync(extractTmp);
        if (entries.length > 0) {
          fs.rmSync(LOCAL_JRE_DIR, { recursive: true, force: true });
          fs.renameSync(path.join(extractTmp, entries[0]), LOCAL_JRE_DIR);
        }
        fs.rmSync(extractTmp, { recursive: true, force: true });
        fs.rmSync(zipPath, { force: true });
      } else {
        const tgzPath = path.join(TOOLS_DIR, 'jre17.tar.gz');
        await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(tgzPath));
        await execFileAsync('tar', [
          '-xzf',
          tgzPath,
          '-C',
          LOCAL_JRE_DIR,
          '--strip-components=1',
        ]);
        fs.rmSync(tgzPath, { force: true });
      }
    }

    // 2. Install Apache JMeter 5.6.3 if missing
    const jarPath = path.join(LOCAL_JMETER_DIR, 'bin', 'ApacheJMeter.jar');
    if (!fs.existsSync(jarPath)) {
      fs.mkdirSync(LOCAL_JMETER_DIR, { recursive: true });
      const url = process.platform === 'win32' ? JMETER_ZIP_URL : JMETER_TGZ_URL;
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok || !res.body) {
        throw new Error(`Failed to download Apache JMeter 5.6.3 (HTTP ${res.status}).`);
      }

      if (process.platform === 'win32') {
        const zipPath = path.join(TOOLS_DIR, 'jmeter-5.6.3.zip');
        await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(zipPath));
        await verifySha512Download(zipPath, url);
        const extractTmp = path.join(TOOLS_DIR, 'jmeter-tmp');
        fs.rmSync(extractTmp, { recursive: true, force: true });
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -Path '${zipPath}' -DestinationPath '${extractTmp}' -Force`,
        ]);
        const entries = fs.readdirSync(extractTmp);
        if (entries.length > 0) {
          fs.rmSync(LOCAL_JMETER_DIR, { recursive: true, force: true });
          fs.renameSync(path.join(extractTmp, entries[0]), LOCAL_JMETER_DIR);
        }
        fs.rmSync(extractTmp, { recursive: true, force: true });
        fs.rmSync(zipPath, { force: true });
      } else {
        const tgzPath = path.join(TOOLS_DIR, 'jmeter-5.6.3.tgz');
        await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(tgzPath));
        await verifySha512Download(tgzPath, url);
        await execFileAsync('tar', [
          '-xzf',
          tgzPath,
          '-C',
          LOCAL_JMETER_DIR,
          '--strip-components=1',
        ]);
        fs.rmSync(tgzPath, { force: true });
      }
    }

    updateSettings({ jmeterHomePath: './tools/apache-jmeter-5.6.3' });
    return getEngineStatus();
  })().finally(() => {
    installPromise = null;
  });

  return installPromise;
}
