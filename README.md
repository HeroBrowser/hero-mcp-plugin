<p align="center">
  <img src="assets/hero-logo.svg" alt="Hero Browser logo" width="128" height="128">
</p>

# hero-mcp-plugin

MCP stdio-to-HTTP proxy and Claude Code plugin for **Hero Browser**.

Hero Browser includes a built-in Streamable HTTP MCP server (`http://127.0.0.1:9800/mcp` by default on desktop). `hero-mcp-plugin` bridges coding agents that speak stdio MCP directly to Hero Browser.

## Prerequisites

1. **Node.js >= 20**
2. **Enable MCP in Hero Browser**: Open Hero's MCP / AI Connector dashboard and turn on **Allow AI Agents**.

## Install

Pick your agent: [Claude Code](#install-claude-code) · [Codex](#install-codex) · [OpenCode](#install-opencode) · [Antigravity CLI](#install-antigravity-cli) · [Qwen Code](#install-qwen-code) · [Kimi Code CLI](#install-kimi-code-cli) · [Hermes Agent](#install-hermes-agent) · [Other MCP clients](#install-other-mcp-clients)

<details id="install-claude-code"><summary><b>Claude Code</b></summary>

```bash
claude plugin marketplace add https://github.com/HeroBrowser/hero-mcp-plugin.git
claude plugin install hero-mcp@hero
```

Check the installation:

```bash
claude plugin list
```

</details>
<details id="install-codex"><summary><b>Codex</b></summary>

```bash
codex plugin marketplace add https://github.com/HeroBrowser/hero-mcp-plugin.git
codex plugin add hero-mcp@hero
```

Check the installation:

```bash
codex plugin list --marketplace hero
```

</details>
<details id="install-opencode"><summary><b>OpenCode</b></summary>

```bash
opencode mcp add hero --global -- npx -y @herobrowser/hero-mcp-plugin
```

The proxy finds Hero automatically. In OpenCode, run `/mcps` to check the connection.

</details>
<details id="install-antigravity-cli"><summary><b>Antigravity CLI</b></summary>

Add this to your MCP configuration:

```json
{
  "mcpServers": {
    "hero": {
      "command": "npx",
      "args": ["-y", "@herobrowser/hero-mcp-plugin"]
    }
  }
}
```

</details>
<details id="install-qwen-code"><summary><b>Qwen Code</b></summary>

```bash
qwen mcp add --scope user --transport stdio hero npx -- -y @herobrowser/hero-mcp-plugin
qwen mcp list
```

</details>
<details id="install-kimi-code-cli"><summary><b>Kimi Code CLI</b></summary>

```bash
kimi mcp add --transport stdio hero npx -y @herobrowser/hero-mcp-plugin
kimi mcp list
```

</details>
<details id="install-hermes-agent"><summary><b>Hermes Agent</b></summary>

```bash
hermes mcp add hero --command npx --args -y @herobrowser/hero-mcp-plugin
hermes mcp test hero
```

</details>
<details id="install-other-mcp-clients"><summary><b>Other MCP clients</b></summary>

Register `npx` as a stdio MCP command with `["-y", "@herobrowser/hero-mcp-plugin"]` as its arguments. If your client uses `mcpServers` JSON, follow the [Antigravity CLI example](#install-antigravity-cli).

The proxy finds Hero automatically, so you don't need to configure a URL or port.

</details>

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

Enable AI Connector in Hero on your phone. If you installed the `hero-mcp` command, use the LAN URL and bearer token shown on `chrome://ai-connector` to check the connection:

```bash
HERO_MCP_URL=http://192.168.1.20:9800/mcp HERO_MCP_TOKEN='your-token' hero-mcp --check
```

## Development

From a local checkout:

```bash
bun install
bun run build
bun test
node dist/cli.js --check
```

## Publishing

Releases are published to npm by `.github/workflows/publish.yml`. Before the first CI release, publish version `1.0.0` once manually with `npm publish --access public`, then connect a GitHub trusted publisher in the npm package settings:

- Organization or user: `HeroBrowser`
- Repository: `hero-mcp-plugin`
- Workflow filename: `publish.yml`
- Environment name: leave blank
- Allowed actions: enable direct publishing with `npm publish`

No npm token or GitHub secret is needed. Trusted publishing requires npm CLI 11.5.1 or newer and automatically generates a provenance attestation.

For each release, update the version in `package.json`, `package-lock.json`, `server.json`, the plugin manifests, `src/config.ts`, and `src/discovery.ts`. Then commit and push those changes and create a matching tag:

```bash
git tag -a v1.0.1 -m "Release v1.0.1"
git push origin main v1.0.1
```

The workflow verifies the version in every manifest, rebuilds and tests the package, and publishes it to `@herobrowser/hero-mcp-plugin` on npm. Use a new version for every release; npm doesn't allow overwriting a published version.
