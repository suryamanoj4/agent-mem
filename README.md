# Cairn

Persistent, host-agnostic memory and learning for coding agents.

> **Status: pre-1.0.** The core memory, skill, CLI, and OpenCode flows are
> implemented and tested. Interfaces may still change before 1.0.

Cairn gives coding agents a durable memory layer that survives sessions,
context compaction, and agent handoffs. It is designed around small curated
memory, explicit approvals, and reversible learning rather than silently
rewriting an agent's instructions.

The original Go/MCP implementation has been retired. The repository is now an
embedded TypeScript core with thin host adapters.

## What it does

| Layer         | Purpose                                                | Scope                            |
| ------------- | ------------------------------------------------------ | -------------------------------- |
| **Decisions** | What happened, why, and what changed                   | Workstream                       |
| **Memory**    | User preferences, project conventions, agent lessons   | User, agent, project, workstream |
| **Skills**    | Reusable `SKILL.md` procedures and learned refinements | Global or project                |
| **Locks**     | Advisory or strict coordination for files being edited | Worktree                         |
| **Context**   | A bounded, frozen snapshot injected into the session   | Host session                     |
| **Review**    | Detect corrections and propose safe durable learning   | Session                          |

The design is inspired by the write policy of
[Hermes Agent](https://hermes-agent.nousresearch.com): keep memory bounded,
inject a stable snapshot, require approval for durable changes, and keep project
instructions human-owned.

## Highlights

- **Persistent memory across sessions and agents.**
- **Four memory scopes** with separate budgets and approval rules:
  `user`, `agent`, `project`, and `workstream`.
- **Frozen context snapshots** with an explicit `/memory-refresh` path.
- **Compaction and fork support** so memory survives context compaction and
  inherited sessions.
- **Layered skill upgrades**: approved base skill plus a separate live overlay,
  consolidated only with approval.
- **Bounded overlay edits**: add, replace, and remove using a unique `oldText`.
- **Managed skill cleanup**: archived skills only, dry-run by default.
- **Workstream decisions** with full-text search.
- **Advisory or strict file locks** with TTL expiry and heartbeat.
- **Approval-first proposals** for memory, skill, and merge changes.
- **Privacy filtering** for secrets, ignore rules, invisible characters, and
  prompt-injection patterns.
- **Project and workstream isolation** across search, context, skills, proposals,
  locks, and decisions.
- **Host-agnostic core** with an OpenCode V2 adapter and a generic CLI.

## Repository layout

```text
packages/
  core/             Domain, services, ports, SQLite adapters, privacy, skills
  adapter-opencode/ OpenCode V2 plugin adapter
  adapter-cli/      Generic command-line adapter and installer
docs/
  architecture.md   System design and invariants
  roadmap.md        Delivery phases
  adr/              Architecture decision records
install.sh          One-command source installer
```

MCP is intentionally not part of the v1 architecture. It can return later as an
optional compatibility adapter if a target harness needs one.

## Install

### One command from source

```sh
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/cairn/main/install.sh | bash
```

The installer:

1. Clones the repository to `~/.local/share/cairn` (override with
   `CAIRN_SRC`).
2. Installs dependencies and builds the workspace.
3. Adds a launcher at `~/.local/bin/cairn` (override with
   `CAIRN_BIN_DIR`).
4. Creates `~/.cairn/config.json` and the SQLite database on first use.
5. Registers the OpenCode plugin through a local shim at
   `~/.config/opencode/plugins/cairn.ts`.

If `~/.local/bin` is not on your `PATH`, the installer prints the export line to
add to your shell profile. Then start a new OpenCode session.

### npm package

Once the packages are published:

```sh
npm install -g @cairn/cli
cairn setup opencode
```

`cairn setup opencode` registers the OpenCode plugin and initializes the
cairn home. To install the plugin separately:

```sh
opencode plugin add @cairn/opencode@latest
cairn setup opencode --skip-plugin
```

For a local checkout:

```sh
./install.sh
# or
cairn setup opencode --local-plugin "$PWD/packages/adapter-opencode"
```

### Setup options

```text
cairn setup opencode [options]

--scope global|project   Where to register the plugin (default: global)
--local-plugin <dir>     Register a built local plugin directory
--package <spec>         npm package spec (default: @cairn/opencode@latest)
--opencode-dir <dir>     OpenCode config dir (default: ~/.config/opencode)
--project-dir <dir>      Project root for project-scoped setup
--skip-plugin            Only create config/home, do not register the plugin
--force                  Replace an existing non-cairn plugin shim
--dry-run                Print the plan without writing files
```

Verify after setup:

```text
/memory                  # in an OpenCode session
cairn_status         # tool call
cairn status         # shell
```

## OpenCode adapter

The OpenCode V2 plugin is loaded from `packages/adapter-opencode` and exposes
tools under the `cairn` namespace.

### Tools

| Tool                      | Purpose                                             |
| ------------------------- | --------------------------------------------------- |
| `cairn_remember`          | Propose or apply a memory entry                     |
| `cairn_search`            | Search memory in the current project/workstream     |
| `cairn_context`           | Return the active snapshot or refresh it            |
| `cairn_decision_record`   | Record a workstream decision                        |
| `cairn_decision_search`   | Search decisions in the workstream                  |
| `cairn_lock`              | Acquire a file lock                                 |
| `cairn_unlock`            | Release a file lock                                 |
| `cairn_lock_status`       | Inspect active locks                                |
| `cairn_skill_list`        | List managed skills visible here                    |
| `cairn_skill_create`      | Propose a new managed skill                         |
| `cairn_skill_patch`       | Propose a new approved base revision                |
| `cairn_skill_archive`     | Archive a managed skill                             |
| `cairn_skill_learn`       | Append a bounded live overlay                       |
| `cairn_skill_edit`        | Add, replace, or remove overlay text                |
| `cairn_skill_overlay`     | Show active and historical overlays                 |
| `cairn_skill_consolidate` | Propose promoting overlay into the base             |
| `cairn_skill_cleanup`     | Preview or purge archived skills                    |
| `cairn_proposal_list`     | List proposals visible to this project              |
| `cairn_status`            | Show memory, proposal, snapshot, and project status |

### Commands

```text
/memory
/memory-refresh
/memory-prefer <text>
/memory-remember <text>
/memory-forget <id>
/memory-proposals
/memory-approve <id>
/memory-reject <id>
/memory-search <query>
/memory-review
/skill-list
/skill-archive <id>
/skill-cleanup [apply] [olderThanDays] [ids...]
/skill-learn <id> <guidance>
/skill-overlay <id>
/skill-consolidate <id>
```

## Memory model

Memory is intentionally small and curated. Default character budgets are:

```json
{
  "user": 1400,
  "agent": 2200,
  "project": 3000,
  "workstream": 5000
}
```

Scopes:

- **user** — global preferences that follow the user across projects.
- **agent** — global lessons and environment facts for the agent.
- **project** — conventions, commands, and gotchas for one project.
- **workstream** — notes tied to one named workstream or host session.

Approval is the default for durable change:

- Direct user writes can apply immediately.
- Agent and project memory create pending proposals by default.
- Skill base changes and merges create pending proposals by default.
- Workstream memory is the low-friction, session-local scope.
- Direct user `/memory-prefer` and `/memory-remember` writes are treated as
  explicit user intent.

Memory is injected as data, not instructions. Snapshots are wrapped in trust
labels and XML-escaped before entering the system prompt.

## Context snapshots

Each host session receives a bounded snapshot containing:

1. Global user memory.
2. Global Cairn memory.
3. Current project memory.
4. Current workstream memory and recent decisions.
5. Active locks.
6. Managed and external skill metadata.

Snapshots are **frozen by default**. A session keeps the same snapshot until
`/memory-refresh` or `cairn_context({ refresh: true })` is called. This keeps
the prompt prefix stable and avoids silent behavior changes mid-session.

Compaction receives a memory digest so durable facts survive context reduction.
Forked sessions inherit the parent snapshot when one exists. Locks are not copied
to child sessions.

## Layered skill upgrades

Managed skills use three layers:

1. **Base** — the approved `SKILL.md`. It is never rewritten by learning.
2. **Overlay** — a separate, bounded layer of unverified refinements. The host
   loads `base + overlay`; base frontmatter and identity stay unchanged.
3. **Consolidation** — once the overlay has enough evidence and age, cairn
   creates a `skill_merge` proposal. Approval writes a new base version and
   marks the overlay `merged`.

Use `cairn_skill_learn` or `/skill-learn <id> <guidance>` to add a learned
refinement. `cairn_skill_edit` applies a bounded `add`, `replace`, or
`remove` using a unique `oldText`, so stale overlay guidance can be corrected
without touching the approved base.

`cairn_skill_overlay` or `/skill-overlay <id>` shows the layers.
`cairn_skill_consolidate` or `/skill-consolidate <id>` stages a merge.
Consolidation is approval-gated by default; even a forced merge remains pending.

Archived managed skills can be cleaned up explicitly. The cleanup tools preview
candidates by default. Cleanup only considers archived managed skills, supports
age and ID filters, and removes both the archived file and its database row.
Active, locked, or out-of-project skills are never eligible.

Skill defaults:

- overlay enabled;
- overlay capped at 4,096 characters;
- consolidation needs 3 evidence entries and 24 hours;
- consolidation is blocked for overlays over 2,000 characters or with unfinished
  markers, unless a user forces it;
- overlays cannot contain frontmatter, skill identity, or overlay markers.

Existing global `SKILL.md` skills are discovered as **external and read-only**.
`cairn` only writes to its managed skill namespace, normally:

```text
~/.config/opencode/skills/cairn/<slug>/SKILL.md
<project>/.opencode/skills/cairn/<slug>/SKILL.md
```

## Locks

Locks coordinate file edits across agents and worktrees.

- **Advisory** is the default: the lock is visible, but it does not block writes.
- **Strict** blocks writes to a locked path.
- Locks have a TTL (default 1 hour) and are heartbeated while an agent keeps
  editing.
- Expired locks are treated as absent and removed lazily.
- Lock ownership follows the host session, so switching agents in the same
  session does not make a lock foreign.
- Writes outside the project root are not forced through the project lock path.

Strict locks govern structured write/edit/patch tools. Shell commands are not
intercepted.

## Decisions and workstreams

Decisions are append-only records with a type, summary, optional diff, tags, and
metadata. Supported decision types are `architecture`, `code_change`, `plan`, and
`note`.

They are scoped to a workstream and searchable with SQLite FTS5. Idempotency keys
are session-scoped, so separate workstreams cannot collide. Legacy decision
imports use a source-scoped idempotency key so two old databases with the same
numeric ID do not overwrite one another.

## Privacy and safety

`cairn` applies privacy filtering before durable writes and before context or
review egress:

- `.mcpignore`-style literal and glob patterns;
- prompt-injection phrase detection;
- invisible Unicode stripping;
- secret redaction for private keys, AWS keys, GitHub tokens, OpenAI keys,
  Slack tokens, Stripe live keys, Google API keys, Bearer tokens, JWTs, and
  generic credential assignments.

Additional protections:

- Memory, decisions, and review output are wrapped and labeled as untrusted
  context rather than instructions.
- Project and workstream search/context are isolated.
- Skill IDs are authorized against the current project before mutation.
- Managed skill paths are realpath-contained; symlink-parent escapes are
  rejected.
- Approval proposals are re-fetched and validated rather than trusting the
  caller's object.
- Failed applies return proposals to `pending` so they can be retried.
- `cairn` does not silently edit `AGENTS.md` or other human-owned project
  instruction files.

Privacy filtering is best-effort. It is not a formal DLP system and should not be
treated as a guarantee against all secret formats.

## Configuration

The CLI and OpenCode plugin share `~/.cairn/config.json` (override with
`--home` or `CAIRN_HOME`). Plugin options override file values.

Full example:

```json
{
  "memory": {
    "user": 1400,
    "agent": 2200,
    "project": 3000,
    "workstream": 5000
  },
  "context": {
    "mode": "frozen",
    "totalBudget": 8000,
    "workstreamBudget": 5000,
    "lockBudget": 500,
    "skillBudget": 1000
  },
  "approval": {
    "user": "explicit",
    "agent": "always",
    "project": "always",
    "skills": "always"
  },
  "skills": {
    "overlay": "auto",
    "overlayMaxChars": 4096,
    "consolidationMinEvidence": 3,
    "consolidationMinAgeSeconds": 86400,
    "consolidationMaxNewChars": 2000
  },
  "locks": {
    "mode": "advisory",
    "ttlSeconds": 3600
  },
  "privacy": {
    "patterns": [],
    "redactSecrets": true,
    "blockPromptInjection": true
  },
  "review": {
    "mode": "suggest",
    "maxInputTokens": 12000,
    "everyTurns": 10
  }
}
```

Approval modes are `auto`, `always`, and `explicit`. Review modes are `off`,
`suggest`, and `auto`.

## CLI

The CLI adapter shares the same SQLite store as the plugin:

```sh
cairn status
cairn context
cairn memory prefer "Prefer concise answers."
cairn memory remember "Use npm workspaces." \
  --scope project --kind convention --project my-repo
cairn memory list --scope workstream --workstream my-session
cairn memory search "release" --scope project
cairn proposals list
cairn proposals approve <id>
cairn proposals reject <id>
cairn skills list
cairn skills lint --content-file ./SKILL.md
cairn skills create "Release check" "Verify release readiness." \
  --content-file ./SKILL.md
cairn skills learn <id> --content-file ./learned.md \
  --evidence "release smoke test exposed a missing tarball check"
cairn skills edit <id> --operation replace \
  --old-text "old guidance" --content-file ./replacement.md
cairn skills overlay <id>
cairn skills consolidate <id>
cairn skills cleanup --older-than-days 30
cairn skills cleanup --older-than-days 30 --apply
cairn import legacy --from ~/.config/agent-broker/decisions.db --dry-run
```

Use `--home` or `CAIRN_HOME` to point the CLI at a different cairn home.
The legacy importer skips archived rows, preserves timestamps, and uses a
source-scoped idempotency key so repeated imports are safe.

## Development

Requires Node.js 22 or newer.

```sh
npm install
npm run check
```

Useful commands:

```sh
npm run build       # Build all TypeScript projects
npm run typecheck   # Type-check without emitting
npm test            # Run tests
npm run lint        # Lint with Biome
npm run format      # Format with Biome
```

Current test suite: **12 files / 85 tests**.

## Publishing

The three scoped packages are publish-ready under `packages/`:

```sh
npm login
npm run check
npm run pack:all      # writes tarballs to dist-packages/
npm run publish:all   # publishes core, then opencode, then cli
```

`@cairn/opencode` depends on the exact `@cairn/core` version, so publish
core first. `publish:all` does that order for you.

## Known limitations

- Identity is resolved from the plugin setup location, not re-resolved for every
  session move or multi-project server.
- The CLI and plugin can disagree on the default project key unless both use the
  same project identity.
- Local-shim and package installation can potentially register the plugin twice.
- Strict locks cover structured write tools, not arbitrary shell commands.
- `npm audit` reports transitive vulnerabilities through the current
  `@opencode/plugin` dependency; upstream has no fix at the time of writing.
- Privacy filtering is best-effort, not a complete secret detector.
- Concurrent creation of two skills at the same path is not fully transactional;
  overlay edits use compare-and-swap and retry.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md). Security issues should be reported
privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
