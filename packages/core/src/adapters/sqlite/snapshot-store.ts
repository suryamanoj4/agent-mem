import type { ContextMode, ContextSnapshot } from "../../domain/context.js";
import type { ContextSnapshotStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import { asNumber, asOptionalString, asString, optional, type SqliteRow } from "./row-helpers.js";

function mapSnapshot(row: SqliteRow | undefined): ContextSnapshot | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    hostSessionId: asString(row.host_session_id),
    agent: asString(row.agent),
    ...optional(asOptionalString(row.project_key), "projectKey"),
    ...optional(asOptionalString(row.workstream_session_id), "workstreamSessionId"),
    mode: asString(row.mode, "frozen") as ContextMode,
    renderedText: asString(row.rendered_text),
    renderedHash: asString(row.rendered_hash),
    memoryVersion: asNumber(row.memory_version),
    tokenCount: asNumber(row.token_count),
    createdAt: asString(row.created_at),
    ...optional(asOptionalString(row.refreshed_at), "refreshedAt"),
  };
}

export class SqliteContextSnapshotStore implements ContextSnapshotStore {
  constructor(private readonly database: SqliteDatabase) {}

  async get(hostSessionId: string, agent: string): Promise<ContextSnapshot | undefined> {
    const row = this.database
      .prepare("SELECT * FROM context_snapshots WHERE host_session_id = ? AND agent = ?")
      .get<SqliteRow>(hostSessionId, agent);
    return mapSnapshot(row);
  }

  async save(snapshot: ContextSnapshot): Promise<void> {
    this.database
      .prepare(
        `INSERT INTO context_snapshots (
          host_session_id, agent, project_key, workstream_session_id, mode, rendered_text,
          rendered_hash, memory_version, token_count, created_at, refreshed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(host_session_id, agent) DO UPDATE SET
          project_key = excluded.project_key,
          workstream_session_id = excluded.workstream_session_id,
          mode = excluded.mode,
          rendered_text = excluded.rendered_text,
          rendered_hash = excluded.rendered_hash,
          memory_version = excluded.memory_version,
          token_count = excluded.token_count,
          created_at = excluded.created_at,
          refreshed_at = excluded.refreshed_at`,
      )
      .run(
        snapshot.hostSessionId,
        snapshot.agent,
        snapshot.projectKey ?? null,
        snapshot.workstreamSessionId ?? null,
        snapshot.mode,
        snapshot.renderedText,
        snapshot.renderedHash,
        snapshot.memoryVersion,
        snapshot.tokenCount,
        snapshot.createdAt,
        snapshot.refreshedAt ?? null,
      );
  }

  async delete(hostSessionId: string, agent: string): Promise<void> {
    this.database
      .prepare("DELETE FROM context_snapshots WHERE host_session_id = ? AND agent = ?")
      .run(hostSessionId, agent);
  }
}
