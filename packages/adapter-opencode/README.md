# @agent-mem/opencode

OpenCode V2 plugin adapter for [agent-mem](https://github.com/suryamanoj4/agent-mem).

```sh
opencode plugin add @agent-mem/opencode@latest
```

Or install everything with one command from the repository:

```sh
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/agent-mem/main/install.sh | bash
```

The plugin adds `agent_mem_*` tools, `/memory-*` commands, frozen context
injection, lock enforcement, compaction/fork handling, and managed skill
creation/upgrade proposals. Existing global `SKILL.md` skills are indexed
read-only and are never rewritten.
