/** Verify the shared connection, tool permissions, and backend configuration. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemory } from './index.js';
import { makeFakeClient } from './test-fixtures.js';

test('request tools use the authenticated ID, with saving enabled only by the app', async () => {
  const { client, searchCalls, ingestCalls } = makeFakeClient();
  const memory = await createMemory({ client });
  const alice = memory.toolsForUser('alice');
  const bob = memory.toolsForUser('bob', { allowWrites: true });
  assert.deepEqual(alice.map(tool => tool.name), ['memory_search']);
  assert.deepEqual(bob.map(tool => tool.name), ['memory_search', 'memory_ingest']);
  await alice[0]!.invoke({ query: 'tea', userId: 'bob' });
  assert.deepEqual(ingestCalls, []);
  await bob[1]!.invoke({ content: 'earl grey', userId: 'alice' });
  assert.deepEqual(searchCalls[0]?.scope, { user: 'alice' });
  assert.deepEqual(ingestCalls, [{ mode: 'text', content: 'earl grey', scope: { user: 'bob' } }]);
  for (const userId of ['', ' ', ' project:all', 'x'.repeat(257)]) {
    assert.throws(() => memory.toolsForUser(userId), /valid authenticated user ID/);
  }
});

test('Cloud and local Core use separate server credentials and URLs', async t => {
  const previousKey = process.env.ATOMICMEMORY_API_KEY;
  process.env.ATOMICMEMORY_API_KEY = 'amc_fixture';
  t.after(() => {
    if (previousKey === undefined) delete process.env.ATOMICMEMORY_API_KEY;
    else process.env.ATOMICMEMORY_API_KEY = previousKey;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ memories: [], count: 0 }));
  const cloud = await createMemory({ backend: 'cloud' });
  const local = await createMemory({
    backend: 'local', url: ' http://127.0.0.1:17350 ', apiKey: ' core-token ',
  });
  assert.equal(fetch.mock.callCount(), 0);
  await cloud.toolsForUser('alice')[0]!.invoke({ query: 'tea' });
  await local.toolsForUser('bob')[0]!.invoke({ query: 'coffee' });
  assert.deepEqual(fetch.mock.calls.map(call => {
    const [url, request] = call.arguments as Parameters<typeof globalThis.fetch>;
    return [String(url), new Headers(request?.headers).get('authorization')];
  }), [
    ['https://api.atomicstrata.ai/v1/memories/search/fast', 'Bearer amc_fixture'],
    ['http://127.0.0.1:17350/v1/memories/search/fast', 'Bearer core-token'],
  ]);
});

test('invalid backend settings fail before initialization can send a request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request');
  });
  const { client } = makeFakeClient();
  await assert.rejects(createMemory({ backend: 'local', url: '', apiKey: 'core-token' }), /requires its server URL/);
  const extra = { url: 'http://127.0.0.1:17350', apiKey: 'core-token' };
  await assert.rejects(createMemory({ backend: 'cloud', ...extra }), /require the local backend/);
  await assert.rejects(createMemory({ client, ...extra }), /not both/);
  assert.equal(fetch.mock.callCount(), 0);
});
