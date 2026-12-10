/** Verify backend selection and user-bound tools through the public adapter. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemory } from './index.js';
import { makeFakeClient } from './test-fixtures.js';

test('scopes each tool set to the authenticated user and only adds writes when enabled', async () => {
  const { client, searchCalls, ingestCalls } = makeFakeClient();
  const memory = await createMemory({ client });
  const alice = memory.toolsForUser('alice');
  const bob = memory.toolsForUser('bob', { allowWrites: true });
  assert.deepEqual(Object.keys(alice), ['memory_search']);
  assert.deepEqual(Object.keys(bob), ['memory_search', 'memory_ingest']);
  assert.ok(alice.memory_search.execute && bob.memory_ingest?.execute);
  await alice.memory_search.execute({ query: 'tea' }, {});
  assert.deepEqual(ingestCalls, []);
  await bob.memory_ingest.execute({ content: 'oolong' }, {});
  assert.deepEqual(searchCalls[0]?.scope, { user: 'alice' });
  assert.deepEqual(ingestCalls, [{ mode: 'text', content: 'oolong', scope: { user: 'bob' } }]);
  for (const user of ['', ' ', ' project:all', 'x'.repeat(257)]) {
    assert.throws(() => memory.toolsForUser(user), /valid authenticated user ID/);
  }
});

test('Cloud and local Core connect with their own endpoints and credentials', async t => {
  const previousKey = process.env.ATOMICMEMORY_API_KEY;
  process.env.ATOMICMEMORY_API_KEY = 'amc_fixture';
  t.after(() => {
    if (previousKey === undefined) delete process.env.ATOMICMEMORY_API_KEY;
    else process.env.ATOMICMEMORY_API_KEY = previousKey;
  });
  const requests: Array<[string, string | null]> = [];
  t.mock.method(globalThis, 'fetch', async (input: URL | Request | string, init?: RequestInit) => {
    requests.push([String(input), new Headers(init?.headers).get('authorization')]);
    return Response.json({ memories: [], count: 0 });
  });
  const cloud = await createMemory({ backend: 'cloud' });
  const local = await createMemory({
    backend: 'local', url: ' http://127.0.0.1:17350 ', apiKey: ' core-token ',
  });
  assert.deepEqual(requests, []);
  const cloudSearch = cloud.toolsForUser('alice').memory_search;
  const localSearch = local.toolsForUser('bob').memory_search;
  assert.ok(cloudSearch.execute && localSearch.execute);
  await cloudSearch.execute({ query: 'tea' }, {});
  await localSearch.execute({ query: 'coffee' }, {});
  assert.deepEqual(requests, [
    ['https://api.atomicstrata.ai/v1/memories/search/fast', 'Bearer amc_fixture'],
    ['http://127.0.0.1:17350/v1/memories/search/fast', 'Bearer core-token'],
  ]);
});

test('invalid configuration fails without requesting memory', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request');
  });
  const { client } = makeFakeClient();
  const local = { url: 'http://127.0.0.1:17350', apiKey: 'core-token' };
  await assert.rejects(createMemory({ backend: 'local', ...local, apiKey: '' }), /requires its server URL/);
  await assert.rejects(createMemory({ backend: 'cloud', ...local }), /require the local backend/);
  await assert.rejects(createMemory({ client, ...local }), /not both/);
  assert.equal(fetch.mock.callCount(), 0);
});
