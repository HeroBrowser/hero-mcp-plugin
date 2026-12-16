import { normalizeEndpointUrl, type ProxyConfig } from './config.js';

export const HERO_SERVER_NAME = 'Hero Browser';
export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export interface ClientInfo {
  name: string;
  version: string;
}

export interface DiscoveredHero {
  url: string;
  sessionId: string;
  protocolVersion: string;
  initializeResult: Record<string, unknown>;
  serverInfo: {
    name: string;
    version?: string;
  };
}

export interface ProbeOptions {
  token?: string;
  timeoutMs: number;
  clientInfo?: ClientInfo;
  protocolVersion?: string;
}

interface JsonRpcInitializeResponse {
  result?: {
    protocolVersion?: string;
    serverInfo?: {
      name?: string;
      version?: string;
    };
    [key: string]: unknown;
  };
}

/**
 * Builds request headers for Hero MCP HTTP requests.
 * Never sets `Origin` because Hero rejects requests with an `Origin` header (403).
 */
export function buildHeroHeaders(options: {
  token?: string;
  sessionId?: string;
  protocolVersion?: string;
  includeJsonContentType?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.sessionId) {
    headers['Mcp-Session-Id'] = options.sessionId;
  }
  if (options.protocolVersion) {
    headers['MCP-Protocol-Version'] = options.protocolVersion;
  }
  return headers;
}

/**
 * Probes a single `/mcp` endpoint with `initialize` and verifies `serverInfo.name === "Hero Browser"`.
 */
export async function probeEndpoint(
  url: string,
  options: ProbeOptions,
): Promise<DiscoveredHero | null> {
  const protocolVersion = options.protocolVersion ?? LATEST_PROTOCOL_VERSION;
  const clientInfo = options.clientInfo ?? {
    name: 'hero-mcp-plugin',
    version: '0.1.0',
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: buildHeroHeaders({
        token: options.token,
        includeJsonContentType: true,
      }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo,
        },
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });

    if (!response.ok) {
      return null;
    }

    const sessionId = response.headers.get('mcp-session-id');
    if (!sessionId) {
      return null;
    }

    const body = (await response.json()) as JsonRpcInitializeResponse;
    const serverInfo = body?.result?.serverInfo;
    if (serverInfo?.name !== HERO_SERVER_NAME || !body.result) {
      return null;
    }

    return {
      url,
      sessionId,
      protocolVersion:
        typeof body.result.protocolVersion === 'string'
          ? body.result.protocolVersion
          : protocolVersion,
      initializeResult: body.result,
      serverInfo: {
        name: serverInfo.name,
        version: serverInfo.version,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Best-effort `DELETE /mcp` to close a Hero MCP session cleanly.
 */
export async function closeSession(
  url: string,
  sessionId: string,
  options?: { token?: string; timeoutMs?: number },
): Promise<void> {
  try {
    await fetch(url, {
      method: 'DELETE',
      headers: buildHeroHeaders({
        token: options?.token,
        sessionId,
      }),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 500),
    });
  } catch {
    // Best-effort cleanup on shutdown.
  }
}

/**
 * Returns the candidate URLs that `discoverHero` will probe for a given config.
 */
export function getCandidateUrls(config: ProxyConfig): string[] {
  if (config.url) {
    return [normalizeEndpointUrl(config.url)];
  }
  const urls: string[] = [];
  for (let i = 0; i < config.probeCount; i += 1) {
    urls.push(`http://${config.host}:${config.startPort + i}/mcp`);
  }
  return urls;
}

/**
 * Discovers a running Hero Browser MCP server by probing the configured URL or `startPort..startPort+probeCount-1`.
 */
export async function discoverHero(
  config: ProxyConfig,
  initParams?: { protocolVersion?: string; clientInfo?: ClientInfo },
): Promise<DiscoveredHero | null> {
  const urls = getCandidateUrls(config);
  const timeoutMs = config.url
    ? Math.max(config.timeoutMs, 1500)
    : config.timeoutMs;

  for (const url of urls) {
    const found = await probeEndpoint(url, {
      token: config.token,
      timeoutMs,
      protocolVersion: initParams?.protocolVersion,
      clientInfo: initParams?.clientInfo,
    });
    if (found) {
      return found;
    }
  }

  return null;
}
