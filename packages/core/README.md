# @cairn/core

Host-agnostic memory and learning core for coding agents.

This package contains the domain model, ports, application services, SQLite
adapter, privacy filter, and managed-skill projection used by cairn host
adapters.

```ts
import { ContextAssembler, MemoryService } from "@cairn/core";
import { openSqliteDatabase, createSqliteStores } from "@cairn/core/sqlite";
```

See the [main repository](https://github.com/suryamanoj4/cairn) for
architecture and usage.
