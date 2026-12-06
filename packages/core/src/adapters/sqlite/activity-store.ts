import type { ActivityRecord, ActivityStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import {
  asObject,
  asOptionalString,
  asString,
  optional,
  type SqliteRow,
  toJson,
} from "./row-helpers.js";

function mapActivity(row: SqliteRow): ActivityRecord {
  return {
    id: asString(row.id),
    hostSessionId: asString(row.host_session_id),
    actorId: asString(row.actor_id),
    kind: asString(row.kind),
    ...optional(asOptionalString(row.path), "path"),
    ...optional(asObject(row.metadata), "metadata"),
    createdAt: asString(row.created_at),
  };
}

export class SqliteActivityStore implements ActivityStore {
  constructor(private readonly database: SqliteDatabase) {}

  async record(activity: ActivityRecord): Promise<void> {
    this.database
      .prepare(
        `INSERT INTO activity (id, host_session_id, actor_id, kind, path, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        activity.id,
        activity.hostSessionId,
        activity.actorId,
        activity.kind,
        activity.path ?? null,
        activity.metadata === undefined ? null : toJson(activity.metadata),
        activity.createdAt,
      );
  }

  async list(hostSessionId: string, limit = 50): Promise<readonly ActivityRecord[]> {
    const rows = this.database
      .prepare(
        `SELECT * FROM activity
         WHERE host_session_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all<SqliteRow>(hostSessionId, Math.max(1, Math.min(limit, 200)));
    return rows.map(mapActivity);
  }
}
