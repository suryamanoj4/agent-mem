# @cairn-dev/opencode

OpenCode V2 plugin adapter for [cairn](https://github.com/suryamanoj4/cairn).

```sh
opencode plugin add @cairn-dev/opencode@latest
```

Or install everything with one command from the repository:

```sh
curl -fsSL https://raw.githubusercontent.com/suryamanoj4/cairn/main/install.sh | bash
```

The plugin adds `cairn_*` tools, `/memory-*` commands, frozen context
injection, lock enforcement, compaction/fork handling, and managed skill
creation/upgrade proposals. Existing global `SKILL.md` skills are indexed
read-only and are never rewritten.
