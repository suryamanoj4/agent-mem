# agent-mem

Persistent, host-agnostic memory and learning for coding agents.

> **Status: early rewrite.** The previous Go/MCP implementation has been retired.
> The repository is being rebuilt around an embedded TypeScript core and thin
> host adapters.

`agent-mem` gives coding agents a durable memory layer that survives sessions,
context compaction, and agent handoffs. It separates:

- **Episodic memory** — decisions: what happened, why, and what changed.
- **Semantic memory** — small, curated user, project, and agent memory.
- **Procedural memory** — reusable `SKILL.md` workflows.

The design is inspired by the write policy of
[Hermes Agent](https://hermes-agent.nousresearch.com): keep memory small and
bounded, inject it as a stable snapshot, require approval for durable changes,
and keep project instructions human-owned.

## Why

Coding agents forget. They repeat mistakes, relearn project conventions, and
lose user preferences when a session ends or the context is compacted.

`agent-mem` provides:

- Cross-session decisions shared between agents and workstreams.
- A small global user profile that follows the user across projects.
- Project memory for conventions, commands, and gotchas.
- Managed skills that improve from experience.
- Frozen per-session context snapshots, with an explicit refresh path.
- Approval-first learning: proposals are reviewed before they become memory.
- A host-agnostic core with adapters for different agent harnesses.

## Principles

1. **Memory is data, not instructions.** Injected memory is wrapped and labeled
   so the model does not treat it as a command.
2. **Small and curated beats large and noisy.** Memory budgets are enforced at
   write time.
3. **Approval is the default.** User memory, project memory, and skills change
   through proposals.
4. **Project instructions are human-owned.** `agent-mem` does not silently write
   `AGENTS.md` or other repository instruction files.
5. **Stable context wins.** A session gets one frozen snapshot unless the user
   explicitly refreshes it.
6. **Hosts are adapters.** The core has no dependency on OpenCode, Claude Code,
   or any other agent harness.

## Repository layout

```text
packages/
  core/             Host-agnostic domain, services, and ports
  adapter-opencode/ OpenCode adapter
  adapter-cli/      Generic command-line adapter
docs/
  architecture.md   System design and invariants
  roadmap.md        Delivery phases
  adr/              Architecture decision records
```

Additional adapters can be added without changing the core. MCP is intentionally
not part of the v1 architecture; it can return later as an optional compatibility
adapter if a target harness needs one.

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

## CLI

The CLI adapter shares the same SQLite store as the plugins:

```sh
node packages/adapter-cli/dist/bin.js status
node packages/adapter-cli/dist/bin.js memory prefer "Prefer concise answers."
node packages/adapter-cli/dist/bin.js memory remember "Use npm workspaces." \
  --scope project --kind convention --project my-repo
node packages/adapter-cli/dist/bin.js proposals list
node packages/adapter-cli/dist/bin.js proposals approve <id>
node packages/adapter-cli/dist/bin.js skills list
node packages/adapter-cli/dist/bin.js skills lint --content-file ./SKILL.md
node packages/adapter-cli/dist/bin.js skills create "Release check" \
  "Verify release readiness." --content-file ./SKILL.md
node packages/adapter-cli/dist/bin.js import legacy --from ~/.config/agent-broker/decisions.db
```

The legacy importer is idempotent: old numeric IDs become `legacy:<id>` idempotency
keys, archived rows are skipped, and timestamps are preserved. Use `--dry-run` to
inspect counts first.

Use `--home` or `AGENT_MEM_HOME` to point the CLI at a different agent-mem home.

## Existing skills

`agent-mem` is compatible with existing `SKILL.md` skills. Skills that are
already configured globally are discovered and treated as external/read-only by
default. The plugin only writes to its own managed skill namespace unless a skill
is explicitly opted in for managed upgrades.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md). Security issues should be reported
privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
