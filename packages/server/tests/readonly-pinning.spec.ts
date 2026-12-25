/**
 * The project's own launch (`node --env-file=.env dist/cli.js --config ...`)
 * with the project's config file, against a fake TrueNAS on 127.0.0.1: the
 * certificate pin, and read-only refusal at call time.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Role, createDefaultCatalog } from '@truenas/mcp-base';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtureFingerprint } from './helpers/tls-server';
import { startWebSocketServer, type WebSocketServer } from './helpers/websocket-server';

const KEY = 'zz-test-key-never-real';
const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const fixture = (name: string): Buffer => readFileSync(at(`./fixtures/tls/${name}`));

describe('the project config against a fake TrueNAS', () => {
  let dir: string;
  let nas: WebSocketServer;
  let client: Client;
  let stderr: string;
  /** Every HTTP request and upgrade, then every JSON-RPC method and frame. */
  let requests: string[];
  let methods: string[];
  let frames: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tnmcp-ro-'));
    requests = [];
    methods = [];
    frames = '';
    stderr = '';
    nas = await startWebSocketServer({ cert: fixture('a.crt'), key: fixture('a.key') }, (request, response) => {
      requests.push(String(request.url));
      response.end(JSON.stringify(['v25.10.0']));
    });
    void (async () => {
      for (;;) {
        const peer = await nas.nextPeer();
        requests.push(peer.path);
        void (async () => {
          for (;;) {
            const text = await peer.nextText();
            frames += text;
            const { id, method } = JSON.parse(text) as { id: string; method: string };
            methods.push(method);
            const result = method === 'auth.login_ex' ? { response_type: 'SUCCESS' } : [];
            peer.sendText(JSON.stringify({ jsonrpc: '2.0', id, result }));
          }
        })();
      }
    })();
  });

  afterEach(async () => {
    await client.close();
    await nas.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function launch(fingerprint: string): Promise<void> {
    const config = JSON.parse(readFileSync(at('../../../truenas-mcp.config.json'), 'utf8')) as {
      systems: Record<string, unknown>[];
    };
    Object.assign(config.systems[0]!, { host: new URL(nas.origin).host, tlsFingerprint: fingerprint });
    writeFileSync(join(dir, 'config.json'), JSON.stringify(config));
    writeFileSync(join(dir, '.env'), `TRUENAS_API_KEY=${KEY}\n`);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [`--env-file=${join(dir, '.env')}`, at('../dist/cli.js'), '--config', join(dir, 'config.json')],
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    client = new Client({ name: 'spec', version: '0' });
    await client.connect(transport);
  }

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> =>
    JSON.stringify(await client.callTool({ name, arguments: args }));

  it('logs in over TLS where the certificate has the pinned fingerprint', async () => {
    await launch(fixtureFingerprint('a'));
    await call('services_status');
    expect(methods).toContain('auth.login_ex');
    expect(frames).toContain(KEY);
    expect(stderr).not.toContain(KEY);
  }, 30_000);

  it('sends nothing at all, key included, where the fingerprint differs', async () => {
    await launch(fixtureFingerprint('b'));
    const answer = await call('services_status');
    expect(answer).toContain('has changed');
    expect(requests).toEqual([]);
    expect(methods).toEqual([]);
    expect(answer + stderr).not.toContain(KEY);
  }, 30_000);

  it('lists only read-only tools and refuses every changing one when called', async () => {
    await launch(fixtureFingerprint('a'));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(69);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);

    const changing = createDefaultCatalog()
      .list(Role.Full)
      .filter((tool) => tool.mutating)
      .map((tool) => tool.name);
    expect(changing).toHaveLength(66);
    const sent = methods.length;
    for (const name of [...changing, 'new_nas']) {
      const answer = await call(name, { confirmation_token: 'forged' });
      expect(answer, name).toContain('read-only');
      expect(answer, name).toContain('"isError":true');
    }
    expect(methods.slice(sent)).toEqual([]);
  }, 60_000);
});
