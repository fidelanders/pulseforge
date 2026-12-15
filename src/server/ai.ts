import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiNarrative, ReportModel, RunRecord } from '../shared/types.ts';

export const AI_PROMPT_VERSION = 'v1.3';

export interface RedactedAiPayload {
  promptVersion: string;
  scenario: {
    name: string;
    type: string;
    method: string;
    targetHost: string;
    users: number;
    durationSeconds: number;
    targetRps: number | null;
    slos: {
      p95MaxMs: number;
      p99MaxMs: number;
      errorRateMaxPct: number;
      useDefaults: boolean;
    };
  };
  verdict: string;
  verdictSummary: string;
  headline: ReportModel['headline'];
  findings: Array<{
    ruleName: string;
    severity: string;
    title: string;
    explanation: string;
    evidence: Record<string, string | number | boolean | null>;
  }>;
  errorBreakdown: Array<{
    code: string;
    type: string;
    count: number;
  }>;
  baselineComparison: ReportModel['baselineComparison'];
}

export function buildRedactedAiPayload(run: RunRecord, report: ReportModel): RedactedAiPayload {
  let targetHost = 'unknown';
  try {
    targetHost = new URL(run.targetUrl).host;
  } catch {
    targetHost = 'redacted-host';
  }

  return {
    promptVersion: AI_PROMPT_VERSION,
    scenario: {
      name: run.scenarioName,
      type: run.scenarioType,
      method: run.scenarioSnapshot.method,
      targetHost,
      users: run.scenarioSnapshot.users,
      durationSeconds: run.scenarioSnapshot.durationSeconds,
      targetRps: run.scenarioSnapshot.targetRps,
      slos: run.scenarioSnapshot.slos,
    },
    verdict: report.verdict,
    verdictSummary: report.verdictSummary,
    headline: report.headline,
    findings: report.findings.map((f) => ({
      ruleName: f.ruleName,
      severity: f.severity,
      title: f.title,
      explanation: f.explanation,
      evidence: f.evidence,
    })),
    errorBreakdown: report.errorBreakdown.map((e) => ({
      code: e.code,
      type: e.type,
      count: e.count,
    })),
    baselineComparison: report.baselineComparison,
  };
}

export class AiServiceError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.statusCode = statusCode;
  }
}

function stripJsonCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseGeminiError(err: unknown): { statusCode: number; message: string; transient: boolean } {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown Gemini API error');
  let apiCode = 0;
  let apiStatus = '';
  let apiMessage = rawMessage;

  const statusOnErr =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  if (Number.isFinite(statusOnErr) && statusOnErr > 0) {
    apiCode = statusOnErr;
  }

  try {
    const parsed = JSON.parse(rawMessage) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error) {
      if (parsed.error.code) apiCode = parsed.error.code;
      if (parsed.error.status) apiStatus = parsed.error.status;
      if (parsed.error.message) apiMessage = parsed.error.message;
    }
  } catch {
    // Keep raw message if not JSON-wrapped
  }

  const transient =
    apiCode === 503 ||
    apiCode === 429 ||
    apiCode === 500 ||
    apiStatus === 'UNAVAILABLE' ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    /503|UNAVAILABLE|high demand|ECONNRESET|ETIMEDOUT|fetch failed/i.test(rawMessage);

  if (apiCode === 400 || apiCode === 403 || apiStatus === 'PERMISSION_DENIED') {
    return {
      statusCode: apiCode || 400,
      message: `Gemini API key check failed (${apiStatus || apiCode}): ${apiMessage}. Verify your GEMINI_API_KEY in Settings > Secrets.`,
      transient: false,
    };
  }

  if (apiCode === 503 || apiStatus === 'UNAVAILABLE') {
    return {
      statusCode: 503,
      message: `Gemini model temporarily busy (503 UNAVAILABLE): ${apiMessage}`,
      transient: true,
    };
  }

  if (apiCode === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    return {
      statusCode: 429,
      message: `Gemini rate limit reached (429): ${apiMessage}`,
      transient: true,
    };
  }

  return {
    statusCode: apiCode >= 400 && apiCode < 600 ? apiCode : 502,
    message: apiMessage,
    transient,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export async function generateAiNarrative(
  run: RunRecord,
  report: ReportModel,
  primaryModel: string,
): Promise<AiNarrative> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'GEMINI_API_KEY is not configured in the server environment. Add it in Settings > Secrets to generate AI insights.',
      400,
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const payload = buildRedactedAiPayload(run, report);
  const promptText = [
    'Analyze the following deterministic performance test summary and findings.',
    JSON.stringify(payload, null, 2),
  ].join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      plainLanguageVerdict: {
        type: Type.STRING,
        description:
          'A crisp 2-3 sentence plain-language explanation of what the test proved and what the verdict means for users.',
      },
      prioritizedNextSteps: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '3 to 4 prioritized, concrete engineering actions grounded in the findings.',
      },
      suggestedFollowUpTests: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2 to 3 specific follow-up load, stress, soak, or spike scenarios to run next.',
      },
    },
    required: ['plainLanguageVerdict', 'prioritizedNextSteps', 'suggestedFollowUpTests'],
  };

  // Primary model with retries + fallback to standard flash-lite tier on transient 503 demand spikes
  // The primary model comes from Settings (aiModel); the fallback tier is fixed.
  const attempts: Array<{ model: string; useLowThinking: boolean; backoffMs: number }> = [
    { model: primaryModel, useLowThinking: true, backoffMs: 0 },
    { model: primaryModel, useLowThinking: true, backoffMs: 800 },
    { model: FALLBACK_MODEL, useLowThinking: false, backoffMs: 1200 },
  ];

  let lastParsedErr: { statusCode: number; message: string; transient: boolean } | null = null;

  for (const attempt of attempts) {
    if (attempt.backoffMs > 0) {
      await sleep(attempt.backoffMs);
    }
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: promptText,
        config: {
          systemInstruction:
            'You are a senior performance engineer writing a clear briefing for both engineering and non-technical stakeholders. Strictly ground every statement in the provided deterministic findings and headline metrics. Never invent metrics, never contradict the deterministic verdict, and keep recommendations concrete and actionable.',
          responseMimeType: 'application/json',
          responseSchema,
          ...(attempt.useLowThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const cleaned = stripJsonCodeFences(response.text ?? '');
      if (!cleaned) {
        lastParsedErr = {
          statusCode: 502,
          message: 'Gemini returned an empty response.',
          transient: true,
        };
        continue;
      }

      const parsed = JSON.parse(cleaned) as {
        plainLanguageVerdict?: string;
        prioritizedNextSteps?: string[];
        suggestedFollowUpTests?: string[];
      };

      if (!parsed.plainLanguageVerdict) {
        lastParsedErr = {
          statusCode: 502,
          message: 'Gemini response missed plainLanguageVerdict.',
          transient: true,
        };
        continue;
      }

      return {
        provider: 'Google Gemini',
        model: attempt.model,
        promptVersion: AI_PROMPT_VERSION,
        generatedAt: new Date().toISOString(),
        plainLanguageVerdict: parsed.plainLanguageVerdict,
        prioritizedNextSteps: parsed.prioritizedNextSteps ?? [],
        suggestedFollowUpTests: parsed.suggestedFollowUpTests ?? [],
      };
    } catch (err) {
      lastParsedErr = parseGeminiError(err);
      if (!lastParsedErr.transient) {
        throw new AiServiceError(lastParsedErr.message, lastParsedErr.statusCode);
      }
    }
  }

  throw new AiServiceError(
    lastParsedErr?.message ?? 'Failed to generate AI brief after retries.',
    lastParsedErr?.statusCode ?? 503,
  );
}
