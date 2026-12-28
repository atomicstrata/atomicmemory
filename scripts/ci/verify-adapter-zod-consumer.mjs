#!/usr/bin/env node
/**
 * @file Packed-consumer check for the LangChain and Mastra adapters.
 *
 * A packed consumer with explicit Zod and host versions checks the schema
 * sent to model providers and invokes tools with an injected stub client.
 * LangChain uses its own Zod 3-shaped schemas; Mastra uses the app's Zod peer.
 *
 * Usage: ZOD_VERSION=3.25.76 node scripts/ci/verify-adapter-zod-consumer.mjs <langchain|mastra>
 * Optional: HOST_VERSION overrides the pinned `@langchain/core` / `@mastra/core` version.
 * LANGCHAIN_VERSION exercises the LangChain 1.x agent quickstart without an app Zod dependency.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ZOD_VERSION_PATTERN = /^[34]\.\d+\.\d+$/;

/** Shared stub client and assertions about what reached the SDK. */
const STUB_CLIENT = `
const calls = { search: [], ingest: [] };
const client = {
  async search(request) { calls.search.push(request); return { results: [] }; },
  async ingest(input) { calls.ingest.push(input); return { created: ['id-1'], updated: [], unchanged: [] }; },
};
const scope = { user: 'consumer-user' };
function assertProviderSchema(parameters) {
  assert.deepEqual(parameters.required, ['query']);
  assert.equal(parameters.properties.query.type, 'string');
  assert.equal(parameters.properties.limit.type, 'integer');
  assert.equal(parameters.properties.query.minLength, 1);
  assert.equal(parameters.properties.limit.maximum, 50);
}
`;

const LANGCHAIN_CONSUMER = `
import assert from 'node:assert/strict';
import { createMemory, createMemoryTools } from '@atomicmemory/langchain';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
${STUB_CLIENT}
const { searchTool, ingestTool } = createMemoryTools(client, { scope, defaultLimit: 3 });

// The collection fix in Zod 4 does not cover its v3 facade. Check the actual
// parser as well as the provider schema, which can omit unsupported fields.
function scalarParameters(tool, name, fields) {
  const { schema } = tool;
  assert.equal(schema._def.typeName, 'ZodObject');
  assert.equal(schema._def.catchall._def.typeName, 'ZodNever');
  assert.equal(schema._def.unknownKeys, 'strip');
  assert.deepEqual(Object.keys(schema.shape).sort(), fields);
  const provider = convertToOpenAITool(tool).function;
  assert.equal(provider.name, name);
  assert.equal(provider.parameters.type, 'object');
  assert.deepEqual(Object.keys(provider.parameters.properties).sort(), fields);
  return provider.parameters;
}

const search = scalarParameters(searchTool, 'memory_search', ['limit', 'query']);
assert.equal(searchTool.schema.shape.query._def.typeName, 'ZodString');
assert.equal(searchTool.schema.shape.limit._def.typeName, 'ZodOptional');
assert.equal(searchTool.schema.shape.limit.unwrap()._def.typeName, 'ZodNumber');
assertProviderSchema(search);
assert.equal(search.properties.limit.exclusiveMinimum, 0);
const ingest = scalarParameters(ingestTool, 'memory_ingest', ['content']);
assert.equal(ingestTool.schema.shape.content._def.typeName, 'ZodString');
assert.deepEqual(ingest.required, ['content']);
assert.equal(ingest.properties.content.type, 'string');
assert.equal(ingest.properties.content.minLength, 1);

assert.equal(await searchTool.invoke({ query: 'q' }), 'no relevant memories found');
await searchTool.invoke({ query: 'q', limit: 9 });
assert.deepEqual(calls.search.map((c) => c.limit), [3, 9]);
assert.deepEqual(calls.search[0].scope, scope);
await assert.rejects(() => searchTool.invoke({ query: '' }));
await assert.rejects(() => searchTool.invoke({ query: ['q'] }));
await assert.rejects(() => searchTool.invoke({ query: 'q', limit: 0 }));
await assert.rejects(() => searchTool.invoke({ query: 'q', limit: 51 }));
await assert.rejects(() => searchTool.invoke({ query: 'q', limit: 1.5 }));
assert.equal(calls.search.length, 2);
assert.equal(await ingestTool.invoke({ content: 'fact' }), 'ingested: created=1 updated=0');
assert.deepEqual(calls.ingest[0], { mode: 'text', content: 'fact', scope });
await assert.rejects(() => ingestTool.invoke({ content: '' }));
await assert.rejects(() => ingestTool.invoke({ content: ['fact'] }));
assert.equal(calls.ingest.length, 1);
const memory = await createMemory({ client });
const readOnly = memory.toolsForUser('another-user');
assert.deepEqual(readOnly.map(tool => tool.name), ['memory_search']);
assert.deepEqual(memory.toolsForUser('another-user', { allowWrites: true }).map(tool => tool.name), [
  'memory_search', 'memory_ingest',
]);
await readOnly[0].invoke({ query: 'q', scope: { user: 'consumer-user' } });
assert.deepEqual(calls.search.at(-1).scope, { user: 'another-user' });
`;

const LANGCHAIN_AGENT = `
import { createAgent } from 'langchain';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage } from '@langchain/core/messages';

class ScriptedModel extends BaseChatModel {
  _llmType() { return 'smoke-test'; }

  bindTools(tools) {
    assert.deepEqual(tools.map(tool => tool.name), ['memory_search']);
    return this;
  }

  async _generate(messages) {
    const last = messages.at(-1);
    const message = last.type === 'tool'
      ? new AIMessage({ content: last.content })
      : new AIMessage({
        content: '',
        tool_calls: [{ name: 'memory_search', id: 'search', args: { query: 'seat preference' } }],
      });
    return { generations: [{ text: String(message.content), message }] };
  }
}

const agent = createAgent({ model: new ScriptedModel({}), tools: memory.toolsForUser('agent-user') });
const writesBeforeSearch = calls.ingest.length;
const result = await agent.invoke({ messages: [{ role: 'user', content: 'What seat do I prefer?' }] });
assert.equal(result.messages.at(-1).content, 'no relevant memories found');
assert.equal(calls.search.at(-1).query, 'seat preference');
assert.deepEqual(calls.search.at(-1).scope, { user: 'agent-user' });
assert.equal(calls.ingest.length, writesBeforeSearch);
`;

const MASTRA_CONSUMER = `
import assert from 'node:assert/strict';
import { createMemory, createMemoryTools } from '@atomicmemory/mastra';
import { Agent } from '@mastra/core/agent';
import { standardSchemaToJSONSchema, toStandardSchema } from '@mastra/core/schema';
${STUB_CLIENT}
const { searchTool, ingestTool } = createMemoryTools(client, { scope, defaultLimit: 3 });
assert.equal(searchTool.id, 'memory_search');
assertProviderSchema(standardSchemaToJSONSchema(toStandardSchema(searchTool.inputSchema)));
assert.deepEqual(await searchTool.execute({ query: 'q' }, {}), { context: 'no relevant memories found' });
await searchTool.execute({ query: 'q', limit: 9 }, {});
assert.deepEqual(calls.search.map((c) => c.limit), [3, 9]);
assert.deepEqual(calls.search[0].scope, scope);
// Mastra reports invalid input as an error result and must not reach the client.
const before = calls.search.length;
assert.equal((await searchTool.execute({ query: '' }, {})).error, true);
assert.equal((await searchTool.execute({ query: 'q', limit: 51 }, {})).error, true);
assert.equal((await searchTool.execute({ query: 'q', limit: 1.5 }, {})).error, true);
assert.equal(calls.search.length, before);
assert.deepEqual(await ingestTool.execute({ content: 'fact' }, {}), { created: 1, updated: 0 });
assert.equal(calls.ingest[0].mode, 'text');
assert.equal((await ingestTool.execute({ content: '' }, {})).error, true);
assert.equal(calls.ingest.length, 1);

const usage = { inputTokens: 2, outputTokens: 2, totalTokens: 4 };
function makeAgent(names, toolName, input) {
  const model = {
    specificationVersion: 'v2',
    provider: 'fixture',
    modelId: 'memory-qa',
    supportedUrls: {},
    async doGenerate({ prompt, tools }) {
      assert.deepEqual(tools.map(tool => tool.name).sort(), names);
      const result = prompt.find(message => message.role === 'tool');
      const content = result ? [{ type: 'text', text: JSON.stringify(result.content) }] : [{
        type: 'tool-call', toolCallId: 'memory', toolName, input: JSON.stringify(input),
      }];
      return { content, finishReason: result ? 'stop' : 'tool-calls', usage, warnings: [] };
    },
    async doStream() { throw new Error('Expected non-streaming model generation'); },
  };
  return new Agent({ id: 'fixture', name: 'Fixture', instructions: 'Use the memory tool.', model });
}
const memory = await createMemory({ client });
const searchAgent = makeAgent(['memory_search'], 'memory_search', { query: 'tea' });
const result = await searchAgent.generate('What tea?', {
  toolsets: { atomicMemory: memory.toolsForUser('another-user') },
  maxSteps: 2,
});
assert.match(result.text, /no relevant memories found/);
assert.deepEqual(calls.search.at(-1).scope, { user: 'another-user' });
assert.equal(calls.ingest.length, 1);

const saveAgent = makeAgent(['memory_ingest', 'memory_search'], 'memory_ingest', { content: 'Prefers oolong.' });
const saved = await saveAgent.generate('Remember only my tea preference from this conversation.', {
  toolsets: { atomicMemory: memory.toolsForUser('writer', { allowWrites: true }) },
  maxSteps: 2,
});
assert.match(saved.text, /"created":1/);
assert.deepEqual(calls.ingest.slice(1), [{ mode: 'text', content: 'Prefers oolong.', scope: { user: 'writer' } }]);
`;

const ADAPTERS = {
  langchain: {
    name: '@atomicmemory/langchain',
    directory: 'adapters/langchain',
    host: '@langchain/core',
    hostVersion: '0.3.80',
    consumer: LANGCHAIN_CONSUMER,
    strictPeers: true,
  },
  mastra: {
    name: '@atomicmemory/mastra',
    directory: 'adapters/mastra',
    host: '@mastra/core',
    hostVersion: '1.35.0',
    consumer: MASTRA_CONSUMER,
    // @mastra/core bundles legacy AI SDK packages that declare a Zod 3 peer, so a strict
    // peer install fails under any Zod 4 regardless of this adapter. The adapter's own
    // Zod range is covered by the versions the CI matrix chooses.
    strictPeers: false,
  },
};

function run(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' });
}

function readSettings() {
  const adapter = ADAPTERS[process.argv[2]];
  assert.ok(adapter, `usage: verify-adapter-zod-consumer.mjs <${Object.keys(ADAPTERS).join('|')}>`);
  const zod = process.env.ZOD_VERSION;
  const langchain = adapter === ADAPTERS.langchain ? process.env.LANGCHAIN_VERSION : undefined;
  if (langchain) {
    assert.ok(!zod, 'The LangChain quickstart installs without a direct Zod dependency');
  } else {
    assert.match(zod ?? '', ZOD_VERSION_PATTERN, 'ZOD_VERSION must be an exact 3.x or 4.x version');
  }
  return { adapter, zod, langchain, hostVersion: process.env.HOST_VERSION || adapter.hostVersion };
}

async function pack(directory, destination) {
  run('pnpm', ['pack', '--pack-destination', destination], join(root, directory));
  const manifest = JSON.parse(await readFile(join(root, directory, 'package.json'), 'utf8'));
  return join(destination, `${manifest.name.replace('@', '').replace('/', '-')}-${manifest.version}.tgz`);
}

async function installConsumer(consumer, settings) {
  const { adapter, zod, hostVersion, langchain } = settings;
  const adapterArchive = await pack(adapter.directory, consumer);
  const sdkArchive = await pack('packages/sdk', consumer);
  const dependencies = { [adapter.name]: `file:${adapterArchive}`, [adapter.host]: hostVersion };
  if (zod) dependencies.zod = zod;
  if (langchain) dependencies.langchain = langchain;
  await writeFile(join(consumer, 'package.json'), JSON.stringify({
    type: 'module',
    dependencies,
    pnpm: { overrides: { '@atomicmemory/sdk': `file:${sdkArchive}` } },
  }));
  const peerFlag = adapter.strictPeers ? ['--strict-peer-dependencies'] : [];
  run('pnpm', ['install', '--ignore-scripts', ...peerFlag], consumer);
}

function runConsumerCheck(consumer) {
  execFileSync(process.execPath, ['./check.mjs'], {
    cwd: consumer,
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false' },
  });
}

function installedVersion(consumer, name) {
  const manifest = join(consumer, 'node_modules', name, 'package.json');
  return readFile(manifest, 'utf8').then((text) => JSON.parse(text).version);
}

async function main() {
  const settings = readSettings();
  const consumer = await mkdtemp(join(tmpdir(), `atomicmemory-${process.argv[2]}-zod-`));
  try {
    await installConsumer(consumer, settings);
    const check = settings.adapter.consumer + (settings.langchain ? LANGCHAIN_AGENT : '');
    await writeFile(join(consumer, 'check.mjs'), check);
    runConsumerCheck(consumer);
    const host = await installedVersion(consumer, settings.adapter.host);
    const zod = settings.zod ? `zod@${await installedVersion(consumer, 'zod')}` : 'no direct Zod dependency';
    console.log(`Packed ${settings.adapter.name} with ${zod} and ${settings.adapter.host}@${host}: provider schema and stub-client invocation passed.`);
    if (settings.langchain) {
      const langchain = await installedVersion(consumer, 'langchain');
      console.log(`LangChain ${langchain}: read-only, user-scoped createAgent quickstart passed.`);
    }
  } finally {
    await rm(consumer, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stdout ?? '', error.stderr ?? '', error.message);
  process.exit(1);
});
