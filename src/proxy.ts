import * as readline from 'node:readline';
import { type Readable, type Writable } from 'node:stream';

import {
  HeroMcpClient,
  HeroUnreachableError,
  type JsonRpcResponse,
} from './client.js';
import { PACKAGE_VERSION, type ProxyConfig } from './config.js';
import {
  getCandidateUrls,
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './discovery.js';

const STANDBY_TOOL_NAME = 'hero_connect';

const STANDBY_TOOL_DEFINITION = {
  name: STANDBY_TOOL_NAME,
  description:
    'Attempt to connect or reconnect to Hero Browser MCP server and report connection status.',
  inputSchema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function negotiateVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return LATEST_PROTOCOL_VERSION;
}

function makeError(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

function unreachableMessage(config: ProxyConfig): string {
  const urls = getCandidateUrls(config).join(', ');
  return (
    `Could not reach the Hero Browser MCP server (probed: ${urls}).\n` +
    'To fix this:\n' +
    '1. Open Hero Browser and enable "MCP Server" on the dashboard or in the "AI Connector" section of Settings.\n' +
    '2. If Hero is running on a custom port or on Android/iOS, set HERO_MCP_URL (and HERO_MCP_TOKEN on mobile).\n' +
    '3. Call hero_connect again once enabled.'
  );
}

/**
 * Newline-delimited JSON-RPC 2.0 stdio MCP server that proxies requests to `HeroMcpClient`.
 */
export class StdioMcpProxy {
  private readonly config: ProxyConfig;
  private readonly client: HeroMcpClient;
  private readonly input: Readable;
  private readonly output: Writable;
  private readonly logger: (msg: string) => void;
  private rl: readline.Interface | null = null;
  private stopped = false;

  constructor(options: {
    config: ProxyConfig;
    client: HeroMcpClient;
    input: Readable;
    output: Writable;
    logger?: (msg: string) => void;
  }) {
    this.config = options.config;
    this.client = options.client;
    this.input = options.input;
    this.output = options.output;
    this.logger = options.logger ?? (() => {});
  }

  /**
   * Starts reading JSON-RPC lines from `input` until EOF or `stop()`.
   */
  start(): void {
    if (this.rl) {
      return;
    }
    this.rl = readline.createInterface({
      input: this.input,
      crlfDelay: Infinity,
    });

    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      void this.handleLine(trimmed);
    });

    this.rl.on('close', () => {
      void this.stop();
    });
  }

  /**
   * Stops the proxy and cleanly closes any active Hero MCP session.
   */
  async stop(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.rl?.close();
    await this.client.disconnect();
  }

  private writeMessage(message: Record<string, unknown> | JsonRpcResponse): void {
    if (this.output.writableEnded) {
      return;
    }
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  private async handleLine(line: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.writeMessage(makeError(null, -32700, 'Parse error'));
      return;
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      this.writeMessage(makeError(null, -32600, 'Invalid Request'));
      return;
    }

    const msg = parsed as JsonRpcMessage;
    const method = msg.method;
    if (typeof method !== 'string') {
      return;
    }

    // Notifications have no `id` (or `id === undefined`) and expect no reply.
    const isNotification = msg.id === undefined || msg.id === null;
    if (isNotification) {
      if (method !== 'notifications/initialized') {
        await this.client.sendNotification(method, msg.params);
      }
      return;
    }

    const id = msg.id!;
    try {
      await this.dispatchRequest(id, method, msg.params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger(`[hero-mcp] unexpected error on ${method}: ${message}`);
      this.writeMessage(makeError(id, -32603, message));
    }
  }

  private async dispatchRequest(
    id: string | number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<void> {
    if (method === 'initialize') {
      await this.handleInitialize(id, params);
      return;
    }

    if (method === 'ping') {
      this.writeMessage({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      await this.handleToolsList(id, params);
      return;
    }

    if (method === 'tools/call') {
      await this.handleToolsCall(id, params);
      return;
    }

    try {
      const response = await this.client.sendRequest(method, params, id);
      this.writeMessage({ ...response, id });
    } catch (err) {
      if (err instanceof HeroUnreachableError) {
        this.writeMessage(makeError(id, -32601, `Method not found: ${method}`));
        return;
      }
      throw err;
    }
  }

  private async handleInitialize(
    id: string | number,
    params?: Record<string, unknown>,
  ): Promise<void> {
    const requestedVersion =
      typeof params?.protocolVersion === 'string'
        ? params.protocolVersion
        : undefined;
    const rawClientInfo = params?.clientInfo as
      | { name?: unknown; version?: unknown }
      | undefined;
    const clientInfo =
      rawClientInfo && typeof rawClientInfo.name === 'string'
        ? {
            name: rawClientInfo.name,
            version:
              typeof rawClientInfo.version === 'string'
                ? rawClientInfo.version
                : '0.0.0',
          }
        : undefined;

    const session = await this.client.connect({
      protocolVersion: requestedVersion,
      clientInfo,
    });

    if (session) {
      const initResult = { ...session.initializeResult };
      const existingCaps =
        (initResult.capabilities as Record<string, unknown> | undefined) ?? {};
      const existingToolsCap =
        (existingCaps.tools as Record<string, unknown> | undefined) ?? {};
      initResult.capabilities = {
        ...existingCaps,
        tools: {
          ...existingToolsCap,
          listChanged: true,
        },
      };
      this.writeMessage({
        jsonrpc: '2.0',
        id,
        result: initResult,
      });
      return;
    }

    this.logger(
      `[hero-mcp] Hero not found at startup (${getCandidateUrls(this.config).join(', ')}); entering standby mode`,
    );
    this.writeMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: negotiateVersion(requestedVersion),
        capabilities: {
          tools: { listChanged: true },
        },
        serverInfo: {
          name: 'Hero Browser (standby)',
          version: PACKAGE_VERSION,
        },
        instructions: unreachableMessage(this.config),
      },
    });
  }

  private async handleToolsList(
    id: string | number,
    params?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const response = await this.client.sendRequest('tools/list', params, id);
      this.writeMessage({ ...response, id });
    } catch (err) {
      if (err instanceof HeroUnreachableError) {
        this.writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            tools: [STANDBY_TOOL_DEFINITION],
          },
        });
        return;
      }
      throw err;
    }
  }

  private async handleToolsCall(
    id: string | number,
    params?: Record<string, unknown>,
  ): Promise<void> {
    const toolName = params?.name;
    if (toolName === STANDBY_TOOL_NAME) {
      const session = await this.client.connect();
      if (!session) {
        this.writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: unreachableMessage(this.config) }],
          },
        });
        return;
      }

      this.writeMessage({
        jsonrpc: '2.0',
        method: 'notifications/tools/list_changed',
      });
      this.writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: `Connected to ${session.serverInfo.name} (${session.serverInfo.version ?? 'unknown'}) at ${session.url}. Tool list updated.`,
            },
          ],
        },
      });
      return;
    }

    try {
      const response = await this.client.sendRequest('tools/call', params, id);
      this.writeMessage({ ...response, id });
    } catch (err) {
      if (err instanceof HeroUnreachableError) {
        this.writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: unreachableMessage(this.config) }],
          },
        });
        return;
      }
      throw err;
    }
  }
}
