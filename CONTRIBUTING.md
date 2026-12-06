# Contributing

Thanks for helping build `agent-mem`.

## Development setup

Requires Node.js 22 or newer.

```sh
npm install
npm run check
```

## Before opening a pull request

Run:

```sh
npm run check
```

This runs type-checking, Biome linting, and the test suite.

## Design constraints

Please keep these invariants intact:

- The core must not import host-specific SDKs.
- Memory is data, not instructions.
- User preferences require user action or approval.
- Project instruction files such as `AGENTS.md` are not written silently.
- Skills are archived rather than silently deleted; purging archived skills is
  an explicit cleanup action.
- Writes are idempotent and concurrency-safe.
- Secrets are filtered before storage and before context injection.
- Existing global `SKILL.md` skills are external/read-only by default.

If a change affects one of these, include an ADR under `docs/adr/`.

## Commit style

Use Conventional Commits:

```text
feat: add memory proposal state machine
fix: reject stale proposals
docs: explain frozen snapshots
chore: update dependencies
```

Keep commits focused. Avoid mixing refactors with behavior changes.

## Pull requests

A good pull request includes:

- The problem being solved.
- The chosen approach and alternatives considered.
- Tests for new behavior and edge cases.
- Any schema or migration impact.
- Any security or privacy impact.

## Reporting bugs

Use the issue templates. Redact API keys, tokens, prompts, file contents, and other
sensitive data before posting logs.
