import type { LockMode, WorkspaceLock } from "../../domain/lock.js";
import type { LockStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import { asString, type SqliteRow } from "./row-helpers.js";

function mapLock(row: SqliteRow | undefined): WorkspaceLock | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    scopeKey: asString(row.scope_key),
    path: asString(row.path),
    ownerActor: asString(row.owner_actor),
    hostSessionId: asString(row.host_session_id),
    acquiredAt: asString(row.acquired_at),
    expiresAt: asString(row.expires_at),
    mode: asString(row.mode, "advisory") as LockMode,
  };
}

export class SqliteLockStore implements LockStore {
  constructor(private readonly database: SqliteDatabase) {}

  async acquire(lock: WorkspaceLock): Promise<boolean> {
    const result = this.database
      .prepare(
        `INSERT INTO locks (
          scope_key, path, owner_actor, host_session_id, acquired_at, expires_at, mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(scope_key, path) DO UPDATE SET
          owner_actor = excluded.owner_actor,
          host_session_id = excluded.host_session_id,
          acquired_at = excluded.acquired_at,
          expires_at = excluded.expires_at,
          mode = excluded.mode
        WHERE locks.expires_at <= excluded.acquired_at
           OR locks.owner_actor = excluded.owner_actor`,
      )
      .run(
        lock.scopeKey,
        lock.path,
        lock.ownerActor,
        lock.hostSessionId,
        lock.acquiredAt,
        lock.expiresAt,
        lock.mode,
      );
    return result.changes > 0;
  }

  async release(scopeKey: string, path: string, ownerActor: string): Promise<boolean> {
    const result = this.database
      .prepare("DELETE FROM locks WHERE scope_key = ? AND path = ? AND owner_actor = ?")
      .run(scopeKey, path, ownerActor);
    return result.changes > 0;
  }

  async get(scopeKey: string, path: string): Promise<WorkspaceLock | undefined> {
    const row = this.database
      .prepare("SELECT * FROM locks WHERE scope_key = ? AND path = ?")
      .get<SqliteRow>(scopeKey, path);
    return mapLock(row);
  }

  async listByScope(scopeKey: string): Promise<readonly WorkspaceLock[]> {
    const rows = this.database
      .prepare("SELECT * FROM locks WHERE scope_key = ? ORDER BY path ASC")
      .all<SqliteRow>(scopeKey);
    return rows.map(mapLock).filter((lock): lock is WorkspaceLock => lock !== undefined);
  }

  async listExpired(now: string): Promise<readonly WorkspaceLock[]> {
    const rows = this.database
      .prepare("SELECT * FROM locks WHERE expires_at <= ? ORDER BY expires_at ASC")
      .all<SqliteRow>(now);
    return rows.map(mapLock).filter((lock): lock is WorkspaceLock => lock !== undefined);
  }

  async deleteExpired(now: string): Promise<number> {
    const result = this.database.prepare("DELETE FROM locks WHERE expires_at <= ?").run(now);
    return result.changes;
  }
}
