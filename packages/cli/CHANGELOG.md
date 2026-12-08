# Changelog

## Unreleased

### Changed

- Runtime dependency `zod` moves from `^3.23.8` to `^4.6.7`. The published
  `config.schema.json` is now generated with Zod 4's own converter and is
  equivalent to the previous file (key order differs, and `propertyNames` now
  states `"type": "string"`).
- A clean install of this CLI still resolves Zod 3 transitively through
  `@atomicmemory/llmwiki` 1.1.0.

## 0.1.6 - 2026-09-24

### Changed

- Released in lockstep with `@atomicmemory/mcp-server` 0.1.6.

## 0.1.1 - 2026-05-14

### Fixed

- Fixed interactive dashboard commands reusing a provider-free startup state after launching from a bare `atomicmemory` invocation. Dashboard sessions now hydrate the saved profile and scope at startup, while plain provider-free commands such as `atomicmemory help` remain provider-free.

## 0.1.0 - 2026-05-14

### Added

- Initial public release of the AtomicMemory CLI.
