# Roadmap

This is a delivery sequence, not a promise of dates.

## Current status

- Phases 0–3 are implemented for the TypeScript core and the OpenCode adapter.
- Phase 4 is implemented: lock guard, lock heartbeat renewal, activity logging,
  idle review, external skill indexing, model-assisted review, review-driven
  managed skill proposals, layered skill overlays with bounded add/replace/remove
  edits and approval-gated consolidation, compaction digests, and fork snapshot
  inheritance are in place.
- Phase 5 is in progress: the generic CLI adapter supports status, context,
  backup, memory, proposal approval, managed-skill administration,
  archived-skill cleanup, an idempotent importer for legacy decision databases,
  and one-command OpenCode setup via `install.sh` or `cairn setup opencode`. The
  `0.1.0-alpha.2` packages are published on npm and the release workflow is in
  place; npm publication remains a manual, token-gated step. A second host
  adapter is still open.
- The OpenCode adapter has end-to-end coverage for tools, hooks, commands,
  memory, decisions, locks, managed skills, layered overlays and consolidation,
  archived-skill cleanup, review proposals, compaction, fork, and idle behavior.

## Phase 0 — Fresh foundation

- Reset repository history and remove the legacy Go/MCP implementation.
- Establish the TypeScript workspace, CI, license, and contribution files.
- Document the architecture and decision records.

## Phase 1 — Core domain and storage

- Decision, memory, skill, proposal, review, snapshot, and lock entities.
- SQLite adapter with migrations, FTS5, WAL, and atomic lock acquisition.
- Privacy policy and secret redaction in the write path.
- Conformance tests and schema fixtures.

## Phase 2 — Application services

- `DecisionService` for workstream decisions.
- `MemoryService` with budgets, deduplication, patching, and revisions.
- `SkillService` for managed skills, revisions, linting, overlays, and merges.
- `LearningService` with proposal/approval state machine.
- `ContextAssembler` with trust labels and frozen snapshots.

## Phase 3 — OpenCode adapter

- Actor and workstream identity from host context.
- Namespaced memory tools.
- `session.context` injection.
- Commands for status, proposals, approval, refresh, and binding.
- Managed skill registration.
- No model-supplied actor IDs.

## Phase 4 — Lifecycle and learning

- Lock guard for edit/write/patch.
- Activity logging and lock heartbeat.
- Compaction digest.
- Idle nudges and review scheduling.
- Heuristic review, then optional model-assisted review.
- Layered skill overlays with bounded edits and approval-gated consolidation.
- Approval UI and audit/rollback.

## Phase 5 — Portability and polish

- Generic CLI adapter.
- One-command source installer and `cairn setup opencode` — implemented.
- Publish-ready `@cairn-dev/core`, `@cairn-dev/opencode`, and
  `@cairn-dev/cli` packages — implemented; npm publication requires registry
  authentication.
- Additional host adapters.
- RPC/UI surfaces for proposal review.
- Import from legacy decision databases — implemented as
  `cairn import legacy --from <db>`.
- Archived-skill cleanup with age/ID filters and dry-run preview — implemented
  in core, CLI, and the OpenCode adapter.
- Optional external user-model providers.
