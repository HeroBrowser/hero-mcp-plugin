export const PACKAGE_VERSION = '1.0.1';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_START_PORT = 9800;
export const DEFAULT_PROBE_COUNT = 4;
export const DEFAULT_TIMEOUT_MS = 400;
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

export interface ProxyConfig {
  url?: string;
  host: string;
  startPort: number;
  probeCount: number;
  timeoutMs: number;
  requestTimeoutMs: number;
  token?: string;
  check: boolean;
  debug: boolean;
  help: boolean;
  version: boolean;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Normalizes a Hero MCP endpoint URL so bare host/origin URLs resolve to `/mcp`.
 */
export function normalizeEndpointUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/mcp';
  }
  return parsed.toString();
}

/**
 * Parses CLI flags and environment variables into a `ProxyConfig`.
 */
export function parseConfig(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): ProxyConfig {
  const config: ProxyConfig = {
    url: env.HERO_MCP_URL?.trim() || undefined,
    host: env.HERO_MCP_HOST?.trim() || DEFAULT_HOST,
    startPort: parsePositiveInt(env.HERO_MCP_PORT, DEFAULT_START_PORT),
    probeCount: Math.max(
      1,
      parsePositiveInt(env.HERO_MCP_PROBE_COUNT, DEFAULT_PROBE_COUNT),
    ),
    timeoutMs: parsePositiveInt(env.HERO_MCP_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    requestTimeoutMs: parsePositiveInt(
      env.HERO_MCP_REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
    ),
    token: env.HERO_MCP_TOKEN?.trim() || undefined,
    check: false,
    debug: env.HERO_MCP_DEBUG === '1' || env.HERO_MCP_DEBUG === 'true',
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];

    if (arg === '--help' || arg === '-h') {
      config.help = true;
    } else if (arg === '--version' || arg === '-v') {
      config.version = true;
    } else if (arg === '--check') {
      config.check = true;
    } else if (arg === '--debug') {
      config.debug = true;
    } else if (arg === '--url' && next) {
      config.url = next.trim();
      i += 1;
    } else if (arg.startsWith('--url=')) {
      config.url = arg.slice('--url='.length).trim();
    } else if (arg === '--host' && next) {
      config.host = next.trim();
      i += 1;
    } else if (arg.startsWith('--host=')) {
      config.host = arg.slice('--host='.length).trim();
    } else if (arg === '--port' && next) {
      config.startPort = parsePositiveInt(next, config.startPort);
      i += 1;
    } else if (arg.startsWith('--port=')) {
      config.startPort = parsePositiveInt(
        arg.slice('--port='.length),
        config.startPort,
      );
    } else if (arg === '--probe-count' && next) {
      config.probeCount = Math.max(
        1,
        parsePositiveInt(next, config.probeCount),
      );
      i += 1;
    } else if (arg.startsWith('--probe-count=')) {
      config.probeCount = Math.max(
        1,
        parsePositiveInt(arg.slice('--probe-count='.length), config.probeCount),
      );
    } else if (arg === '--timeout' && next) {
      config.timeoutMs = parsePositiveInt(next, config.timeoutMs);
      i += 1;
    } else if (arg.startsWith('--timeout=')) {
      config.timeoutMs = parsePositiveInt(
        arg.slice('--timeout='.length),
        config.timeoutMs,
      );
    } else if (arg === '--token' && next) {
      config.token = next.trim();
      i += 1;
    } else if (arg.startsWith('--token=')) {
      config.token = arg.slice('--token='.length).trim();
    }
  }

  return config;
}
