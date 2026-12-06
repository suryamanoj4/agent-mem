# @agent-mem/cli

Command-line adapter and setup tool for
[agent-mem](https://github.com/suryamanoj4/agent-mem).

```sh
npm install -g @agent-mem/cli
agent-mem setup opencode
agent-mem status
```

From a source checkout, use `./install.sh` instead. The CLI also supports
memory, proposals, managed skills, context rendering, and legacy imports:

```sh
agent-mem memory prefer "Prefer concise answers."
agent-mem proposals list
agent-mem proposals approve <id>
agent-mem skills list
agent-mem import legacy --from ~/.config/agent-broker/decisions.db
```
