<p align="center">
  <img src="assets/hero-logo.svg" alt="Hero Browser logo" width="128" height="128">
</p>

# hero-mcp-plugin

MCP stdio-to-HTTP proxy and Claude Code plugin for **Hero Browser**.

Hero Browser includes a built-in Streamable HTTP MCP server (`http://127.0.0.1:9800/mcp` by default on desktop). `hero-mcp-plugin` bridges coding agents that speak stdio MCP (or benefit from automatic port discovery and session recovery) directly to Hero Browser:

- **Automatic port probing**: Probes `9800`, `9801`, `9802`, `9803` on `127.0.0.1` (400 ms timeout per port) and verifies `serverInfo.name === "Hero Browser"`.
- **Transparent session recovery**: Automatically re-initializes if Hero restarts or evicts an idle session (`HTTP 404`).
- **Standby mode**: Starts cleanly even if Hero isn't open yet, exposing `hero_connect` and emitting `notifications/tools/list_changed` once connected.
- **Mobile support**: Supports `HERO_MCP_URL` + `HERO_MCP_TOKEN` (`Authorization: Bearer <token>`) for Hero on Android/iOS.

## Prerequisites

1. **Node.js >= 20**
2. **Enable MCP in Hero Browser**: Open Hero's MCP / AI Connector dashboard and turn on **Allow AI Agents**.

## Build

```bash
bun install
bun run build
```

Run tests:

```bash
bun test
```

Verify Hero is reachable:

```bash
node dist/cli.js --check
```

## Setup in Coding Agents

### Claude Code (Marketplace & Plugin)

Install via the Claude Code plugin marketplace:

```bash
/plugin marketplace add <owner>/hero-mcp-plugin
/plugin install hero-mcp@hero
```

(`dist/` is prebuilt and tracked in Git so marketplace installs work without running a build step; run `bun run build` after editing `src/`.)

For local development or direct MCP registration:

```bash
claude --plugin-dir /path/to/hero-mcp-plugin
# or:
claude mcp add hero -- node /path/to/hero-mcp-plugin/dist/cli.js
```

### Codex

Add as a local/git plugin marketplace or via `/plugins` inside Codex:

```bash
codex plugin marketplace add /path/to/hero-mcp-plugin
```

Or register the MCP server directly:

```bash
codex mcp add hero -- node /path/to/hero-mcp-plugin/dist/cli.js
```

### OpenCode (`opencode.json`)

```json
{
  "mcp": {
    "hero": {
      "type": "local",
      "command": ["node", "/path/to/hero-mcp-plugin/dist/cli.js"]
    }
  }
}
```

### Antigravity CLI / Generic `mcpServers` JSON

```json
{
  "mcpServers": {
    "hero": {
      "command": "node",
      "args": ["/path/to/hero-mcp-plugin/dist/cli.js"]
    }
  }
}
```

### Qwen Code / Kimi Code CLI / Hermes Agent

Use the standard stdio command registration for your agent pointing to:

```text
node /path/to/hero-mcp-plugin/dist/cli.js
```

## CLI Options & Environment Variables

| Flag | Env Var | Default | Description |
|---|---|---|---|
| `--url <url>` | `HERO_MCP_URL` | — | Explicit Hero `/mcp` URL (skips port probing) |
| `--host <host>` | `HERO_MCP_HOST` | `127.0.0.1` | Hostname to probe |
| `--port <port>` | `HERO_MCP_PORT` | `9800` | Starting port to probe |
| `--probe-count <n>` | `HERO_MCP_PROBE_COUNT` | `4` | Number of consecutive ports to probe (`9800..9803`) |
| `--timeout <ms>` | `HERO_MCP_TIMEOUT_MS` | `400` | Per-port probe timeout in milliseconds |
| `--token <token>` | `HERO_MCP_TOKEN` | — | Bearer token (for Hero on Android/iOS) |
| `--check` | — | `false` | Probe Hero and exit (`0` if found, `1` if not) |
| `--debug` | `HERO_MCP_DEBUG=1` | `false` | Log diagnostic messages to `stderr` |

### Connecting to Hero on Android / iOS

Enable AI Connector in Hero on your phone, then pass the LAN URL and bearer token shown on `chrome://ai-connector`:

```bash
HERO_MCP_URL=http://192.168.1.20:9800/mcp HERO_MCP_TOKEN=<token> node dist/cli.js --check
```

## Official MCP Registry

This repo includes [server.json](server.json) and `mcpName` in [package.json](package.json) for publishing to the Official MCP Registry (`io.hero/hero-mcp`):

```bash
npm publish
mcp-publisher login dns --domain hero.io
mcp-publisher publish
```
