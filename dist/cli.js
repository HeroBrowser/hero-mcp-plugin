#!/usr/bin/env node

// src/config.ts
var PACKAGE_VERSION = "0.1.0";
var DEFAULT_HOST = "127.0.0.1";
var DEFAULT_START_PORT = 9800;
var DEFAULT_PROBE_COUNT = 4;
var DEFAULT_TIMEOUT_MS = 400;
var DEFAULT_REQUEST_TIMEOUT_MS = 60000;
function parsePositiveInt(value, fallback) {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function normalizeEndpointUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.pathname === "" || parsed.pathname === "/") {
    parsed.pathname = "/mcp";
  }
  return parsed.toString();
}
function parseConfig(argv, env = process.env) {
  const config = {
    url: env.HERO_MCP_URL?.trim() || undefined,
    host: env.HERO_MCP_HOST?.trim() || DEFAULT_HOST,
    startPort: parsePositiveInt(env.HERO_MCP_PORT, DEFAULT_START_PORT),
    probeCount: Math.max(1, parsePositiveInt(env.HERO_MCP_PROBE_COUNT, DEFAULT_PROBE_COUNT)),
    timeoutMs: parsePositiveInt(env.HERO_MCP_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    requestTimeoutMs: parsePositiveInt(env.HERO_MCP_REQUEST_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS),
    token: env.HERO_MCP_TOKEN?.trim() || undefined,
    check: false,
    debug: env.HERO_MCP_DEBUG === "1" || env.HERO_MCP_DEBUG === "true",
    help: false,
    version: false
  };
  for (let i = 0;i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--help" || arg === "-h") {
      config.help = true;
    } else if (arg === "--version" || arg === "-v") {
      config.version = true;
    } else if (arg === "--check") {
      config.check = true;
    } else if (arg === "--debug") {
      config.debug = true;
    } else if (arg === "--url" && next) {
      config.url = next.trim();
      i += 1;
    } else if (arg.startsWith("--url=")) {
      config.url = arg.slice("--url=".length).trim();
    } else if (arg === "--host" && next) {
      config.host = next.trim();
      i += 1;
    } else if (arg.startsWith("--host=")) {
      config.host = arg.slice("--host=".length).trim();
    } else if (arg === "--port" && next) {
      config.startPort = parsePositiveInt(next, config.startPort);
      i += 1;
    } else if (arg.startsWith("--port=")) {
      config.startPort = parsePositiveInt(arg.slice("--port=".length), config.startPort);
    } else if (arg === "--probe-count" && next) {
      config.probeCount = Math.max(1, parsePositiveInt(next, config.probeCount));
      i += 1;
    } else if (arg.startsWith("--probe-count=")) {
      config.probeCount = Math.max(1, parsePositiveInt(arg.slice("--probe-count=".length), config.probeCount));
    } else if (arg === "--timeout" && next) {
      config.timeoutMs = parsePositiveInt(next, config.timeoutMs);
      i += 1;
    } else if (arg.startsWith("--timeout=")) {
      config.timeoutMs = parsePositiveInt(arg.slice("--timeout=".length), config.timeoutMs);
    } else if (arg === "--token" && next) {
      config.token = next.trim();
      i += 1;
    } else if (arg.startsWith("--token=")) {
      config.token = arg.slice("--token=".length).trim();
    }
  }
  return config;
}

// src/discovery.ts
var HERO_SERVER_NAME = "Hero Browser";
var SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26"
];
var LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
function buildHeroHeaders(options) {
  const headers = {
    Accept: "application/json"
  };
  if (options.includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.sessionId) {
    headers["Mcp-Session-Id"] = options.sessionId;
  }
  if (options.protocolVersion) {
    headers["MCP-Protocol-Version"] = options.protocolVersion;
  }
  return headers;
}
async function probeEndpoint(url, options) {
  const protocolVersion = options.protocolVersion ?? LATEST_PROTOCOL_VERSION;
  const clientInfo = options.clientInfo ?? {
    name: "hero-mcp-plugin",
    version: "0.1.0"
  };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: buildHeroHeaders({
        token: options.token,
        includeJsonContentType: true
      }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo
        }
      }),
      signal: AbortSignal.timeout(options.timeoutMs)
    });
    if (!response.ok) {
      return null;
    }
    const sessionId = response.headers.get("mcp-session-id");
    if (!sessionId) {
      return null;
    }
    const body = await response.json();
    const serverInfo = body?.result?.serverInfo;
    if (serverInfo?.name !== HERO_SERVER_NAME || !body.result) {
      return null;
    }
    return {
      url,
      sessionId,
      protocolVersion: typeof body.result.protocolVersion === "string" ? body.result.protocolVersion : protocolVersion,
      initializeResult: body.result,
      serverInfo: {
        name: serverInfo.name,
        version: serverInfo.version
      }
    };
  } catch {
    return null;
  }
}
async function closeSession(url, sessionId, options) {
  try {
    await fetch(url, {
      method: "DELETE",
      headers: buildHeroHeaders({
        token: options?.token,
        sessionId
      }),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 500)
    });
  } catch {}
}
function getCandidateUrls(config) {
  if (config.url) {
    return [normalizeEndpointUrl(config.url)];
  }
  const urls = [];
  for (let i = 0;i < config.probeCount; i += 1) {
    urls.push(`http://${config.host}:${config.startPort + i}/mcp`);
  }
  return urls;
}
async function discoverHero(config, initParams) {
  const urls = getCandidateUrls(config);
  const timeoutMs = config.url ? Math.max(config.timeoutMs, 1500) : config.timeoutMs;
  for (const url of urls) {
    const found = await probeEndpoint(url, {
      token: config.token,
      timeoutMs,
      protocolVersion: initParams?.protocolVersion,
      clientInfo: initParams?.clientInfo
    });
    if (found) {
      return found;
    }
  }
  return null;
}

// src/client.ts
class HeroUnreachableError extends Error {
  searchedUrls;
  constructor(searchedUrls) {
    super(`Hero Browser MCP server not found at ${searchedUrls.join(", ")}. ` + "Ensure Hero Browser is running and MCP is enabled in Hero settings.");
    this.name = "HeroUnreachableError";
    this.searchedUrls = searchedUrls;
  }
}

class HeroMcpClient {
  config;
  logger;
  session = null;
  lastInitParams;
  constructor(config, logger = () => {}) {
    this.config = config;
    this.logger = logger;
  }
  getSession() {
    return this.session;
  }
  async connect(initParams) {
    if (initParams) {
      this.lastInitParams = initParams;
    }
    const discovered = await discoverHero(this.config, initParams ?? this.lastInitParams);
    if (!discovered) {
      this.session = null;
      return null;
    }
    this.session = discovered;
    this.logger(`[hero-mcp] connected to ${discovered.url} (session ${discovered.sessionId})`);
    await this.sendNotification("notifications/initialized");
    return discovered;
  }
  async sendRequest(method, params, id) {
    if (!this.session) {
      const connected = await this.connect();
      if (!connected) {
        throw new HeroUnreachableError(getCandidateUrls(this.config));
      }
    }
    try {
      return await this.postRequest(this.session, method, params, id);
    } catch (error) {
      if (error instanceof SessionExpiredOrNetworkError) {
        this.logger(`[hero-mcp] session lost (${error.message}), attempting reconnect...`);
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
  async sendNotification(method, params) {
    if (!this.session) {
      return;
    }
    try {
      await fetch(this.session.url, {
        method: "POST",
        headers: buildHeroHeaders({
          token: this.config.token,
          sessionId: this.session.sessionId,
          protocolVersion: this.session.protocolVersion,
          includeJsonContentType: true
        }),
        body: JSON.stringify({
          jsonrpc: "2.0",
          method,
          ...params !== undefined ? { params } : {}
        }),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs)
      });
    } catch {}
  }
  async disconnect() {
    if (!this.session) {
      return;
    }
    const { url, sessionId } = this.session;
    this.session = null;
    await closeSession(url, sessionId, { token: this.config.token });
  }
  async postRequest(session, method, params, id) {
    let response;
    try {
      response = await fetch(session.url, {
        method: "POST",
        headers: buildHeroHeaders({
          token: this.config.token,
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          includeJsonContentType: true
        }),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method,
          ...params !== undefined ? { params } : {}
        }),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs)
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SessionExpiredOrNetworkError(msg);
    }
    if (response.status === 404) {
      throw new SessionExpiredOrNetworkError("HTTP 404 unknown Mcp-Session-Id");
    }
    const text = await response.text();
    if (!text) {
      throw new Error(`Empty response from Hero MCP server (HTTP ${response.status})`);
    }
    return JSON.parse(text);
  }
}

class SessionExpiredOrNetworkError extends Error {
}

// src/proxy.ts
import * as readline from "node:readline";
var STANDBY_TOOL_NAME = "hero_connect";
var STANDBY_TOOL_DEFINITION = {
  name: STANDBY_TOOL_NAME,
  description: "Attempt to connect or reconnect to Hero Browser MCP server and report connection status.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false
  }
};
function negotiateVersion(requested) {
  if (typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested;
  }
  return LATEST_PROTOCOL_VERSION;
}
function makeError(id, code, message) {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message }
  };
}
function unreachableMessage(config) {
  const urls = getCandidateUrls(config).join(", ");
  return `Could not reach the Hero Browser MCP server (probed: ${urls}).
` + `To fix this:
` + `1. Open Hero Browser and enable "MCP Server" on the dashboard or in the "AI Connector" section of Settings.
` + `2. If Hero is running on a custom port or on Android/iOS, set HERO_MCP_URL (and HERO_MCP_TOKEN on mobile).
` + "3. Call hero_connect again once enabled.";
}

class StdioMcpProxy {
  config;
  client;
  input;
  output;
  logger;
  rl = null;
  stopped = false;
  constructor(options) {
    this.config = options.config;
    this.client = options.client;
    this.input = options.input;
    this.output = options.output;
    this.logger = options.logger ?? (() => {});
  }
  start() {
    if (this.rl) {
      return;
    }
    this.rl = readline.createInterface({
      input: this.input,
      crlfDelay: Infinity
    });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      this.handleLine(trimmed);
    });
    this.rl.on("close", () => {
      this.stop();
    });
  }
  async stop() {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.rl?.close();
    await this.client.disconnect();
  }
  writeMessage(message) {
    if (this.output.writableEnded) {
      return;
    }
    this.output.write(`${JSON.stringify(message)}
`);
  }
  async handleLine(line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.writeMessage(makeError(null, -32700, "Parse error"));
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      this.writeMessage(makeError(null, -32600, "Invalid Request"));
      return;
    }
    const msg = parsed;
    const method = msg.method;
    if (typeof method !== "string") {
      return;
    }
    const isNotification = msg.id === undefined || msg.id === null;
    if (isNotification) {
      if (method !== "notifications/initialized") {
        await this.client.sendNotification(method, msg.params);
      }
      return;
    }
    const id = msg.id;
    try {
      await this.dispatchRequest(id, method, msg.params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger(`[hero-mcp] unexpected error on ${method}: ${message}`);
      this.writeMessage(makeError(id, -32603, message));
    }
  }
  async dispatchRequest(id, method, params) {
    if (method === "initialize") {
      await this.handleInitialize(id, params);
      return;
    }
    if (method === "ping") {
      this.writeMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      await this.handleToolsList(id, params);
      return;
    }
    if (method === "tools/call") {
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
  async handleInitialize(id, params) {
    const requestedVersion = typeof params?.protocolVersion === "string" ? params.protocolVersion : undefined;
    const rawClientInfo = params?.clientInfo;
    const clientInfo = rawClientInfo && typeof rawClientInfo.name === "string" ? {
      name: rawClientInfo.name,
      version: typeof rawClientInfo.version === "string" ? rawClientInfo.version : "0.0.0"
    } : undefined;
    const session = await this.client.connect({
      protocolVersion: requestedVersion,
      clientInfo
    });
    if (session) {
      const initResult = { ...session.initializeResult };
      const existingCaps = initResult.capabilities ?? {};
      const existingToolsCap = existingCaps.tools ?? {};
      initResult.capabilities = {
        ...existingCaps,
        tools: {
          ...existingToolsCap,
          listChanged: true
        }
      };
      this.writeMessage({
        jsonrpc: "2.0",
        id,
        result: initResult
      });
      return;
    }
    this.logger(`[hero-mcp] Hero not found at startup (${getCandidateUrls(this.config).join(", ")}); entering standby mode`);
    this.writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiateVersion(requestedVersion),
        capabilities: {
          tools: { listChanged: true }
        },
        serverInfo: {
          name: "Hero Browser (standby)",
          version: PACKAGE_VERSION
        },
        instructions: unreachableMessage(this.config)
      }
    });
  }
  async handleToolsList(id, params) {
    try {
      const response = await this.client.sendRequest("tools/list", params, id);
      this.writeMessage({ ...response, id });
    } catch (err) {
      if (err instanceof HeroUnreachableError) {
        this.writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            tools: [STANDBY_TOOL_DEFINITION]
          }
        });
        return;
      }
      throw err;
    }
  }
  async handleToolsCall(id, params) {
    const toolName = params?.name;
    if (toolName === STANDBY_TOOL_NAME) {
      const session = await this.client.connect();
      if (!session) {
        this.writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: unreachableMessage(this.config) }]
          }
        });
        return;
      }
      this.writeMessage({
        jsonrpc: "2.0",
        method: "notifications/tools/list_changed"
      });
      this.writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: `Connected to ${session.serverInfo.name} (${session.serverInfo.version ?? "unknown"}) at ${session.url}. Tool list updated.`
            }
          ]
        }
      });
      return;
    }
    try {
      const response = await this.client.sendRequest("tools/call", params, id);
      this.writeMessage({ ...response, id });
    } catch (err) {
      if (err instanceof HeroUnreachableError) {
        this.writeMessage({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: unreachableMessage(this.config) }]
          }
        });
        return;
      }
      throw err;
    }
  }
}

// src/cli.ts
var HELP_TEXT = `hero-mcp v${PACKAGE_VERSION}
MCP stdio-to-HTTP proxy for Hero Browser.

Usage:
  hero-mcp [options]

Options:
  --url <url>           Explicit Hero MCP endpoint (env: HERO_MCP_URL)
  --host <host>         Host to probe (default: 127.0.0.1, env: HERO_MCP_HOST)
  --port <port>         Starting port to probe (default: 9800, env: HERO_MCP_PORT)
  --probe-count <n>     Number of consecutive ports to probe (default: 4, env: HERO_MCP_PROBE_COUNT)
  --timeout <ms>        Per-port probe timeout in ms (default: 400, env: HERO_MCP_TIMEOUT_MS)
  --token <token>       Bearer token for mobile Hero (env: HERO_MCP_TOKEN)
  --check               Probe for Hero Browser MCP and exit (0 = found, 1 = not found)
  --debug               Log diagnostic messages to stderr (env: HERO_MCP_DEBUG=1)
  -v, --version         Print version and exit
  -h, --help            Print this help message and exit
`;
async function main() {
  const config = parseConfig(process.argv.slice(2), process.env);
  if (config.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (config.version) {
    process.stdout.write(`${PACKAGE_VERSION}
`);
    return;
  }
  if (config.check) {
    const candidates = getCandidateUrls(config);
    const found = await discoverHero(config);
    if (!found) {
      process.stderr.write(`Hero Browser MCP not found (probed: ${candidates.join(", ")}).
`);
      process.exitCode = 1;
      return;
    }
    await closeSession(found.url, found.sessionId, { token: config.token });
    process.stdout.write(`Hero Browser MCP available at ${found.url} (version ${found.serverInfo.version ?? "unknown"})
`);
    return;
  }
  const logger = config.debug ? (msg) => process.stderr.write(`${msg}
`) : () => {};
  const client = new HeroMcpClient(config, logger);
  const proxy = new StdioMcpProxy({
    config,
    client,
    input: process.stdin,
    output: process.stdout,
    logger
  });
  const shutdown = async () => {
    await proxy.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  proxy.start();
}
main();
