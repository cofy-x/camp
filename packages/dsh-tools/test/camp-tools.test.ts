import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { BridgeClient, boundedText } from '../dist/transport.js';
import { CampCommand, resolveCommand } from '../dist/shell.js';

const capability = 'fixture-capability-kept-out-of-model-context';

void test('bridge accepts only loopback origins and never prints capabilities', () => {
  for (const endpoint of [
    'https://example.com',
    'http://localhost:1234',
    'http://127.0.0.1:1234/path',
    'http://user:pass@127.0.0.1:1234',
    'invalid',
  ]) {
    assert.throws(
      () =>
        new BridgeClient({
          CAMP_TOOL_ENDPOINT: endpoint,
          CAMP_TOOL_TOKEN: capability,
        }),
      (error) =>
        error instanceof Error &&
        !error.message.includes(capability) &&
        !error.message.includes(endpoint),
    );
  }
  assert.doesNotThrow(
    () =>
      new BridgeClient({
        CAMP_TOOL_ENDPOINT: 'http://127.0.0.1:1234',
        CAMP_TOOL_TOKEN: capability,
      }),
  );
  assert.throws(
    () =>
      new BridgeClient({
        CAMP_TOOL_ENDPOINT: 'http://127.0.0.1:1234',
        CAMP_TOOL_TOKEN: 'short',
      }),
  );
});

void test('bridge authenticates, preserves file error identity and refuses redirects', async () => {
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    assert.equal(request.headers.authorization, `Bearer ${capability}`);
    if (request.url === '/redirect') {
      response.writeHead(302, { location: '/unwanted' });
      response.end();
      return;
    }
    response.end(
      JSON.stringify({
        error: {
          code: 'FS_STALE_VERSION',
          message: 'File changed since it was read.',
        },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const client = new BridgeClient({
    CAMP_TOOL_ENDPOINT: `http://127.0.0.1:${address.port}`,
    CAMP_TOOL_TOKEN: capability,
  });
  try {
    await assert.rejects(client.json('/fs', { operation: 'writeText' }), {
      code: 'FS_STALE_VERSION',
    });
    await assert.rejects(client.json('/redirect', {}), /unavailable/);
    assert.equal(requests, 2);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

void test('bridge rejects oversized responses without retaining unbounded text', async () => {
  await assert.rejects(
    boundedText(new globalThis.Response('123456789'), 8),
    /size limit/,
  );
});

void test('foreground command specs reject background and environment overrides', () => {
  const spec = resolveCommand({
    command: 'echo ready',
    timeoutMs: 900_000,
    stdoutMaxBytes: 100_000,
  });
  assert.equal(spec.timeoutMs, 120_000);
  assert.equal(spec.stdoutMaxBytes, 65_536);
  assert.equal(spec.onExpiry, 'kill');
  for (const extra of [
    { onExpiry: 'none' },
    { env: { PRIVATE_KEY: 'secret' } },
    { stdin: '' },
    { timeoutMs: -1 },
    { sandboxPolicy: { mode: 'danger-full-access' } },
  ]) {
    assert.throws(() =>
      resolveCommand({ command: 'echo ready', ...extra } as Parameters<
        typeof resolveCommand
      >[0]),
    );
  }
});

function terminal(spec: ReturnType<typeof resolveCommand>, overrides = {}) {
  return {
    type: 'result',
    cleanupConfirmed: true,
    result: {
      exitCode: 0,
      signal: null,
      timedOut: false,
      aborted: false,
      timeoutMs: spec.timeoutMs,
      stdout: { text: 'hello', truncated: false },
      stderr: { text: '', truncated: false },
      ...overrides,
    },
  };
}

function eventResponse(events: unknown[]) {
  return new globalThis.Response(
    events.map((event) => JSON.stringify(event) + '\n').join(''),
  );
}

void test('command consumes real output without duplicate incremental reads and awaits terminal cleanup', async () => {
  const spec = resolveCommand({ command: 'echo hello' });
  const command = new CampCommand(
    {
      json: async () => {
        throw new Error('Unexpected cancellation');
      },
      request: async () =>
        eventResponse([
          { type: 'stdout', text: 'hel' },
          { type: 'stdout', text: 'lo' },
          terminal(spec),
        ]),
    },
    spec,
  );
  await command.done;
  assert.equal((await command.result()).exitCode, 0);
  assert.equal(command.status, 'completed');
  assert.equal(command.readOutput().delta, 'hello');
  assert.equal(command.readOutput().delta, '');
  assert.equal(command.observed.stdout.readFrom(0).text, 'hello');
  assert.equal(command.kill(), false);
});

void test('command cancellation waits for a separate cleanup acknowledgement', async () => {
  let releaseCancel!: () => void;
  let completeStream!: () => void;
  let cancelCalls = 0;
  const spec = resolveCommand({ command: 'sleep 100' });
  const stream = new globalThis.ReadableStream({
    start(controller) {
      completeStream = () => {
        controller.enqueue(
          new globalThis.TextEncoder().encode(
            JSON.stringify(
              terminal(spec, {
                exitCode: null,
                signal: 'SIGTERM',
                aborted: true,
              }),
            ) + '\n',
          ),
        );
        controller.close();
      };
    },
  });
  const bridge = {
    request: async () => new globalThis.Response(stream),
    json: async (path: string, payload: { commandId: string }) => {
      assert.equal(path, '/shell/cancel');
      assert.match(payload.commandId, /^[\da-f-]{36}$/u);
      cancelCalls++;
      await new Promise<void>((resolve) => {
        releaseCancel = resolve;
      });
      return { cleanupConfirmed: true };
    },
  };
  const command = new CampCommand(bridge, spec);
  assert.equal(command.kill(), true);
  assert.equal(command.kill(), false);
  completeStream();
  let finished = false;
  void command.done.then(() => {
    finished = true;
  });
  await delay(5);
  assert.equal(finished, false);
  releaseCancel();
  assert.equal((await command.result()).aborted, true);
  assert.equal(cancelCalls, 1);
  assert.equal(command.status, 'killed');
});

void test('missing terminal result and unconfirmed cleanup cannot become successful commands', async () => {
  const spec = resolveCommand({ command: 'echo hello' });
  let cancelled = 0;
  const command = new CampCommand(
    {
      request: async () => eventResponse([{ type: 'stdout', text: 'partial' }]),
      json: async () => {
        cancelled++;
        return { cleanupConfirmed: true };
      },
    },
    spec,
  );
  await assert.rejects(command.result(), /without a terminal result/);
  assert.equal(cancelled, 1);
  assert.equal(command.readOutput().delta, 'partial');
  const unsafe = new CampCommand(
    {
      request: async () =>
        eventResponse([{ ...terminal(spec), cleanupConfirmed: false }]),
      json: async () => ({ cleanupConfirmed: false }),
    },
    spec,
  );
  await assert.rejects(unsafe.result(), /cleanup is unconfirmed/);
});
