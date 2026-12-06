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

## Supported versions

`agent-mem` is pre-1.0. Security fixes are applied to the current `main` branch.
