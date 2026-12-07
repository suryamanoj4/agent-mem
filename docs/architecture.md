# Architecture

## Goal

Give any coding-agent harness a durable, local memory layer with three distinct
kinds of memory and an approval-first learning loop.

The core is host-agnostic. OpenCode is the first adapter, not the architecture.
Other harnesses can use a CLI adapter or a future native adapter without changing
the core.

## Non-goals

- Syncing memory between machines in v1.
- Storing full conversation transcripts by default.
- Silently rewriting repository instruction files such as `AGENTS.md`.
- Replacing the host's own session history.
- Running an LLM in the background without explicit configuration and cost
  controls.

## Memory planes

| Plane        | Entity             | Nature                                         |
| ------------ | ------------------ | ---------------------------------------------- |
| Episodic     | `Decision`         | Append-only record of what happened and why    |
| Semantic     | `MemoryEntry`      | Small, curated current beliefs and preferences |
| Procedural   | `Skill`            | Reusable `SKILL.md` workflow                   |
| Change       | `LearningProposal` | A proposed mutation awaiting approval          |
| Context      | `ContextSnapshot`  | Exactly what was injected into a session       |
| Coordination | `Lock`             | Temporary file/worktree ownership              |

A decision is not a memory entry. A memory entry is not a skill. Promotion from
one plane to another is an explicit learning action.

## Memory scopes

| Scope        | Visibility          | Default write policy                  |
| ------------ | ------------------- | ------------------------------------- |
| `user`       | All projects        | User or approved proposal             |
| `agent`      | All projects        | Agent proposal; approval configurable |
| `project`    | Matching project    | Agent proposal; approval configurable |
| `workstream` | Matching workstream | Agent decisions/notes                 |

Rendering precedence:

1. Explicit current user instruction.
2. Project instructions already in the host prompt.
3. User memory.
4. Project memory.
5. Global Cairn memory.
6. Workstream decisions.
7. On-demand search results.

Conflicts are surfaced, not silently merged. `supersedes_id` records intentional
replacement.

### Read and proposal isolation

Project identity is the canonical host session directory unless the adapter
`projectKey` option or `CAIRN_PROJECT` overrides it. Cairn does not perform git
worktree or repository-root discovery; callers that need a stable key across a
move or temporary workspace must supply one. The CLI uses `--project`, then
`CAIRN_PROJECT`, then `realpath(cwd)`.

- `user` and `agent` memory are global and intentionally injected everywhere.
- `project` memory and proposals require an exact `projectKey` match.
- `workstream` memory and proposals require an exact session match.
- Unbound status and search queries exclude every workstream.
- Proposal listing, approval, and rejection are scoped before the adapter or
  CLI can resolve them. `--all` is an explicit CLI administrative escape.
- Review suppresses exact duplicates of pending, approved, applied, and rejected
  proposals, plus active memory entries with the same scope and content hash.

There is no separate task entity; the workstream is the task boundary. See
[docs/harness-integration.md](harness-integration.md) for the harness contract.

## Layers

```text
Host adapter
  tools, hooks, commands, skills, UI

Application services
  DecisionService, MemoryService, SkillService, LearningService,
  ReviewService, ContextAssembler, LockService

Domain
  entities, value objects, policies

Ports
  stores, privacy, clock, IDs, projections, doc adapters, review executor

Adapters
  SQLite, filesystem, host-specific integrations
```

The domain and application layers must not import host SDKs.

## Context assembly

The context hook renders a bounded, trust-labeled snapshot:

1. User profile.
2. Project memory.
3. Global Cairn memory.
4. Workstream decisions.
5. Active locks.
6. Small usage/proposal note.

Defaults are intentionally small:

| Section              | Budget                       |
| -------------------- | ---------------------------- |
| User profile         | ~1,400 chars                 |
| Global memory        | ~2,200 chars                 |
| Project memory       | ~3,000 chars                 |
| Workstream decisions | ~5,000 chars                 |
| Locks                | ~500 chars                   |
| Total                | ~8,000 chars plus a hard cap |

Overflow drops the oldest/lowest-priority workstream decisions first. The user
profile is never silently dropped.

### Always-on operating protocol

Each adapter may append a compact, static operating protocol to the system
context next to the snapshot. In the OpenCode adapter this is a versioned
constant injected from the `session.context` hook, not part of
`ContextSnapshot.renderedText`.

The protocol keeps Cairn proactive: the model is told to use the snapshot
silently, record durable preferences and project conventions with the narrowest
scope, record decisions, add verified corrections to managed-skill overlays,
leave external skills untouched, and acquire and release locks around shared
edits. It also tells the model to call Cairn tools itself rather than asking the
user to do so. Because it lives outside the snapshot, changing the protocol does
not require `/memory-refresh` and refreshing memory does not duplicate it.
Protocol injection does not change approval defaults: project memory, agent
memory, skill base changes, and overlay merges still produce proposals unless
the user has explicitly configured automatic approval. The model still decides
whether a durable signal occurred; the protocol cannot force a tool call.

### Frozen snapshots

A snapshot is rendered once per `(host_session_id, agent)` and reused for the
rest of the session. This preserves the prompt prefix cache and prevents another
agent's mid-session write from destabilizing the prompt.

- `ContextSnapshot` stores the rendered text and hash.
- Tool responses show live memory state.
- A refresh command forces a new snapshot.
- Compaction receives a short durable digest as a backup.
- A fork inherits the parent's snapshot; locks are not copied.
- `live` mode is available as an explicit opt-in.

### Trust wrapper

Memory is data, not instructions. The snapshot is wrapped and labeled:

```xml
<cairn_memory version="42" trust="mixed">
  <user_profile trust="user">...</user_profile>
  <project_memory trust="approved">...</project_memory>
  <workstream_decisions trust="untrusted">...</workstream_decisions>
</cairn_memory>
```

Delimiters are escaped or nonce-protected, control characters are stripped, and
each section is capped.

## Learning loop

```text
capture -> classify -> propose -> approve -> apply -> inject -> evaluate
```

### Capture

Sources:

- Explicit user commands.
- Explicit correction language ("always", "never", "from now on", "prefer").
- Repeated successful workflows.
- Non-trivial error resolutions.
- Outdated or incomplete skills.
- Discovered project conventions.

### Classify

| Signal                            | Destination                        |
| --------------------------------- | ---------------------------------- |
| Identity, tone, verbosity         | `user` memory                      |
| Environment, cross-project lesson | `agent` memory                     |
| Repo convention or command        | `project` memory or a doc proposal |
| Repeatable workflow               | skill proposal                     |
| Improvement to an existing skill  | skill overlay update               |
| Proven overlay                    | `skill_merge` proposal             |
| What happened                     | decision                           |
| Secret or transient failure       | nowhere                            |

### Propose and approve

A proposal includes the target, base version/hash, diff or content, evidence,
confidence, source, and the project/workstream it belongs to. Proposals are
deduplicated and become stale if the base changed. Denied proposals are retained
as `rejected`; a failed apply is reopened to `pending`, and exact rejected facts
are not re-proposed by review.

Default policy:

| Change                | Default                                                |
| --------------------- | ------------------------------------------------------ |
| User profile          | Explicit user statement may apply; agent proposals ask |
| Global/project memory | Approval required; auto-apply opt-in                   |
| Skill create/patch    | Approval required; auto-apply opt-in                   |
| Skill overlay update  | Automatic when overlays are enabled; base is unchanged |
| Skill overlay merge   | Approval required; auto-apply opt-in                   |
| Skill archive         | Approval required                                      |
| Repository docs       | Proposal only                                          |
| Decision append       | Automatic when the agent records one                   |

### Review

Review is behind a `ReviewExecutor` port:

- Heuristic review with no model call.
- Model-assisted review using a conversation digest.
- Cheap model, token caps, and run accounting where configured.

The default is `suggest` plus a manual review command. No silent writes.

## Skills

Skills are standard `SKILL.md` documents with progressive disclosure.

- Existing global skills are external/read-only by default.
- Managed skills live under a dedicated namespace.
- Every managed skill has a version, content hash, and revision history.
- Updates are applied atomically and projected into the host's skill registry.
- Skills are archived rather than silently deleted. Purging archived skills is an
  explicit cleanup action.
- A lock prevents the learning loop from modifying a protected skill.
- The linter warns about missing frontmatter, missing standard sections,
  description length, body size, and unfinished markers. Privacy inspection
  handles secrets and prompt injection before linting.

### Layered skill upgrades

Managed skills have an immutable approved base and a separate live overlay.

```text
approved base SKILL.md
        +
active overlay (bounded, unverified, no frontmatter)
        =
effective SKILL.md loaded by the host
```

The overlay is where day-to-day learning accumulates. It is reversible, cannot
change the skill name or description, and is always composed after the base.

Overlay edits are bounded:

- `add` appends a refinement.
- `replace` swaps one exact, unique substring.
- `remove` deletes one exact, unique substring.
- Removing the last entry expires the overlay and restores the base projection.
- Ambiguous or missing `oldText` is rejected rather than guessed.

When an overlay has enough evidence and age, consolidation builds a merged
document and creates a `skill_merge` proposal. The readiness gate also enforces
a maximum overlay size and blocks unfinished or oversized merged content unless
a user forces the merge. Approval writes a new base version, records a revision,
marks the overlay `merged`, and removes the unverified markers. A rejected merge
returns the overlay to `active`, keeping the learned content as negative feedback
without leaving it stuck in a `ready` state. Rejected or expired overlays never
modify the base.

The SQLite control plane stores overlays in `skill_overlays`; only the generated
effective `SKILL.md` is projected to the host.

### Archived skill cleanup

Archiving moves a managed skill out of the active registry while preserving its
content and `archived_path`. Archived skills are never removed by normal skill
updates.

Cleanup is a separate explicit operation:

- It previews candidates by default; applying requires an explicit flag or tool
  input.
- Only archived managed skills are eligible.
- Candidates can be filtered by age, scope, or ID.
- Applying removes the archived file and database row.
- Active, locked, and failed/partial cleanup targets are never silently removed;
  missing files are tolerated.

The CLI exposes `cairn skills cleanup`, the OpenCode adapter exposes
`cairn_skill_cleanup` and `/skill-cleanup`, and the core service exposes the
same operation for other hosts.

## Project instruction files

`AGENTS.md` and equivalent files are human/project-owned. `cairn` does not
write them by default.

- User preferences go to user memory.
- Agent lessons go to agent/project memory.
- Procedures go to skills.
- Project conventions can be proposed as a separate diff.
- If generated instructions are desired, use a dedicated generated file added to
  the host's instruction configuration, or an explicitly approved managed block.

## Storage

SQLite is the control plane: memory entries, skills, skill overlays, revisions,
proposals, review runs, snapshots, locks, and audit records.

Markdown is a projection/runtime artifact:

- `USER.md` — optional user-profile projection.
- `MEMORY.md` — optional cairn projection.
- `SKILL.md` — required runtime artifact for host skill discovery.

SQLite settings:

```sql
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
```

The SQLite driver is a port:

- `node:sqlite` under Node.
- `bun:sqlite` under Bun.
- HTTP adapter only if embedded SQLite is unavailable.

`cairn backup` takes a consistent online copy with `VACUUM INTO`. Restoring
requires stopping all writers, replacing `cairn.db`, removing stale `-wal` and
`-shm` sidecars, and reopening so migrations can run.

## Concurrency

- Writes use `BEGIN IMMEDIATE`.
- Locks use an atomic `INSERT ... ON CONFLICT` upsert with expiry.
- Paths are normalized relative to a canonical worktree.
- Lock scope is `(worktree, relative_path)`.
- Tool-call retries use idempotency keys.
- Memory and proposals use optimistic version checks.
- A maintenance lease ensures one reviewer/curator at a time.
- `PRAGMA data_version` invalidates cross-process caches.

### Locks

Locks are adapter-enforced coordination, not a filesystem permission system.

- The OpenCode adapter checks locks in the structured tool pre-execute hook for
  write/edit/patch tools and renews owned locks after the tool call.
- Advisory locks are visible but allow writes. Strict locks reject a structured
  write when another session owns the path.
- Arbitrary shell commands, scripts, package managers, git operations, and edits
  made outside the host are not intercepted.
- Paths outside the project root are not forced through the project lock scope.
- Strict mode is not an OS sandbox. Use OS or container isolation when
  untrusted code can execute on the machine.

## Security and privacy

- Privacy policy runs in the core before every write and before injection.
- `.mcpignore` compatibility and a memory-specific ignore file.
- Secret detection and redaction for summaries, diffs, tags, skills, and memory.
- Prompt-injection scanning, invisible Unicode removal, and length caps.
- Untrusted memory is clearly labeled and never treated as instructions.
- User profile writes require user action or approval.
- Repository docs require an explicit proposal and approval.
- Audit records support rollback and forgetting.

## Host adapters

An adapter is responsible for:

- Resolving host session, agent, project, worktree, and model identity.
- Registering tools, hooks, commands, and skills.
- Injecting the frozen snapshot and the static operating protocol.
- Intercepting structured edit/write/patch tools for lock enforcement (not
  arbitrary shell execution).
- Capturing activity and review signals.
- Presenting proposal diffs and approvals.

The core must be usable from a CLI, a plugin host, or an embedded SDK.

## V1 scope

- Embedded TypeScript core.
- SQLite storage.
- OpenCode adapter.
- Generic CLI adapter.
- Decisions, memory, proposals, skills, and frozen context.
- Manual approval flows.
- Optional model-assisted review behind configuration.

MCP and the legacy Go implementation are not part of v1. A compatibility adapter
can be added later if a target harness requires one.
