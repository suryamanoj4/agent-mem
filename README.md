# Cairn

[![CI](https://github.com/suryamanoj4/cairn/actions/workflows/ci.yml/badge.svg)](https://github.com/suryamanoj4/cairn/actions/workflows/ci.yml)
[![npm core](https://img.shields.io/npm/v/@cairn-dev/core?label=core&tag=next)](https://www.npmjs.com/package/@cairn-dev/core)
[![npm opencode](https://img.shields.io/npm/v/@cairn-dev/opencode?label=opencode&tag=next)](https://www.npmjs.com/package/@cairn-dev/opencode)
[![npm cli](https://img.shields.io/npm/v/@cairn-dev/cli?label=cli&tag=next)](https://www.npmjs.com/package/@cairn-dev/cli)
[![release](https://img.shields.io/github/v/release/suryamanoj4/cairn?include_prereleases&label=release)](https://github.com/suryamanoj4/cairn/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Persistent, host-agnostic memory and learning for coding agents.

> **Status: alpha (`0.1.0-alpha.1`).** The core memory, skill, CLI, and OpenCode
> flows are implemented and tested. Interfaces may still change before 1.0. See
> [CHANGELOG.md](CHANGELOG.md) for the release notes.

## Packages

| Package                                                                    | Purpose                                          | Install                                |
| -------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| [`@cairn-dev/core`](https://www.npmjs.com/package/@cairn-dev/core)         | Storage, services, privacy, and context assembly | `npm install @cairn-dev/core@next`     |
| [`@cairn-dev/opencode`](https://www.npmjs.com/package/@cairn-dev/opencode) | OpenCode V2 plugin adapter                       | `npm install @cairn-dev/opencode@next` |
| [`@cairn-dev/cli`](https://www.npmjs.com/package/@cairn-dev/cli)           | CLI, setup, backup, and legacy import            | `npm install -g @cairn-dev/cli@next`   |

All three packages are published under the `next` tag. See the
[v0.1.0-alpha.1 release](https://github.com/suryamanoj4/cairn/releases/tag/v0.1.0-alpha.1)
for release archives and notes.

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
- **Advisory or strict file locks** with TTL expiry and heartbeat for
  structured write tools.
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
  releasing.md      Tag, pack, and publish checklist
  adr/              Architecture decision records
CHANGELOG.md        Release notes
install.sh          One-command source installer
```

MCP is intentionally not part of the v1 architecture. It can return later as an
optional compatibility adapter if a target harness needs one.

## Install

### One-prompt setup for OpenCode

Copy this prompt into a new OpenCode session. The agent runs the setup commands,
verifies the install, and does not edit your project. This is the recommended
alpha setup.

```text
Install Cairn for this OpenCode environment.

Perform these steps yourself; do not ask me to run them manually:

1. Run: npm install -g @cairn-dev/cli@next
2. Run: cairn setup opencode
3. Verify: cairn --version and cairn status
4. Confirm that ~/.config/opencode/plugins/cairn.ts exists
5. Do not modify any files in this repository

If the global npm install is blocked by permissions, use the official source
installer instead:

curl -fsSL https://raw.githubusercontent.com/suryamanoj4/cairn/main/install.sh | bash

Report the output and any errors, then tell me to start a new OpenCode session.
```

Manual installation options are below if you prefer to run the commands
yourself.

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

### npm packages

```sh
npm install -g @cairn-dev/cli@next
cairn setup opencode
```

To install the OpenCode plugin separately:

```sh
npm install @cairn-dev/opencode@next
opencode plugin add @cairn-dev/opencode@next
cairn setup opencode --skip-plugin
```

The `next` tag is required while Cairn is in alpha.

### Local checkout

For development, or to run the plugin directly from source:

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
--package <spec>         npm package spec (not published yet)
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

### Always-on operating protocol

The adapter injects a compact, static Cairn operating protocol into the system
context of every model request, alongside the frozen memory snapshot. The
protocol is not stored inside the snapshot, so protocol updates do not require
`/memory-refresh` and refreshing memory never duplicates it.

The protocol tells the model to:

- use the injected snapshot silently and not repeat or quote it;
- record durable preferences, corrections, project conventions, and lessons with
  `cairn_remember` at the narrowest correct scope (user preferences are global;
  project conventions are project-scoped);
- record architecture and code decisions with `cairn_decision_record`;
- capture corrections to a managed skill as a small, evidence-backed overlay
  with `cairn_skill_learn`, instead of editing the approved base;
- consolidate overlays with `cairn_skill_consolidate` when ready, leaving the
  base merge for user approval;
- treat external skills as read-only;
- acquire and release locks around shared-file edits when locks are enabled;
- treat pending proposals as work in progress and call Cairn tools itself rather
  than asking the user to invoke them.

This makes Cairn proactive after setup: the user does not have to ask the agent
to call each tool. It does not bypass approval. By default, project memory,
agent memory, skill base changes, and overlay-to-base consolidation still create
pending proposals, and the `review.mode` defaults are unchanged. The model still
decides when a durable signal has occurred; the protocol makes that behavior
reliable but cannot force a tool call.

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

The OpenCode adapter also appends its static operating protocol to the same
system request, outside the snapshot. The protocol is versioned in code and is
not part of the frozen memory content.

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

Advisory and strict locks are coordination between Cairn-aware agents. Both
modes only cover structured write/edit/patch tools that the host adapter can
intercept. They do not intercept arbitrary shell commands, scripts, package
managers, git operations, or edits made outside the host, and strict mode is not
an OS sandbox.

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
cairn backup
cairn backup --output ~/backups/cairn-$(date +%Y%m%d).db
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

### Backup and restore

Create a consistent SQLite snapshot without stopping the plugin:

```sh
cairn backup
cairn backup --output ~/backups/cairn-$(date +%Y%m%d).db
```

`cairn backup` uses SQLite `VACUUM INTO`, writes a timestamped file under
`<home>/backups/` by default, and refuses to overwrite an existing target. The
result is a complete, standalone `cairn.db` copy.

To restore:

1. Stop OpenCode and any CLI process using the database.
2. Copy the backup over `<home>/cairn.db`.
3. Remove stale `<home>/cairn.db-wal` and `<home>/cairn.db-shm` sidecars left
   from the replaced database.
4. Start OpenCode or run `cairn status`. Migrations run automatically on the
   next open.

Cairn refuses to open a database whose schema is newer than the installed
build, so restore a backup taken with the same or an older release and let the
next open migrate it forward.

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

# Smoke test the built CLI against an isolated home
CAIRN_HOME="$(mktemp -d)" node packages/adapter-cli/dist/bin.js status
```

Current test suite: **16 files / 97 tests**.

## Publishing

The three scoped packages are publish-ready under `packages/` at
`0.1.0-alpha.1`. They are not published automatically.

```sh
npm login
npm run check
npm run pack:all      # writes tarballs to dist-packages/
npm run publish:all   # publishes core, then opencode, then cli
```

`@cairn-dev/opencode` and `@cairn-dev/cli` depend on the exact
`@cairn-dev/core` version, so publish core first. `publish:all` does that order
for you and publishes under the `next` dist-tag so the alpha does not become
`latest`.

The `Release` GitHub workflow runs on `v*` tags or manually, checks the
workspace, packs all three packages, and uploads the tarballs. It publishes only
when a maintainer runs it manually with `publish: true` and the `NPM_TOKEN`
secret is configured. See [docs/releasing.md](docs/releasing.md) for the tag and
publish checklist. Maintainers create the tag explicitly; CI does not.

## Known limitations

- Alpha interfaces may change before 1.0.
- Identity is resolved per tool/session call from
  `Session.Info.location.directory`, falling back to the canonical project root
  when the host cannot read the session. Sessions that do not expose a location
  use that fallback key.
- Setup warns but cannot remove a Cairn shim registered in the opposite scope
  (global vs project); only one plugin registration should be active.
- Advisory and strict locks cover structured write/edit/patch tools only. They
  do not intercept arbitrary shell commands, scripts, or out-of-host edits, and
  strict mode is not an OS sandbox.
- `npm audit` reports 17 transitive advisories through the current
  `@opencode/plugin` dependency (3 critical, 1 high, 13 moderate as of
  2026-12-07); upstream has no fix at 2.4.5. See [SECURITY.md](SECURITY.md) for
  the risk note. `@cairn-dev/core` has no runtime dependencies.
- Privacy filtering and secret redaction are best-effort, not a complete DLP or
  secret detector.
- The always-on operating protocol encourages proactive `cairn_*` tool calls but
  cannot force them. The model still decides whether a durable signal occurred.
- SQLite storage is local to one machine; there is no multi-machine sync in this
  alpha.
- Host skill registries may need `/reload` or a new session to pick up a newly
  projected managed skill.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md). Security issues should be reported
privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
