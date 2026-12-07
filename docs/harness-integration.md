# Harness integration

This page describes the boundaries a benchmark or agent harness should rely on:
project identity, read scoping, proposal visibility, and programmatic approval.

## Project identity

Cairn does not run git discovery. The OpenCode adapter resolves the project from
the current host session:

1. explicit adapter option `projectKey`;
2. `CAIRN_PROJECT` environment variable;
3. the session's canonical `location.directory`.

The CLI uses the same precedence, with `--project` first, then `CAIRN_PROJECT`,
then `realpath(process.cwd())`.

Consequences:

- Two sessions started in the same directory share a project key.
- Two directories under one workspace are different projects only if each
  session reports its own directory. If the host reports the workspace root for
  both, set `CAIRN_PROJECT` (or the adapter `projectKey`) explicitly.
- A git worktree, monorepo package, or temporary benchmark workspace gets its own
  key when the session is rooted there and the host reports that directory.
- Renaming or moving a directory changes the default key. Use an explicit
  stable key for long-lived memory across moves.
- `projectRoot` still scopes file locks to `worktree:<session directory>`. The
  `projectKey` controls memory, skills, and proposals.

For benchmarks, prefer an explicit key per scenario:

```sh
CAIRN_PROJECT=benchmark/task-001 \
CAIRN_WORKSTREAM=benchmark/task-001/run-1 \
  opencode run ...
```

## Read scoping

| Data             | Visible to                                        |
| ---------------- | ------------------------------------------------- |
| `user` memory    | Every project                                     |
| `agent` memory   | Every project                                     |
| `project` memory | Only the matching `projectKey`                    |
| `workstream`     | Only the matching workstream/session              |
| Decisions        | Only the current workstream                       |
| Managed skills   | Global skills plus skills for the current project |
| Locks            | Only the current worktree                         |

A project-scoped secret is not returned from another project's search. Global
`user` and `agent` memory is intentionally cross-project and is injected into
every snapshot. Memory precedence is `user` > `project` > `agent` > `workstream`.

Search without a workstream excludes workstream entries. Status counts also
exclude other workstreams; they include global and current-project memory.

## Proposal visibility

Proposals follow the same scope boundary:

| Proposal scope          | Visible to                 |
| ----------------------- | -------------------------- |
| `project`               | Matching `projectKey` only |
| `workstream`            | Matching `sessionId` only  |
| `user`, `agent`, global | Every project              |

The OpenCode `cairn_proposal_list` tool, `/memory-proposals`,
`/memory-approve`, and `/memory-reject` use the current project and workstream.
The CLI `proposals list`, `approve`, and `reject` default to the current
`--project`/`--workstream`; use `cairn proposals list --all` only for an
administrative view.

There is no separate task entity. A workstream is the task boundary. Project
proposals attach to `projectKey`; workstream proposals attach to the session
that created them.

## Programmatic approval

The CLI is the supported automation surface:

```sh
# List only proposals a harness can act on for this scenario.
cairn proposals list --status pending \
  --project benchmark/task-001 \
  --workstream benchmark/task-001/run-1

# Approve and apply.
cairn proposals approve <proposal-id> \
  --project benchmark/task-001 \
  --workstream benchmark/task-001/run-1

# Reject. The exact fact is suppressed from later review proposals.
cairn proposals reject <proposal-id> \
  --project benchmark/task-001 \
  --workstream benchmark/task-001/run-1
```

The underlying TypeScript API is `ProposalService.listPendingScoped`,
`getScoped`, `approveScoped`, and `rejectScoped`. There is no HTTP approval
endpoint in this alpha.

Approval configuration still applies at write time: `auto`, `always`, or
`explicit` per scope. Review proposals are always created as `pending`; the
harness must approve or reject them.

## Denied, stale, and duplicate proposals

- `rejected` proposals stay in the audit history and are not retried
  automatically.
- `applied` proposals are terminal. If applying an approved proposal fails in
  the OpenCode adapter or CLI, it is reopened to `pending` so the harness can
  retry or reject it.
- `superseded` exists in the model but is not produced by the current release.
- Review suppresses exact duplicates of pending, approved, applied, and rejected
  proposals, and facts already active in memory with the same scope and hash. A
  changed scope, kind, or content is a new proposal.
- A rejected proposal can still be recreated deliberately through a direct
  `cairn_remember` call; review does not silently recreate it.

## Remembered versus executed

- `cairn_remember` writes curated durable memory: preferences, facts,
  conventions, lessons, and constraints. It describes what Cairn should know.
- `cairn_decision_record` appends an execution/design decision to the current
  workstream: architecture, code change, plan, or note. It describes what was
  decided or done.
- `cairn_activity` data (internal activity rows) records structured tool calls;
  it is audit data, not model-facing memory.

Use memory for reusable knowledge and decisions for the task trail.
