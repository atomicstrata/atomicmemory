# AtomicMemory CLI (`am`)

First-party CLI for **AtomicMemory Cloud** — browser login, org/project/API-key
management, Connected Local linking, and memory operations.

Phase 2 ships prebuilt **`am`** binaries. End users install with one command;
contributors can still build from source.


Machine-readable `--version` JSON and latest-version discovery are documented in [`VERSION.md`](./VERSION.md) (ATO-1844).
```bash
curl --proto '=https' --tlsv1.2 -fsSL https://get.atomicstrata.ai/install.sh | sh -s -- --init
```

The installer invokes the installed binary directly for onboarding. If it adds
`am` to PATH, open a new terminal before subsequent `am` commands or use the
shell-specific activation command it prints. It always checks `SHA256SUMS`.
Default `auto` mode also verifies the GitHub build attestation when `gh` is
installed and authenticated; if `gh` is unavailable or logged out, installation
continues with a checksum-only warning.

To require provenance verification and fail before installation when GitHub
authentication is unavailable:

```bash
curl --proto '=https' --tlsv1.2 -fsSL https://get.atomicstrata.ai/install.sh | AM_VERIFY_ATTESTATION=1 sh -s -- --init
```

Authenticate first with `gh auth login`, or provide `GH_TOKEN` in automation.

Canonical artifacts live on [GitHub Releases](https://github.com/atomicstrata/atomicmemory/releases)
(checksums + build provenance). The domain above is a mirrored convenience
channel with the same digests; verify either against `SHA256SUMS` as shown
below.

Contributors (from source):

```bash
cargo install --path crates/cli --force
am --help
```

## Update

Available in **am 0.4.0 and later**. On earlier versions, rerun the installer
(the subcommand is unrecognized before 0.4.0).

Production installs (`am --version` reports `"env":"production"`) can replace
themselves from the public mirror:

```bash
am update --check
am update
```

`am update` reads `https://get.atomicstrata.ai/version.json`, downloads
`cli/vX.Y.Z/am-X.Y.Z-<target>.tar.gz`, and checks `SHA256SUMS` before replacing
the binary. It refuses a document or staged binary whose `env` is not
`production`. It honors `AM_VERIFY_ATTESTATION` the same way as the installer:
`1` requires a GitHub artifact attestation and fails closed without `gh`,
`auto` verifies when `gh` is authenticated and otherwise prints a
checksum-only warning on stderr (suppressed by `--quiet`), and `0` stays
checksum-only. Downloads are https-only, follow redirects only within
`get.atomicstrata.ai`, and are size-capped. The new binary is staged and
probed in a private directory beside the installed one, so a `noexec` `/tmp`
does not block the update. It does not ask for a password. If the install
directory is not writable, it exits with the install command above. On
platforms without a published build, `am update --check` fails with the same
unsupported-platform error as `am update`.

Dev, internal, and canary builds refuse `am update`. Dev builds reinstall with
`cargo install --path crates/cli --force`. Internal and canary builds reinstall
from your internal channel (see `scripts/install-cli-internal.sh`). This
command is not the idle upgrade gate (ATO-1843).

This is the **CLI** (`am`): auth, org/project/key, connect, instance,
slm, memory, migrate, doctor, integrate (MCP), lifecycle hooks, and `am update`.

Consolidation of the npm `@atomicmemory/cli` package into `am` is **in
progress**: `am` covers Cloud, memory, MCP integration, and lifecycle hooks,
while `atomicmemory` remains published for `import --type llmwiki` and legacy
workflows. Maintainer-only npm surfaces (`validate`, Ink TUI, experimental
stubs) are not ported.

## Verify your download

```bash
ver=0.2.0
target=aarch64-apple-darwin
base="https://github.com/atomicstrata/atomicmemory/releases/download/cli-v${ver}"
curl -fsSLO "${base}/am-${ver}-${target}.tar.gz"
curl -fsSL  "${base}/SHA256SUMS" | shasum -a 256 -c --ignore-missing
```

For manual provenance verification with an authenticated GitHub CLI:

```bash
gh attestation verify "./am-${ver}-${target}.tar.gz" \
  --repo atomicstrata/atomicmemory \
  --signer-workflow atomicstrata/atomicmemory/.github/workflows/release-cli.yml \
  --source-ref "refs/tags/cli-v${ver}"
```

## Quick start

The onboarding installer above runs plain `am init`, whose default path is
Hosted Cloud. It signs in, selects a managed project, reuses a working
project-bound credential or provisions this installation's
`am-cli-<12-hex>` key, saves the active Cloud profile, and leaves the CLI ready
to use:

```bash
am memory ingest "I prefer aisle seats when flying."
```

Interactive `am init` runs browser login (OAuth), bootstraps a personal
workspace when needed, and offers:

- **Hosted Cloud** — option 1/default; managed memory with no Docker or OpenAI
  key. One project is selected automatically; multiple projects are prompted.
- **Connected Local** — option 2; links a Local project and can start Core in
  Docker (`--no-instance` to skip). Select it explicitly with `am init --local`.

`--project <id-or-slug>` is type-aware. A Cloud project completes Hosted Cloud
configuration; a Local project follows the existing Local workflow. `--cloud`
and `--local` assert the expected type, and ambiguous case-insensitive slugs
must be replaced with a unique project ID:

```bash
am init --project <id-or-slug>
am init --cloud --project <cloud-id>
am init --local --project <local-id>
```

Plain non-interactive `am init --yes` also follows Hosted Cloud. Local
automation must be explicit and provide `OPENAI_API_KEY` when starting Core:

```bash
am init --yes --project <cloud-id>
OPENAI_API_KEY=sk-... am init --local --yes
am init --local --slm --yes
```

`am init --local --slm` is the one-shot Connected Local SLM path: it creates a
local profile, installs `am-slm` if needed, pulls Qwen + Nomic + `am-slm-core`
(~1.7GB; `--yes` confirms), starts host Metal SLM, and starts Core Docker
without an OpenAI key. Apple Silicon macOS only.

### Provider switching and recovery

Use `--provider openai|slm` with `am init --local`, `am connect --project`, or
`am instance start`. `--slm` remains shorthand for `--provider slm`; combining
them is an error. Omitting both reuses the project's saved provider; new
installations use OpenAI.

```bash
am --profile local instance start --provider slm --yes
am --profile local instance start --provider openai
am --profile local doctor --smoke
```

Each Cloud origin, project, and provider has separate persistent data and Core
credentials. Switching prepares the target provider before replacing the one
active managed Core container. Switching back reopens its existing dataset;
memories are not copied or re-embedded. Recognized legacy storage is retained;
unidentified volumes are preserved without being assigned to a provider.

Connected Local supports HTTP loopback addresses such as
`http://127.0.0.1:17352`. Core retains its internal port; the CLI uses the
configured host port for binding and health checks. Unsupported managed
addresses fail before startup.

Model downloads report file names, bytes, totals when available, and cache
hits. After interruption, rerun the same command: completed cache entries stay
in place and readiness is checked again. Quiet mode suppresses progress; JSON
stdout contains machine-readable results.

Init reports verification as `passed`, `failed`, `deliberately_skipped`, or
`not_run`. Attempted verification failures exit nonzero even when configuration
was saved. Follow the receipt's profile-specific recovery command. SLM
verification exercises full extraction and retrieval, then removes its test
memories. Cloud membership or scope errors must be corrected before retrying;
the CLI does not rotate credentials in response to those errors.

`am instance remove` preserves datasets. `am instance remove --purge-data --yes`
deletes only the selected dataset after ownership checks.
`am instance start --provider slm --slm-reset-data --yes` explicitly resets the
selected SLM dataset. Neither command is needed for ordinary provider switching.

With no Cloud projects, interactive init opens onboarding and polls every two
seconds for up to ten minutes, then resumes after project creation. Without a
TTY or under `--yes`, it prints the onboarding URL and exact `am init` recovery
command and exits nonzero instead of waiting for browser work.

Hosted credentials are stored under `hosted-cloud-<project-id>`, so switching
projects does not discard earlier secrets. A stored key is reused only when its
Cloud origin and project binding match and `MemoryClient::health()` succeeds.
When replacement is necessary, the CLI derives a stable 12-character lowercase
hex suffix from a random installation ID stored in `config.toml`. It rotates
only the exact `am-cli-<12-hex>` key for this installation and creates it when
absent. It never rotates a legacy unsuffixed `am-cli` key or another
installation's suffix. Non-authentication probe or key-list errors fail closed
without rotating or creating a key.

If API-key quota is full, init preserves the previous default profile, does not
rotate or revoke unrelated keys as recovery, and prints the project dashboard
plus exact `am key list`, `am key revoke`, and `am init --project` recovery
commands.

Hosted Cloud profiles activated by `am init` are marked `hosted_cloud_managed =
true` in the profile config and use the saved `amc_` key. Pre-marker init
profiles without that field still match the init credential contract
(`api_key_ref = hosted-cloud-<project-id>` with the same `project_id`) and
prefer the stored key. Hand-created Cloud profiles are marked
`hosted_cloud_managed = false` and honor explicit `ATOMICMEMORY_API_KEY` exports
even when the profile or credential ref is named `hosted-cloud-*`. A stale
shell export is ignored for init-managed profiles unless you set
`ATOMICMEMORY_API_KEY_FORCE=1` for a one-off override.

### Connected Local manual steps (equivalent to `am init --local`)

```bash
am auth login
am link local --name local --local-url http://127.0.0.1:17350
am instance start
# SLM instead of OpenAI (Apple Silicon):
# am instance start --slm --yes
```

`am instance start` auto-provisions a Cloud `amc_` key when needed and injects a
local `CORE_API_KEY` into the managed container (reused from the state volume on
later starts). Local `am memory *` / smoke prefer that persisted Core key over a
Cloud-minted JWT.

Cloud key policy for Connected Local uses the same installation identity. If a
working key is already stored locally it is reused; otherwise the CLI rotates
only `connected-local-runtime-<12-hex>` for this installation and creates it
when absent. Legacy unsuffixed keys and other installations' suffixes are never
automatic rotation or quota-recovery candidates. Independently configured
machines therefore keep independent credentials.

### Token fallback

On a remote or headless host, prefer device login (refreshable Cloud session):

```bash
am auth login --device
```

Paste a dashboard session JWT only for a short session (no refresh token):

```bash
am auth login --token "eyJ..."
```

`--no-browser` uses the same device flow as `--device`.
## Defaults

| Setting | Default |
|---------|---------|
| API URL | `https://api.atomicstrata.ai` |
| Core image | `ghcr.io/atomicstrata/atomicmemory-core:latest` |
| OAuth issuer | `https://clerk.atomicstrata.ai` |

The public binary is **production-only**. Override the API URL with
`--base-url`, a profile `base_url`, or `ATOMICMEMORY_API_URL`. For
non-production Cloud URLs you must also supply OAuth credentials (flags,
profile, or env) — the CLI will not silently use production OAuth against a
custom host.

## Non-production Cloud (contributors / internal)

Use a local profile on your machine (not committed to git):

```toml
[profiles.staging]
base_url = "https://api.staging.example.com"
kind = "cloud"

[oauth]
issuer = "https://your-clerk-issuer.example.com"
client_id = "your_oauth_client_id"
```

```bash
am --profile staging auth login
```

Or pass flags explicitly:

```bash
am --base-url https://api.staging.example.com \
  auth login --issuer https://your-clerk-issuer.example.com \
  --client-id your_oauth_client_id
```

## Command groups

| Group | Purpose |
|-------|---------|
| `init`, `auth`, `config` | First-run setup, login, profiles |
| `org`, `project`, `key` | Cloud control plane |
| `memory` | Ingest (`--mode text\|messages\|verbatim`), search, **package**, list, get, delete |
| `hooks` | Lifecycle hooks for Codex and Claude Code (complements `integrate` MCP) |
| `connect`, `instance`, `link` | Connected Local + Docker Core |
| `slm` | Host Metal SLM runtime (`am slm install|start|models pull`); `am init --local --slm` |
| `integrate` | Install AtomicMemory MCP into Cursor, Claude Code, Codex, and OpenCode |
| `trace`, `usage`, `overview` | Observability |
| `migrate` | Export/import local Core memories |
| `doctor`, `health` | Diagnostics |

Run `am <command> --help` for flags.

### Host MCP integration

After plain `am init` or `am init --local`, the selected project and API key are
already active. Wire AtomicMemory into agent hosts (global user config only in
v1):

```bash
am integrate detect
am integrate --yes --global --host cursor --host claude-code --host opencode
am integrate doctor
am integrate uninstall --host cursor
```

Installs set `ATOMICMEMORY_SCOPE_LOCK=true` in the generated MCP server env and
pin `@atomicmemory/mcp-server@0.1.6`. Project-scoped configs (for example
`.cursor/mcp.json` in a repo) are not supported yet — use global install only.
OpenCode uses its V2 global `mcp.servers.atomicmemory` configuration under
`$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`.
An OpenCode project-level `opencode.json` or `opencode.jsonc` takes precedence
over this global entry; project-scoped OpenCode installs are not supported yet.
`--dry-run` prints planned writes without mutating host files. In non-interactive
sessions, pass `--yes` and/or explicit `--host` before mutating configs.
Interactive wizard progress and next-step hints go to stderr; human install
summaries (and `-o json` reports) go to stdout.

### Lifecycle hooks (Codex / Claude Code)

`am integrate` installs MCP tools. `am hooks` installs **lifecycle** automation
(prompt context injection, compact/stop verbatim ingest) without a tool call:

```bash
am hooks install --host codex
am hooks install --host claude-code
am hooks doctor --host codex
am hooks run user-prompt-submit --host codex   # invoked by host config
```

Pick **either** the Claude Code plugin shell hooks (rich path) **or** `am hooks`
(three-event alternate) — not both on the same events.

### Memory package and agent output

```bash
am memory ingest "I prefer aisle seats" --mode text
am memory package "recent implementation context" --token-budget 1200
am --agent memory search "release policy" --limit 5
```

Global scope flags: `--scope-user`, `--scope-agent-id`, `--scope-namespace`,
`--scope-thread` (or matching `ATOMICMEMORY_SCOPE_*` env vars).

## Configuration

Config and credentials live under the OS application support directory
(macOS: `~/Library/Application Support/ai.atomicstrata.atomicmemory/`).

Common environment variables:

| Variable | Purpose |
|----------|---------|
| `ATOMICMEMORY_PROFILE` | Active profile name |
| `ATOMICMEMORY_API_URL` | Cloud API base URL |
| `ATOMICMEMORY_API_KEY` | Override stored `amc_…` key |
| `ATOMICMEMORY_OAUTH_ISSUER` | OAuth issuer for custom Cloud URL |
| `ATOMICMEMORY_OAUTH_CLIENT_ID` | OAuth client ID for custom Cloud URL |
| `ATOMICMEMORY_CORE_IMAGE` | Core Docker image override |
| `OPENAI_API_KEY` | Required for `am instance start` |
| `AM_TELEMETRY=0` | Disable activation telemetry |
| `RUST_LOG` | Log filter, e.g. `RUST_LOG=debug` or `RUST_LOG=am_cloud_client=debug` |

Opt out with `--no-telemetry` per command or set `AM_TELEMETRY` to `0`, `false`
or `off`. Opting out discards any pending first-memory event.

A production release configured with a public PostHog project token sends
`first_real_memory_created` by default on the first successful non-smoke ingest
that stores data. The event uses an installation ID even when you are signed in.
It includes the CLI source, version and mode and disables person profile processing.
It excludes user, organization and project IDs, memory contents, email and
authentication credentials. Retries preserve the installation ID, event ID and
original timestamp. The CLI discards incompatible queued events from older builds.

`AM_POSTHOG_KEY` takes precedence over `NEXT_PUBLIC_POSTHOG_KEY`, then the
release token. Other activation events always require a runtime project key.
Custom capture hosts require their own runtime key, except for loopback checks
on `http://127.0.0.1:<port>`. Local, debug and unconfigured builds send nothing
without a runtime key.

## Output

Structured commands honor `--output table|json` (both currently emit JSON on
stdout; human status text goes to stderr). A few commands are raw by design and
ignore `--output`: `am connect env` (shell-export blocks), `am instance logs`
(container log stream), and `am auth token` / `am connect token --print-token`
(the bare token, for piping).

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | General error |
| 2 | Authentication / authorization |
| 3 | Network / timeout |
| 4 | Cloud HTTP error response |

## Logging

Logs go to stderr, so they never mix into piped `--output json` results.
`-v` raises the level to info, `-vv` to debug, `-vvv` to trace. `RUST_LOG`
overrides the flag when you need per-target filters:

```bash
am -vv instance start
RUST_LOG=am_cloud_client=debug am project list
```

## Diagnostics

```bash
am auth doctor
am doctor
am connect doctor
```

## License

Apache-2.0 — see the repository root `LICENSE`.
