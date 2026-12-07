# @cairn-dev/cli

Command-line adapter and setup tool for
[cairn](https://github.com/suryamanoj4/cairn).

```sh
npm install -g @cairn-dev/cli@next
cairn setup opencode
cairn status
```

From a source checkout, use `./install.sh` instead. The CLI also supports
memory, proposals, managed skills, context rendering, and legacy imports:

```sh
cairn memory prefer "Prefer concise answers."
cairn proposals list
cairn proposals approve <id>
cairn skills list
cairn import legacy --from ~/.config/agent-broker/decisions.db
```
