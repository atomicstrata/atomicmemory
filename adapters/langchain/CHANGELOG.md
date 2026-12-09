# Changelog

## 0.2.0

- **Node.js 22 or newer is required.** The minimum was previously Node.js 20.
- Added `createMemory` for Cloud, local Core, and existing SDK clients.
  `toolsForUser` binds tools to the authenticated user and enables search by
  default. Memory writes require `{ allowWrites: true }`.
- Added support for LangChain 1.x. `createMemoryTools` and the existing search
  and ingest helpers remain available with LangChain Core 0.3.
- The adapter installs its own compatible Zod dependency. Applications no
  longer need to install Zod for the adapter or change their existing Zod version.
