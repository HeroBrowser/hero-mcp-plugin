import assert from 'node:assert/strict';
import http from 'node:http';
import * as readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { test } from 'bun:test';

import { HeroMcpClient } from '../src/client.js';
import { parseConfig } from '../src/config.js';
import { StdioMcpProxy } from '../src/proxy.js';

interface MockHeroControl {
  port: number;
  sessions: Set<string>;
  deletedSessions: string[];
  toolCalls: Array<{ sessionId: string; name: string }>;
  close: () => Promise<void>;
}

function startMockHero(port = 0): Promise<MockHeroControl> {
  const sessions = new Set<string>();
  const deletedSessions: string[] = [];
  const toolCalls: Array<{ sessionId: string; name: string }> = [];
  let nextSessionNum = 1;

  const server = http.createServer((req, res) => {
    if (req.url !== '/mcp') {
      res.writeHead(404).end();
      return;
    }

    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'];
      if (typeof sid === 'string' && sessions.delete(sid)) {
        deletedSessions.push(sid);
        res.writeHead(200).end();
      } else {
        res.writeHead(404).end('unknown Mcp-Session-Id');
      }
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id?: string | number;
        method: string;
        params?: Record<string, unknown>;
      };

      if (msg.method === 'initialize') {
        const sid = `sess-${nextSessionNum++}`;
        sessions.add(sid);
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: '2025-11-25',
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'Hero Browser', version: '134.0.0.0' },
              instructions: 'Hero test instructions',
            },
          }),
        );
        return;
      }

      const sid = req.headers['mcp-session-id'];
      if (typeof sid !== 'string' || !sessions.has(sid)) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'unknown Mcp-Session-Id' },
          }),
        );
        return;
      }

      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }

      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              tools: [
                {
                  name: 'list_tabs',
                  description: 'Lists open tabs',
                  inputSchema: { type: 'object', properties: {} },
                },
              ],
            },
          }),
        );
        return;
      }

      if (msg.method === 'tools/call') {
        const name = String(msg.params?.name ?? '');
        toolCalls.push({ sessionId: sid, name });
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              content: [{ type: 'text', text: `called ${name} on ${sid}` }],
            },
          }),
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: 'method not found' },
        }),
      );
    });
  });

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
        sessions,
        deletedSessions,
        toolCalls,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

function createLineReader(stream: PassThrough): () => Promise<Record<string, unknown>> {
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<(val: Record<string, unknown>) => void> = [];
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    const waiter = waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      queue.push(parsed);
    }
  });
  return () => {
    const next = queue.shift();
    if (next) {
      return Promise.resolve(next);
    }
    return new Promise((resolve) => waiters.push(resolve));
  };
}

test('StdioMcpProxy proxies initialize, tools/list, tools/call, ping and cleans up session on EOF', async () => {
  const hero = await startMockHero();
  const config = parseConfig(['--port', String(hero.port), '--probe-count', '1'], {});
  const client = new HeroMcpClient(config);
  const input = new PassThrough();
  const output = new PassThrough();
  const nextMessage = createLineReader(output);

  const proxy = new StdioMcpProxy({ config, client, input, output });
  proxy.start();

  try {
    input.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      })}\n`,
    );
    const initResp = await nextMessage();
    assert.equal(initResp.id, 1);
    assert.equal(
      (initResp.result as { serverInfo: { name: string } }).serverInfo.name,
      'Hero Browser',
    );

    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    const listResp = await nextMessage();
    assert.equal(listResp.id, 2);
    const tools = (listResp.result as { tools: Array<{ name: string }> }).tools;
    assert.equal(tools[0]?.name, 'list_tabs');

    input.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_tabs', arguments: {} },
      })}\n`,
    );
    const callResp = await nextMessage();
    assert.equal(callResp.id, 3);
    assert.equal(hero.toolCalls.length, 1);

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' })}\n`);
    const pingResp = await nextMessage();
    assert.equal(pingResp.id, 4);
    assert.deepEqual(pingResp.result, {});

    input.end();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(hero.deletedSessions.length, 1);
  } finally {
    await proxy.stop();
    await hero.close();
  }
});

test('StdioMcpProxy auto-recovers on HTTP 404 session eviction', async () => {
  const hero = await startMockHero();
  const config = parseConfig(['--port', String(hero.port), '--probe-count', '1'], {});
  const client = new HeroMcpClient(config);
  const input = new PassThrough();
  const output = new PassThrough();
  const nextMessage = createLineReader(output);

  const proxy = new StdioMcpProxy({ config, client, input, output });
  proxy.start();

  try {
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    await nextMessage();

    // Simulate Hero evicting/dropping the session
    hero.sessions.clear();

    input.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'list_tabs', arguments: {} },
      })}\n`,
    );
    const callResp = await nextMessage();
    assert.equal(callResp.id, 2);
    assert.equal(hero.toolCalls.length, 1);
    assert.equal(hero.toolCalls[0]?.sessionId, 'sess-2');
  } finally {
    await proxy.stop();
    await hero.close();
  }
});

test('StdioMcpProxy starts in standby mode when Hero is offline and upgrades via hero_connect', async () => {
  const temp = await startMockHero();
  const port = temp.port;
  await temp.close();

  const config = parseConfig(['--port', String(port), '--probe-count', '1', '--timeout', '100'], {});
  const client = new HeroMcpClient(config);
  const input = new PassThrough();
  const output = new PassThrough();
  const nextMessage = createLineReader(output);

  const proxy = new StdioMcpProxy({ config, client, input, output });
  proxy.start();

  let hero: MockHeroControl | undefined;
  try {
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    const initResp = await nextMessage();
    assert.equal(
      (initResp.result as { serverInfo: { name: string } }).serverInfo.name,
      'Hero Browser (standby)',
    );

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    const listResp1 = await nextMessage();
    const standbyTools = (listResp1.result as { tools: Array<{ name: string }> }).tools;
    assert.equal(standbyTools[0]?.name, 'hero_connect');

    hero = await startMockHero(port);

    input.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'hero_connect', arguments: {} },
      })}\n`,
    );

    const notification = await nextMessage();
    assert.equal(notification.method, 'notifications/tools/list_changed');

    const connectResp = await nextMessage();
    assert.equal(connectResp.id, 3);
    assert.equal((connectResp.result as { isError?: boolean }).isError, undefined);

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' })}\n`);
    const listResp2 = await nextMessage();
    const realTools = (listResp2.result as { tools: Array<{ name: string }> }).tools;
    assert.equal(realTools[0]?.name, 'list_tabs');
  } finally {
    await proxy.stop();
    if (hero) {
      await hero.close();
    }
  }
});
