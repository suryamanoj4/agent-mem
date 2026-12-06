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
- Managed skills that improve from experience through a separate overlay layer.
- Frozen per-session context snapshots, with an explicit refresh path.
- Approval-first learning: proposals are reviewed before they become memory.
- A host-agnostic core with adapters for different agent harnesses.

## Principles

1. **Memory is data, not instructions.** Injected memory is wrapped and labeled
   so the model does not treat it as a command.
2. **Small and curated beats large and noisy.** Memory budgets are enforced at
   write time.
3. **Approval is the default for durable change.** User memory, project memory,
   and approved skill bases change through proposals; reversible skill overlays
   can accumulate automatically.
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

## Install

### One command from source

```sh
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/agent-mem/main/install.sh | bash
```

The installer:

1. Clones the repository to `~/.local/share/agent-mem` (override with
   `AGENT_MEM_SRC`).
2. Installs dependencies and builds the workspace.
3. Adds a launcher at `~/.local/bin/agent-mem` (override with
   `AGENT_MEM_BIN_DIR`).
4. Creates `~/.agent-mem/config.json` and the SQLite database on first use.
5. Registers the OpenCode plugin through a local shim at
   `~/.config/opencode/plugins/agent-mem.ts`.

If `~/.local/bin` is not on your `PATH`, the installer prints the export line to
add to your shell profile. Then start a new OpenCode session.

### npm package

Once the packages are published:

```sh
npm install -g @agent-mem/cli
agent-mem setup opencode
```

`agent-mem setup opencode` runs `opencode plugin add @agent-mem/opencode@latest`
and initializes the agent-mem home. If you prefer to install the plugin
separately:

```sh
opencode plugin add @agent-mem/opencode@latest
agent-mem setup opencode --skip-plugin
```

The plugin is also listed by `opencode plugin list`. For a local checkout, use:

```sh
./install.sh
# or
agent-mem setup opencode --local-plugin "$PWD/packages/adapter-opencode"
```

### Setup options

```text
agent-mem setup opencode [options]

--scope global|project   Where to register the plugin (default: global)
--local-plugin <dir>     Register a built local plugin directory
--package <spec>         npm package spec (default: @agent-mem/opencode@latest)
--opencode-dir <dir>     OpenCode config dir (default: ~/.config/opencode)
--project-dir <dir>      Project root for project-scoped setup
--skip-plugin            Only create config/home, do not register the plugin
--force                  Replace an existing non-agent-mem plugin shim
--dry-run                Print the plan without writing files
```

Verify after setup:

```text
/memory                  # in an OpenCode session
agent_mem_status         # tool call
agent-mem status         # shell
```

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
node packages/adapter-cli/dist/bin.js skills learn <id> --content-file ./learned.md \
  --evidence "release smoke test exposed a missing tarball check"
node packages/adapter-cli/dist/bin.js skills edit <id> --operation replace \
  --old-text "old guidance" --content-file ./replacement.md
node packages/adapter-cli/dist/bin.js skills overlay <id>
node packages/adapter-cli/dist/bin.js skills consolidate <id>
node packages/adapter-cli/dist/bin.js skills cleanup --older-than-days 30
node packages/adapter-cli/dist/bin.js skills cleanup --older-than-days 30 --apply
node packages/adapter-cli/dist/bin.js import legacy --from ~/.config/agent-broker/decisions.db
```

The legacy importer is idempotent: old numeric IDs become `legacy:<id>` idempotency
keys, archived rows are skipped, and timestamps are preserved. Use `--dry-run` to
inspect counts first.

Use `--home` or `AGENT_MEM_HOME` to point the CLI at a different agent-mem home.

## Publishing

The three scoped packages are publish-ready under `packages/`. From a clean
checkout:

```sh
npm login
npm run check
npm run pack:all      # writes tarballs to dist-packages/
npm run publish:all   # publishes core, then opencode, then cli
```

`@agent-mem/opencode` depends on the exact `@agent-mem/core` version, so publish
core first. The `publish:all` script does that order for you.

## Existing skills

`agent-mem` is compatible with existing `SKILL.md` skills. Skills that are
already configured globally are discovered and treated as external/read-only by
default. The plugin only writes to its own managed skill namespace unless a skill
is explicitly opted in for managed upgrades.

## Layered skill upgrades

Managed skills use three layers:

1. **Base** — the approved `SKILL.md`. It is never changed by a learned overlay.
2. **Overlay** — a separate, bounded layer of unverified refinements. The host
   loads `base + overlay`, with the base frontmatter and identity unchanged.
3. **Consolidation** — when the overlay has enough evidence and age, agent-mem
   creates a `skill_merge` proposal. Approval writes a new base version and
   archives the overlay.

Use `agent_mem_skill_learn` or `/skill-learn <id> <guidance>` to add a learned
refinement. `agent_mem_skill_edit` applies a bounded replace or remove using a
unique `oldText`, so stale overlay guidance can be corrected without touching the
base. `agent_mem_skill_overlay` or `/skill-overlay <id>` shows the layers, and
`agent_mem_skill_consolidate` or `/skill-consolidate <id>` stages a merge.
Consolidation is approval-gated by default; even a forced merge remains pending
until approved.

Archived managed skills can be cleaned up explicitly. `agent_mem_skill_cleanup`
or `/skill-cleanup` previews candidates by default; `skills cleanup` performs a
dry run unless `--apply` is passed. Cleanup only considers archived managed
skills, supports age and ID filters, and removes both the archived file and its
database row. Active and locked skills are never eligible.

The defaults are:

- overlay enabled;
- overlay size capped at 4,096 characters;
- consolidation needs 3 evidence entries and 24 hours, and is blocked for overlays
  over 2,000 characters or with unfinished markers, unless a user forces it;
- the overlay cannot contain frontmatter, skill identity, or overlay markers.

Configure this under `skills` in `~/.agent-mem/config.json`:

```json
{
  "skills": {
    "overlay": "auto",
    "overlayMaxChars": 4096,
    "consolidationMinEvidence": 3,
    "consolidationMinAgeSeconds": 86400,
    "consolidationMaxNewChars": 2000
  }
}
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md). Security issues should be reported
privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
