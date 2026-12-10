/** Connect once to AtomicMemory and create a Mastra tool set for each request. */
import { createMemoryTools, type MemoryTools, type MemoryToolsClient } from './tools.js';

/** Use a server-side Cloud project key, explicit local Core settings, or an initialized client. */
export type CreateMemoryOptions =
  | { backend: 'cloud' }
  | { backend: 'local'; url: string; apiKey: string }
  | { client: MemoryToolsClient };

/** Tools for one authenticated user. Saving is available only when enabled. */
export type UserMemoryTools = {
  memory_search: MemoryTools['searchTool'];
  memory_ingest?: MemoryTools['ingestTool'];
};

/** Shared connection with tools that can be passed to Mastra per request. */
export interface Memory {
  toolsForUser(userId: string, options?: { allowWrites?: boolean }): UserMemoryTools;
}

const MAX_USER_ID_LENGTH = 256;

/** Initialize a memory connection on a Node.js server. */
export async function createMemory(options: CreateMemoryOptions): Promise<Memory> {
  if ('window' in globalThis || !globalThis.process?.versions?.node) {
    throw new Error('Create AtomicMemory tools on the Node.js server.');
  }
  if (!options || typeof options !== 'object') {
    throw new Error('Choose a memory backend or pass an initialized client.');
  }
  if ('client' in options && ('backend' in options || 'url' in options || 'apiKey' in options)) {
    throw new Error('Pass an initialized client or backend settings, not both.');
  }
  const client = 'client' in options ? options.client : await openClient(options);
  if (typeof client?.search !== 'function' || typeof client?.ingest !== 'function') {
    throw new Error('Pass an initialized memory client with search and ingest methods.');
  }

  return {
    toolsForUser(userId, policy) {
      if (typeof userId !== 'string' || !userId.trim() ||
          userId.length > MAX_USER_ID_LENGTH || userId.trimStart().startsWith('project:')) {
        throw new Error('Pass a valid authenticated user ID to AtomicMemory.');
      }
      const { searchTool, ingestTool } = createMemoryTools(client, { scope: { user: userId } });
      return policy?.allowWrites === true
        ? { memory_search: searchTool, memory_ingest: ingestTool }
        : { memory_search: searchTool };
    },
  };
}

async function openClient(options: Exclude<CreateMemoryOptions, { client: MemoryToolsClient }>) {
  if (options.backend !== 'cloud' && options.backend !== 'local') {
    throw new Error('Choose a memory backend or pass an initialized client.');
  }
  if (options.backend === 'cloud' && ('url' in options || 'apiKey' in options)) {
    throw new Error('Core URL and token require the local backend.');
  }
  const config = options.backend === 'local' ? localConfig(options) : undefined;
  const { MemoryClient } = await import('@atomicmemory/sdk');
  const client = new MemoryClient(config);
  await client.initialize();
  return client;
}

function localConfig(options: Extract<CreateMemoryOptions, { backend: 'local' }>) {
  const apiUrl = typeof options.url === 'string' ? options.url.trim() : '';
  const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
  if (!apiUrl || !apiKey) throw new Error('Local Core requires its server URL and Core token.');
  return { providers: { atomicmemory: { apiUrl, apiKey, allowPrivateNetworks: true } } };
}
