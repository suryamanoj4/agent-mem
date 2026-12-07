# Changelog

All notable changes to Cairn are recorded here. The project follows
[Semantic Versioning](https://semver.org/) and this file follows the spirit of
[Keep a Changelog](https://keepachangelog.com/).

## [0.1.0-alpha.1] - 2026-12-07

First public alpha of the TypeScript rewrite. Interfaces may change before 1.0.

### Added

- Host-agnostic TypeScript core (`@cairn-dev/core`) with domain services, ports, and
  a SQLite adapter using WAL, FTS5, and schema migrations (current schema v6).
- Four memory scopes (`user`, `agent`, `project`, `workstream`) with separate
  character budgets, deduplication, revisions, and approval rules.
- Append-only workstream decisions with project/workstream isolation and
  full-text search.
- Approval-first learning proposals for memory, skills, and skill merges.
- Managed skills with linting, revisions, archived-skill cleanup, layered
  overlays, bounded add/replace/remove edits, and approval-gated consolidation.
- Frozen, bounded, trust-labeled context snapshots with refresh, compaction, and
  fork inheritance.
- Advisory and strict file locks with TTL expiry, heartbeat renewal, and
  worktree-scoped paths.
- Privacy filtering before durable writes and context egress: ignore patterns,
  prompt-injection detection, invisible-Unicode stripping, and secret redaction.
- OpenCode V2 adapter (`@cairn-dev/opencode`) exposing the `cairn` tool namespace,
  `/memory*` and `/skill*` commands, hooks, and managed skill projection.
- Generic CLI (`@cairn-dev/cli`) for status, context, memory, proposals, skills,
  legacy decision import, and OpenCode setup.
- `cairn backup [--output <path>]` using SQLite `VACUUM INTO` for consistent
  online backups.
- One-command source installer and project-scoped or global OpenCode setup.
- Migration-upgrade coverage that preserves existing data across schema
  upgrades.
- Alpha release workflow that checks, builds, and packs all three packages
  without publishing automatically.

### Changed

- Project identity is resolved per session from the host session directory,
  with the canonical project root as the default project key.
- The CLI default project key is the realpath of the current working directory.
- Setup is idempotent: installing the package removes managed local shims, and
  switching scopes warns about an existing opposite-scope shim.
- Managed skill creation is transactional: the database row is written first,
  unique-path conflicts become `ConflictError`s, and the row is removed if the
  file projection fails.
- Internal package pins track the exact `0.1.0-alpha.1` release.

### Security

- Durable agent/project memory and skill base changes require approval by
  default; workstream notes stay low-friction and session-local.
- Strict locks apply to structured write/edit/patch tools intercepted by the
  host adapter. They do not sandbox arbitrary shell commands.
- `@cairn-dev/core` has no runtime dependencies. The OpenCode adapter's transitive
  dependency advisories are documented in [SECURITY.md](SECURITY.md).

### Known limitations

See [Known limitations](README.md#known-limitations) for the current list,
including best-effort privacy filtering, structured-write-only lock coverage,
single-machine SQLite storage, and the upstream `@opencode/plugin` advisories.
