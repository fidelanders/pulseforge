// Validates a settings update before it is stored (Phase 0, review section 3.4).
// Unknown keys are rejected, values are range-checked, and the JMeter path is
// limited in length and characters. The server still checks that the JMeter
// jar exists before it runs anything.

export const SETTINGS_KEYS = [
  'defaultP95MaxMs',
  'defaultP99MaxMs',
  'defaultErrorRateMaxPct',
  'maxAllowedRps',
  'maxAllowedUsers',
  'jmeterHomePath',
  'aiEnabled',
  'aiModel',
  'allowedTargetHosts',
] as const;

const NUMERIC_RANGES: Record<string, [number, number]> = {
  defaultP95MaxMs: [1, 600000],
  defaultP99MaxMs: [1, 600000],
  defaultErrorRateMaxPct: [0, 100],
  maxAllowedRps: [1, 100000],
  maxAllowedUsers: [1, 10000],
};

const HOST_PATTERN = /^[a-z0-9.:-]{1,253}$/i;
const MODEL_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;

export type SettingsCheck =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: string[] };

export function sanitizeSettingsPatch(input: unknown): SettingsCheck {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['Settings must be a JSON object.'] };
  }

  const errors: string[] = [];
  const value: Record<string, unknown> = {};
  const allowed = new Set<string>(SETTINGS_KEYS);

  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!allowed.has(key)) {
      errors.push(`Unknown setting "${key}".`);
      continue;
    }

    if (key in NUMERIC_RANGES) {
      const [min, max] = NUMERIC_RANGES[key];
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
        errors.push(`${key} must be a number between ${min} and ${max}.`);
        continue;
      }
      value[key] = raw;
    } else if (key === 'jmeterHomePath') {
      if (typeof raw !== 'string' || raw.length > 500 || /[\0\r\n]/.test(raw)) {
        errors.push('jmeterHomePath must be a single-line path of at most 500 characters.');
        continue;
      }
      value[key] = raw.trim();
    } else if (key === 'aiEnabled') {
      if (typeof raw !== 'boolean') {
        errors.push('aiEnabled must be true or false.');
        continue;
      }
      value[key] = raw;
    } else if (key === 'aiModel') {
      if (typeof raw !== 'string' || !MODEL_PATTERN.test(raw)) {
        errors.push('aiModel may contain only letters, digits, dots, underscores, and hyphens (3 to 64 characters).');
        continue;
      }
      value[key] = raw;
    } else if (key === 'allowedTargetHosts') {
      if (!Array.isArray(raw) || raw.length > 50) {
        errors.push('allowedTargetHosts must be a list of at most 50 host names.');
        continue;
      }
      const hosts: string[] = [];
      let badHost = false;
      for (const entry of raw) {
        if (typeof entry !== 'string' || !HOST_PATTERN.test(entry.trim())) {
          badHost = true;
          break;
        }
        hosts.push(entry.trim().toLowerCase());
      }
      if (badHost) {
        errors.push('Each allowed target host must be a host name or IP address without a scheme or path.');
        continue;
      }
      value[key] = [...new Set(hosts)];
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
