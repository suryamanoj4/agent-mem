# @agent-mem/core

Host-agnostic memory and learning core for coding agents.

This package contains the domain model, ports, application services, SQLite
adapter, privacy filter, and managed-skill projection used by agent-mem host
adapters.

```ts
import { ContextAssembler, MemoryService } from "@agent-mem/core";
import { openSqliteDatabase, createSqliteStores } from "@agent-mem/core/sqlite";
```

See the [main repository](https://github.com/suryamanoj4/agent-mem) for
architecture and usage.
