#!/usr/bin/env node
/**
 * @file Packed-consumer check for the LangChain and Mastra adapters.
 *
 * Both adapters build their tool schemas at runtime from the consumer's own
 * `zod` peer and advertise Zod 3 and Zod 4. The workspace only installs one
 * Zod major as a development dependency, so unit tests cannot show that the
 * other major works. This script packs the adapter and the SDK, installs them
 * into a clean consumer with an explicit `zod` version and a strict peer
 * check, builds the tools, reads the schema a model provider would receive,
 * and invokes the tools with an injected stub client.
 *
 * Usage: ZOD_VERSION=3.25.76 node scripts/ci/verify-adapter-zod-consumer.mjs <langchain|mastra>
 * Optional: HOST_VERSION overrides the pinned `@langchain/core` / `@mastra/core` version.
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
// \`full\` is false when the host drops string and range limits from the schema it
// sends to the model provider; the adapter still enforces them when the tool runs.
function assertProviderSchema(parameters, { full }) {
  assert.deepEqual(parameters.required, ['query']);
  assert.equal(parameters.properties.query.type, 'string');
  if (!full) {
    assert.ok(['integer', 'number'].includes(parameters.properties.limit.type));
    return;
  }
  assert.equal(parameters.properties.limit.type, 'integer');
  assert.equal(parameters.properties.query.minLength, 1);
  assert.equal(parameters.properties.limit.maximum, 50);
}
const zodMajor = Number(process.env.ZOD_MAJOR);
`;

const LANGCHAIN_CONSUMER = `
import assert from 'node:assert/strict';
import { createMemoryTools } from '@atomicmemory/langchain';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
${STUB_CLIENT}
const { searchTool, ingestTool } = createMemoryTools(client, { scope, defaultLimit: 3 });
const provider = convertToOpenAITool(searchTool).function;
assert.equal(provider.name, 'memory_search');
// @langchain/core 0.3 converts Zod 3 schemas completely, but drops limits and
// descriptions from Zod 4 schemas (checked with 4.0.0 through 4.6.7).
assertProviderSchema(provider.parameters, { full: zodMajor === 3 });
assert.equal(await searchTool.invoke({ query: 'q' }), 'no relevant memories found');
await searchTool.invoke({ query: 'q', limit: 9 });
assert.deepEqual(calls.search.map((c) => c.limit), [3, 9]);
assert.deepEqual(calls.search[0].scope, scope);
await assert.rejects(() => searchTool.invoke({ query: '' }));
await assert.rejects(() => searchTool.invoke({ query: 'q', limit: 51 }));
await assert.rejects(() => searchTool.invoke({ query: 'q', limit: 1.5 }));
assert.equal(await ingestTool.invoke({ content: 'fact' }), 'ingested: created=1 updated=0');
assert.equal(calls.ingest[0].mode, 'text');
await assert.rejects(() => ingestTool.invoke({ content: '' }));
`;

const MASTRA_CONSUMER = `
import assert from 'node:assert/strict';
import { createMemoryTools } from '@atomicmemory/mastra';
import { standardSchemaToJSONSchema, toStandardSchema } from '@mastra/core/schema';
${STUB_CLIENT}
const { searchTool, ingestTool } = createMemoryTools(client, { scope, defaultLimit: 3 });
assert.equal(searchTool.id, 'memory_search');
assertProviderSchema(standardSchemaToJSONSchema(toStandardSchema(searchTool.inputSchema)), { full: true });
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
  assert.match(zod ?? '', ZOD_VERSION_PATTERN, 'ZOD_VERSION must be an exact 3.x or 4.x version');
  return { adapter, zod, hostVersion: process.env.HOST_VERSION ?? adapter.hostVersion };
}

async function pack(directory, destination) {
  run('pnpm', ['pack', '--pack-destination', destination], join(root, directory));
  const manifest = JSON.parse(await readFile(join(root, directory, 'package.json'), 'utf8'));
  return join(destination, `${manifest.name.replace('@', '').replace('/', '-')}-${manifest.version}.tgz`);
}

async function installConsumer(consumer, settings) {
  const { adapter, zod, hostVersion } = settings;
  const adapterArchive = await pack(adapter.directory, consumer);
  const sdkArchive = await pack('packages/sdk', consumer);
  await writeFile(join(consumer, 'package.json'), JSON.stringify({
    type: 'module',
    dependencies: { [adapter.name]: `file:${adapterArchive}`, [adapter.host]: hostVersion, zod },
    pnpm: { overrides: { '@atomicmemory/sdk': `file:${sdkArchive}` } },
  }));
  const peerFlag = adapter.strictPeers ? ['--strict-peer-dependencies'] : [];
  run('pnpm', ['install', '--ignore-scripts', ...peerFlag], consumer);
}

function runConsumerCheck(consumer, zod) {
  const env = { ...process.env, ZOD_MAJOR: zod.split('.')[0] };
  execFileSync(process.execPath, ['./check.mjs'], { cwd: consumer, env, encoding: 'utf8', stdio: 'pipe' });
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
    await writeFile(join(consumer, 'check.mjs'), settings.adapter.consumer);
    runConsumerCheck(consumer, settings.zod);
    const zod = await installedVersion(consumer, 'zod');
    const host = await installedVersion(consumer, settings.adapter.host);
    console.log(`Packed ${settings.adapter.name} with zod@${zod} and ${settings.adapter.host}@${host}: provider schema and stub-client invocation passed.`);
  } finally {
    await rm(consumer, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stdout ?? '', error.stderr ?? '', error.message);
  process.exit(1);
});
