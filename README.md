# Cairn

[![CI](https://github.com/suryamanoj4/cairn/actions/workflows/ci.yml/badge.svg)](https://github.com/suryamanoj4/cairn/actions/workflows/ci.yml)
[![npm core](https://img.shields.io/npm/v/@cairn-dev/core?label=core&tag=next)](https://www.npmjs.com/package/@cairn-dev/core)
[![npm opencode](https://img.shields.io/npm/v/@cairn-dev/opencode?label=opencode&tag=next)](https://www.npmjs.com/package/@cairn-dev/opencode)
[![npm cli](https://img.shields.io/npm/v/@cairn-dev/cli?label=cli&tag=next)](https://www.npmjs.com/package/@cairn-dev/cli)
[![release](https://img.shields.io/github/v/release/suryamanoj4/cairn?include_prereleases&label=release)](https://github.com/suryamanoj4/cairn/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Persistent, approval-first memory and learning for coding agents.

> **Alpha (`0.1.0-alpha.3`).** Core memory, skills, CLI, and OpenCode flows work
> and are tested. Interfaces may still change before 1.0.

Cairn gives a coding agent durable memory that survives new sessions, context
compaction, and handoffs. It stores small curated memory, records decisions,
learns reversible skill refinements, coordinates file locks, and injects a
bounded context snapshot into the session.

## Packages

| Package                                                                    | Purpose                             | Install                                |
| -------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------- |
| [`@cairn-dev/core`](https://www.npmjs.com/package/@cairn-dev/core)         | Storage, services, context, privacy | `npm install @cairn-dev/core@next`     |
| [`@cairn-dev/opencode`](https://www.npmjs.com/package/@cairn-dev/opencode) | OpenCode V2 plugin                  | `npm install @cairn-dev/opencode@next` |
| [`@cairn-dev/cli`](https://www.npmjs.com/package/@cairn-dev/cli)           | CLI, setup, backup, legacy import   | `npm install -g @cairn-dev/cli@next`   |

Alpha releases are published on the `next` tag; `0.1.0-alpha.3` is also the
current `latest`. See the
[v0.1.0-alpha.3 release](https://github.com/suryamanoj4/cairn/releases/tag/v0.1.0-alpha.3).

## Quick start: OpenCode

```sh
npm install -g @cairn-dev/cli@next
cairn setup opencode
```

Open a **new** OpenCode session. Setup creates `~/.cairn`, its SQLite database,
and registers the plugin with OpenCode. When you install from a local checkout
with `--local-plugin`, it uses a plugin shim at
`~/.config/opencode/plugins/cairn.ts` instead.

Verify:

```sh
cairn --version
cairn status
```

Inside OpenCode, `/memory` shows the active snapshot and pending proposals.

### Let an agent install it

Paste this into a new OpenCode session:

```text
Install Cairn for this OpenCode environment. Do the steps yourself; do not edit
files in this repository.

1. Run: npm install -g @cairn-dev/cli@next
2. Run: cairn setup opencode
3. Verify: cairn --version && cairn status
4. Confirm ~/.config/opencode/plugins/cairn.ts exists
5. Tell me to open a new OpenCode session

If global npm install is blocked, use:
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/cairn/main/install.sh | bash
```

### Source install

```sh
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/cairn/main/install.sh | bash
```

The installer clones to `~/.local/share/cairn`, builds the workspace, creates a
`cairn` launcher in `~/.local/bin`, and registers the OpenCode plugin. Add
`~/.local/bin` to `PATH` if prompted, then open a new OpenCode session.

### Local development

```sh
npm install
npm run build
node packages/adapter-cli/dist/bin.js setup opencode \
  --local-plugin "$PWD/packages/adapter-opencode"
```

Use `cairn setup opencode --skip-plugin` if you only want the home/config and
database. With `--local-plugin`, use `--scope project` to register the shim in a
project instead of globally.

## Why Cairn

| Layer         | What it keeps                                      | Scope                            |
| ------------- | -------------------------------------------------- | -------------------------------- |
| **Memory**    | Preferences, conventions, facts, lessons           | User, agent, project, workstream |
| **Decisions** | What changed, why, and what was tried              | Workstream                       |
| **Skills**    | Reusable procedures plus learned refinements       | Global or project                |
| **Locks**     | Coordination for files being edited                | Worktree                         |
| **Context**   | A bounded, frozen snapshot injected into the agent | Host session                     |
| **Review**    | Detects corrections and proposes durable learning  | Session                          |

The design follows a simple rule: **learning is easy to add, hard to make
permanent**. User memory stays global, project memory stays scoped, and base
skill changes need approval.

## What you get

- **Always-on protocol.** Cairn injects a compact operating protocol into every
  model request, so the agent uses its memory tools without being told each time.
- **Four memory scopes** with separate budgets and approval rules.
- **Approval-first writes.** Project/agent memory, skill base changes, and
  overlay-to-base merges create pending proposals by default.
- **Layered skills.** The approved base skill is never silently edited. Learned
  refinements live in a separate, reversible overlay; consolidation creates a
  new base revision only after approval.
- **Bounded overlay edits.** Add, replace, or remove overlay text with a unique
  `oldText`.
- **Frozen context.** The snapshot is stable for a session and refreshed only on
  request. Compaction and forked sessions preserve durable memory.
- **File locks** with TTL, heartbeat, advisory or strict modes.
- **Privacy filtering** for secrets, prompt-injection patterns, invisible
  characters, and ignore rules.
- **Project/workstream isolation** for memory, decisions, skills, proposals, and
  locks.
- **Local-first SQLite** with FTS5 search and migrations.

## How it works

### Memory scopes

| Scope        | Default budget | Meaning                                 |
| ------------ | -------------: | --------------------------------------- |
| `user`       |    1,400 chars | Global preferences that follow the user |
| `agent`      |    2,200 chars | Global lessons and environment facts    |
| `project`    |    3,000 chars | Conventions and gotchas for one project |
| `workstream` |    5,000 chars | Session-local notes and decisions       |

Approval defaults:

- **User** memory: direct user writes apply immediately; agent proposals need
  approval.
- **Agent/project** memory: pending proposal by default.
- **Workstream** memory: low-friction, session-local.
- **Skills**: overlays apply immediately; new bases and merges need approval.

Memory is injected as **data**, not instructions. Snapshots are XML-escaped and
carry trust labels.

### Skills: base, overlay, merge

1. **Base** — the approved `SKILL.md`. Learning never rewrites it directly.
2. **Overlay** — a separate bounded layer of unverified refinements. The host
   loads `base + overlay`; frontmatter and skill identity stay unchanged.
3. **Merge** — once the overlay has enough evidence and age, Cairn creates a
   `skill_merge` proposal. Approval creates a new base version.

Use `cairn_skill_learn` (or `/skill-learn`) to add a refinement,
`cairn_skill_edit` to correct it, `cairn_skill_overlay` to inspect it, and
`cairn_skill_consolidate` to stage a permanent merge.

Existing host skills are **external and read-only**. Cairn only writes its own
managed namespace:

```text
~/.config/opencode/skills/cairn/<slug>/SKILL.md
<project>/.opencode/skills/cairn/<slug>/SKILL.md
```

Archived managed skills can be cleaned up explicitly with a dry-run by default.
Active and locked skills are never deleted.

### Context and the operating protocol

The adapter injects a frozen snapshot containing user, agent, project, and
workstream memory, recent decisions, active locks, and skill metadata. Refresh it
with `/memory-refresh` or `cairn_context({ refresh: true })`.

The **Cairn protocol** is a compact static block injected alongside the snapshot
on every model request. It is not stored in the snapshot. It tells the model to:

- capture durable preferences and corrections with `cairn_remember`;
- record decisions with `cairn_decision_record`;
- learn skill corrections with `cairn_skill_learn`, not by editing the base;
- consolidate only with approval;
- use locks around structured file edits;
- call Cairn tools itself and ask the user only for approvals.

It makes proactive use the default, but it is guidance, not enforcement. The
model still decides when a durable signal occurred.

### Locks

- **Advisory** is the default: visible, but does not block writes.
- **Strict** blocks writes to a locked path.
- Locks expire after a TTL (default 1 hour) and are heartbeated while editing.
- Ownership follows the host session, so switching agents does not make a lock
  foreign.

Locks cover structured write/edit/patch tools only. They do not intercept shell
commands, scripts, package managers, or git, and strict mode is not an OS sandbox.

## OpenCode adapter

The plugin exposes a `cairn` tool namespace.

| Group     | Tools                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Memory    | `cairn_remember`, `cairn_search`, `cairn_context`                                                                                                                                                      |
| Decisions | `cairn_decision_record`, `cairn_decision_search`                                                                                                                                                       |
| Skills    | `cairn_skill_list`, `cairn_skill_create`, `cairn_skill_patch`, `cairn_skill_archive`, `cairn_skill_learn`, `cairn_skill_edit`, `cairn_skill_overlay`, `cairn_skill_consolidate`, `cairn_skill_cleanup` |
| Locks     | `cairn_lock`, `cairn_unlock`, `cairn_lock_status`                                                                                                                                                      |
| Admin     | `cairn_proposal_list`, `cairn_status`                                                                                                                                                                  |

Commands:

```text
/memory                 /memory-refresh          /memory-prefer <text>
/memory-remember <text> /memory-forget <id>      /memory-proposals
/memory-approve <id>    /memory-reject <id>      /memory-search <query>
/memory-review          /skill-list              /skill-archive <id>
/skill-learn <id>       /skill-overlay <id>      /skill-consolidate <id>
/skill-cleanup [apply] [olderThanDays] [ids...]
```

### Early behavior check

In three fresh OpenCode sessions where the prompts did **not** name any Cairn
tool, the model made **23 Cairn tool calls** (6, 10, and 7 per session). It
captured a project convention and decision, created a managed skill, corrected it
through a reversible overlay, and recalled the result in a new session. The base
skill stayed unchanged until approval. This is a smoke check, not a benchmark.

## CLI

The CLI shares the same SQLite store as the plugin.

```sh
cairn status
cairn context
cairn backup
cairn memory prefer "Prefer concise answers."
cairn memory remember "Use npm workspaces." --scope project --kind convention
cairn memory search "release" --scope project
cairn proposals list --status pending
cairn proposals approve <id>
cairn skills list
cairn skills create "Release check" "Verify release readiness." --content-file ./SKILL.md
cairn skills learn <id> --content-file ./learned.md --evidence "missing tarball check"
cairn skills overlay <id>
cairn skills consolidate <id>
cairn skills cleanup --older-than-days 30
```

Use `--home` or `CAIRN_HOME` to point at a different Cairn home. Proposals and
memory reads are scoped to the current `--project` and `--workstream`; use
`cairn proposals list --all` only for an administrative view. See
[docs/harness-integration.md](docs/harness-integration.md) for identity,
isolation, and automation details.

### Backup and restore

`cairn backup` uses SQLite `VACUUM INTO` and writes a complete standalone copy to
`<home>/backups/` by default. It refuses to overwrite an existing file.

To restore: stop OpenCode and CLI processes, copy the backup over
`<home>/cairn.db`, remove stale `-wal`/`-shm` sidecars, then start again. Cairn
refuses to open a database newer than the installed build and migrates older
databases forward automatically.

## Configuration

`~/.cairn/config.json` is shared by the CLI and plugin. Plugin options override
file values.

Minimal example:

```json
{
  "approval": {
    "user": "explicit",
    "agent": "always",
    "project": "always",
    "skills": "always"
  },
  "skills": {
    "overlay": "auto"
  },
  "locks": {
    "mode": "advisory"
  },
  "review": {
    "mode": "suggest"
  }
}
```

Full defaults and every field are in [docs/architecture.md](docs/architecture.md).
Approval modes: `auto`, `always`, `explicit`. Review modes: `off`, `suggest`,
`auto`.

## Privacy and safety

Cairn filters before durable writes and before review/context egress:

- `.mcpignore`-style literal and glob patterns;
- prompt-injection phrase detection;
- invisible Unicode stripping;
- secret redaction for private keys, AWS/GitHub/OpenAI/Slack/Stripe/Google
  credentials, Bearer tokens, JWTs, and generic credential assignments.

Additional protections:

- memory and decisions are labeled as untrusted context;
- project/workstream search and context are isolated;
- skill IDs are authorized against the current project;
- managed skill paths are realpath-contained, rejecting symlink escapes;
- proposals are re-fetched and validated before applying;
- `AGENTS.md` and other human-owned instruction files are never silently edited.

Privacy filtering is best-effort, not a formal DLP guarantee.

## Known limitations

- Alpha interfaces may change before 1.0.
- The protocol encourages proactive tool use but cannot force a model call.
- Review defaults to `suggest`; durable project/agent memory and skill base
  changes remain approval-gated.
- Locks cover structured write tools only; they do not sandbox shell commands.
- SQLite storage is local to one machine; there is no multi-machine sync.
- `npm audit` reports transitive advisories through `@opencode/plugin` 2.4.5
  (upstream has no fix); `@cairn-dev/core` has no runtime dependencies.
- Hosts may need `/reload` or a new session to discover a newly projected skill.

## Development

Requires Node.js 22+.

```sh
npm install
npm run check
npm run build
```

Useful scripts: `npm run typecheck`, `npm test`, `npm run lint`, `npm run format`.
Current suite: **16 files / 108 tests**.

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/architecture.md](docs/architecture.md),
[docs/harness-integration.md](docs/harness-integration.md),
[docs/roadmap.md](docs/roadmap.md), and [SECURITY.md](SECURITY.md) for deeper
details. Security issues should be reported privately.

## License

MIT. See [LICENSE](LICENSE). The original Go/MCP implementation has been retired;
Cairn is an embedded TypeScript core with thin host adapters. MCP is not part of
the v1 architecture.
