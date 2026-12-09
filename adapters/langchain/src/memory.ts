/** Connect once to a memory backend and give each LangChain invocation user-scoped tools. */
import { createMemoryTools, type MemoryTools, type MemoryToolsClient } from './tools.js';

/** Use a Cloud project key from the server environment, local Core, or an initialized client. */
export type CreateMemoryOptions =
  | { backend: 'cloud' }
  | { backend: 'local'; url: string; apiKey: string }
  | { client: MemoryToolsClient };

/** Shared connection; request-specific tools bind the server-authenticated user. */
export interface Memory {
  toolsForUser(userId: string, options?: { allowWrites?: boolean }): MemoryTools['searchTool'][];
}

const MAX_USER_ID_LENGTH = 256;

/** Initialize the connection on a Node.js server. Search is the default permission. */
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
        throw new Error('Pass a valid authenticated user ID to the memory tools.');
      }
      const { searchTool, ingestTool } = createMemoryTools(client, { scope: { user: userId } });
      return policy?.allowWrites === true ? [searchTool, ingestTool] : [searchTool];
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
