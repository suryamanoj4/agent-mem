# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security vulnerabilities.

Use GitHub's private vulnerability reporting for this repository. Include:

- A description of the issue.
- Steps to reproduce.
- Affected version or commit.
- Potential impact.
- Any suggested fix.

Redact credentials, tokens, prompts, memory contents, and other sensitive data.

## Scope

Security-sensitive areas include:

- Prompt injection through decisions, memory, skills, or project content.
- Secret leakage into memory, context snapshots, logs, or exports.
- Cross-project or cross-workstream data exposure.
- Approval bypasses and stale-proposal overwrites.
- Path traversal and lock-scope escapes.
- Unsafe skill loading or execution.
- SQLite corruption or concurrent-write failures.
- Supply-chain risk in plugin dependencies.

## Supported versions

`cairn` is pre-1.0. Security fixes are applied to the current `main` branch. The
current alpha line is `0.1.0-alpha.2`.

## Dependency risk

`@cairn-dev/core` has **no runtime dependencies**. It uses Node built-ins, including
`node:sqlite`, and the `@cairn-dev/cli` package depends only on `@cairn-dev/core`. Cairn's
core memory, approval, lock, and SQLite code therefore introduces no third-party
runtime packages.

`@cairn-dev/opencode` depends on `@opencode/plugin@^2.4.5` to integrate with the
OpenCode host. As of 2026-12-07, `npm audit` reports **17 transitive advisories**
in that dependency tree: 3 critical, 1 high, and 13 moderate. Most are in
npm/pacote, `tar`, `cross-spawn`, `glob`/`minimatch`, and related packaging
libraries pulled in by the plugin. Upstream has no fixed release at the 2.4.5
line, and the advisories have no non-breaking `npm audit fix` path.

What this means:

- Installing or enabling `@cairn-dev/opencode` inherits this transitive risk. Core
  and CLI do not import those packages.
- The affected paths are primarily package/archive handling and process
  spawning used by plugin tooling, not Cairn's memory or database logic.
- Treat npm packages and archives as untrusted, install from the npm registry,
  and run OpenCode with the least privilege available on the machine.
- Monitor OpenCode releases and re-evaluate when a fixed `@opencode/plugin`
  version is available. Do **not** run `npm audit fix --force`: it can replace
  the plugin with an incompatible version.
- This risk is separate from Cairn's own security model. Approvals, overlays,
  scoping, privacy filtering, and lock behavior are unchanged by this note.

Privacy filtering is best-effort and is not a formal DLP guarantee. Strict locks
coordinate structured write tools and are not an OS sandbox; arbitrary shell
commands are outside their coverage.
