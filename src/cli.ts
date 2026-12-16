#!/usr/bin/env node
import { HeroMcpClient } from './client.js';
import { PACKAGE_VERSION, parseConfig } from './config.js';
import {
  closeSession,
  discoverHero,
  getCandidateUrls,
} from './discovery.js';
import { StdioMcpProxy } from './proxy.js';

const HELP_TEXT = `hero-mcp v${PACKAGE_VERSION}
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

async function main(): Promise<void> {
  const config = parseConfig(process.argv.slice(2), process.env);

  if (config.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  if (config.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return;
  }

  if (config.check) {
    const candidates = getCandidateUrls(config);
    const found = await discoverHero(config);
    if (!found) {
      process.stderr.write(
        `Hero Browser MCP not found (probed: ${candidates.join(', ')}).\n`,
      );
      process.exitCode = 1;
      return;
    }
    await closeSession(found.url, found.sessionId, { token: config.token });
    process.stdout.write(
      `Hero Browser MCP available at ${found.url} (version ${found.serverInfo.version ?? 'unknown'})\n`,
    );
    return;
  }

  const logger = config.debug
    ? (msg: string) => process.stderr.write(`${msg}\n`)
    : () => {};

  const client = new HeroMcpClient(config, logger);
  const proxy = new StdioMcpProxy({
    config,
    client,
    input: process.stdin,
    output: process.stdout,
    logger,
  });

  const shutdown = async () => {
    await proxy.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  proxy.start();
}

void main();
