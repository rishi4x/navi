export interface NaviConfig {
  geminiApiKey: string;
  geminiModel: string;
  host: string;
  port: number;
  extensionWsUrl: string;
  clientWsUrl: string;
  logLevel: 'off' | 'error' | 'warn' | 'info' | 'debug';
  toolTimeoutMs: number;
}

const DEFAULTS = {
  geminiModel: 'gemini-2.5-flash-native-audio-preview-12-2025',
  host: '127.0.0.1',
  port: 8787,
  logLevel: 'info' as const,
  toolTimeoutMs: 12_000,
};

function normalizeModel(rawModel: string): string {
  const model = rawModel.trim();
  if (model === 'gemini-live-2.5-flash-preview') {
    return 'gemini-2.5-flash-native-audio-preview-12-2025';
  }
  return model;
}

function parsePort(raw: string | undefined): number {
  const parsed = Number(raw ?? DEFAULTS.port);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 65535) {
    return DEFAULTS.port;
  }
  return Math.floor(parsed);
}

function parseLogLevel(raw: string | undefined): NaviConfig['logLevel'] {
  const value = (raw ?? '').toLowerCase();
  switch (value) {
    case 'off':
    case 'error':
    case 'warn':
    case 'info':
    case 'debug':
      return value as NaviConfig['logLevel'];
    default:
      return DEFAULTS.logLevel;
  }
}

export function loadConfig(): NaviConfig {
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const host = (process.env.NAVI_HOST ?? DEFAULTS.host).trim();
  const port = parsePort(process.env.NAVI_PORT);

  const extensionWsUrl = (process.env.NAVI_EXTENSION_WS_URL ?? `ws://${host}:${port}/extension`).trim();
  const clientWsUrl = (process.env.NAVI_CLIENT_WS_URL ?? `ws://${host}:${port}/client`).trim();

  return {
    geminiApiKey,
    geminiModel: normalizeModel(process.env.GEMINI_MODEL ?? DEFAULTS.geminiModel),
    host,
    port,
    extensionWsUrl,
    clientWsUrl,
    logLevel: parseLogLevel(process.env.LOG_LEVEL),
    toolTimeoutMs: DEFAULTS.toolTimeoutMs,
  };
}
