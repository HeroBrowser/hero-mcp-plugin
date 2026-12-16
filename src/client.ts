import { type ProxyConfig } from './config.js';
import {
  buildHeroHeaders,
  type ClientInfo,
  closeSession,
  type DiscoveredHero,
  discoverHero,
  getCandidateUrls,
} from './discovery.js';

export class HeroUnreachableError extends Error {
  readonly searchedUrls: string[];

  constructor(searchedUrls: string[]) {
    super(
      `Hero Browser MCP server not found at ${searchedUrls.join(', ')}. ` +
        'Ensure Hero Browser is running and MCP is enabled in Hero settings.',
    );
    this.name = 'HeroUnreachableError';
    this.searchedUrls = searchedUrls;
  }
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

/**
 * Manages the HTTP MCP session with Hero Browser, including transparent reconnection on 404 or restart.
 */
export class HeroMcpClient {
  private readonly config: ProxyConfig;
  private readonly logger: (msg: string) => void;
  private session: DiscoveredHero | null = null;
  private lastInitParams?: {
    protocolVersion?: string;
    clientInfo?: ClientInfo;
  };

  constructor(config: ProxyConfig, logger: (msg: string) => void = () => {}) {
    this.config = config;
    this.logger = logger;
  }

  getSession(): DiscoveredHero | null {
    return this.session;
  }

  /**
   * Discovers Hero Browser and establishes a new MCP session.
   */
  async connect(initParams?: {
    protocolVersion?: string;
    clientInfo?: ClientInfo;
  }): Promise<DiscoveredHero | null> {
    if (initParams) {
      this.lastInitParams = initParams;
    }

    const discovered = await discoverHero(
      this.config,
      initParams ?? this.lastInitParams,
    );
    if (!discovered) {
      this.session = null;
      return null;
    }

    this.session = discovered;
    this.logger(
      `[hero-mcp] connected to ${discovered.url} (session ${discovered.sessionId})`,
    );

    // Complete the MCP handshake on the Hero side.
    await this.sendNotification('notifications/initialized');
    return discovered;
  }

  /**
   * Sends a JSON-RPC request to Hero, auto-connecting if needed and retrying once on session eviction (404) or network drop.
   */
  async sendRequest(
    method: string,
    params: Record<string, unknown> | undefined,
    id: string | number,
  ): Promise<JsonRpcResponse> {
    if (!this.session) {
      const connected = await this.connect();
      if (!connected) {
        throw new HeroUnreachableError(getCandidateUrls(this.config));
      }
    }

    try {
      return await this.postRequest(this.session!, method, params, id);
    } catch (error) {
      if (error instanceof SessionExpiredOrNetworkError) {
        this.logger(
          `[hero-mcp] session lost (${error.message}), attempting reconnect...`,
        );
        this.session = null;
        const reconnected = await this.connect();
        if (!reconnected) {
          throw new HeroUnreachableError(getCandidateUrls(this.config));
        }
        return await this.postRequest(reconnected, method, params, id);
      }
      throw error;
    }
  }

  /**
   * Forwards a JSON-RPC notification to Hero if a session is active.
   */
  async sendNotification(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.session) {
      return;
    }
    try {
      await fetch(this.session.url, {
        method: 'POST',
        headers: buildHeroHeaders({
          token: this.config.token,
          sessionId: this.session.sessionId,
          protocolVersion: this.session.protocolVersion,
          includeJsonContentType: true,
        }),
        body: JSON.stringify({
          jsonrpc: '2.0',
          method,
          ...(params !== undefined ? { params } : {}),
        }),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      });
    } catch {
      // Notifications are best-effort.
    }
  }

  /**
   * Closes the active Hero MCP session if one exists.
   */
  async disconnect(): Promise<void> {
    if (!this.session) {
      return;
    }
    const { url, sessionId } = this.session;
    this.session = null;
    await closeSession(url, sessionId, { token: this.config.token });
  }

  private async postRequest(
    session: DiscoveredHero,
    method: string,
    params: Record<string, unknown> | undefined,
    id: string | number,
  ): Promise<JsonRpcResponse> {
    let response: Response;
    try {
      response = await fetch(session.url, {
        method: 'POST',
        headers: buildHeroHeaders({
          token: this.config.token,
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          includeJsonContentType: true,
        }),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method,
          ...(params !== undefined ? { params } : {}),
        }),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SessionExpiredOrNetworkError(msg);
    }

    if (response.status === 404) {
      throw new SessionExpiredOrNetworkError('HTTP 404 unknown Mcp-Session-Id');
    }

    const text = await response.text();
    if (!text) {
      throw new Error(
        `Empty response from Hero MCP server (HTTP ${response.status})`,
      );
    }

    return JSON.parse(text) as JsonRpcResponse;
  }
}

class SessionExpiredOrNetworkError extends Error {}
