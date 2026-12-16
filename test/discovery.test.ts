import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { test } from 'bun:test';

import { normalizeEndpointUrl, parseConfig } from '../src/config.js';
import { discoverHero, probeEndpoint } from '../src/discovery.js';

function listenServer(
  server: http.Server,
  port = 0,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Expected TCP address'));
        return;
      }
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true));
    });
  });
}

async function findConsecutiveFreePorts(count: number): Promise<number> {
  for (let base = 41000; base < 60000; base += count + 1) {
    let allFree = true;
    for (let i = 0; i < count; i += 1) {
      if (!(await isPortFree(base + i))) {
        allFree = false;
        break;
      }
    }
    if (allFree) {
      return base;
    }
  }
  throw new Error('Could not find consecutive free ports');
}

test('normalizeEndpointUrl appends /mcp when path is empty or root', () => {
  assert.equal(
    normalizeEndpointUrl('http://127.0.0.1:9800'),
    'http://127.0.0.1:9800/mcp',
  );
  assert.equal(
    normalizeEndpointUrl('http://127.0.0.1:9800/'),
    'http://127.0.0.1:9800/mcp',
  );
  assert.equal(
    normalizeEndpointUrl('http://127.0.0.1:9800/custom/mcp'),
    'http://127.0.0.1:9800/custom/mcp',
  );
});

test('discoverHero finds Hero Browser on startPort and checks serverInfo', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/mcp' && req.method === 'POST') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': 'sess-123',
      });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            protocolVersion: '2025-11-25',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'Hero Browser', version: '134.0.0.0' },
          },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });

  const { port, close } = await listenServer(server);
  try {
    const config = parseConfig(['--port', String(port), '--timeout', '300'], {});
    const found = await discoverHero(config);
    assert.ok(found);
    assert.equal(found.url, `http://127.0.0.1:${port}/mcp`);
    assert.equal(found.sessionId, 'sess-123');
    assert.equal(found.serverInfo.name, 'Hero Browser');
  } finally {
    await close();
  }
});

test('discoverHero skips closed, non-Hero, and hanging ports and finds Hero on startPort + 2', async () => {
  const basePort = await findConsecutiveFreePorts(4);
  const sockets = new Set<net.Socket>();

  const nonHero = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Mcp-Session-Id': 'other-sess',
    });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { serverInfo: { name: 'Some Other Server' } },
      }),
    );
  });
  const s1 = await listenServer(nonHero, basePort + 1);

  const hero = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Mcp-Session-Id': 'hero-sess-2',
    });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-11-25',
          serverInfo: { name: 'Hero Browser', version: '1.0' },
        },
      }),
    );
  });
  const s2 = await listenServer(hero, basePort + 2);

  const hanging = http.createServer((req) => {
    sockets.add(req.socket);
  });
  const s3 = await listenServer(hanging, basePort + 3);

  try {
    const config = parseConfig(
      ['--port', String(basePort), '--probe-count', '4', '--timeout', '150'],
      {},
    );
    const found = await discoverHero(config);
    assert.ok(found);
    assert.equal(found.url, `http://127.0.0.1:${basePort + 2}/mcp`);
    assert.equal(found.sessionId, 'hero-sess-2');

    const timedOut = await probeEndpoint(
      `http://127.0.0.1:${basePort + 3}/mcp`,
      { timeoutMs: 80 },
    );
    assert.equal(timedOut, null);
  } finally {
    for (const sock of sockets) {
      sock.destroy();
    }
    await Promise.all([s1.close(), s2.close(), s3.close()]);
  }
});

test('discoverHero sends Bearer token and omits Origin header when configured with --url and --token', async () => {
  let seenAuth: string | undefined;
  let seenOrigin: string | undefined;

  const server = http.createServer((req, res) => {
    seenAuth = req.headers.authorization;
    seenOrigin = req.headers.origin;
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Mcp-Session-Id': 'mobile-sess',
    });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-11-25',
          serverInfo: { name: 'Hero Browser', version: '1.0' },
        },
      }),
    );
  });

  const { port, close } = await listenServer(server);
  try {
    const config = parseConfig(
      ['--url', `http://127.0.0.1:${port}`, '--token', 'secret-hex-token'],
      {},
    );
    const found = await discoverHero(config);
    assert.ok(found);
    assert.equal(found.url, `http://127.0.0.1:${port}/mcp`);
    assert.equal(seenAuth, 'Bearer secret-hex-token');
    assert.equal(seenOrigin, undefined);
  } finally {
    await close();
  }
});
