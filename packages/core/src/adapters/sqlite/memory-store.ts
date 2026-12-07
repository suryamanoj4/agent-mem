import type {
  MemoryEntry,
  MemoryKind,
  MemoryRevision,
  MemoryScope,
  MemorySource,
  MemoryStatus,
  TrustLevel,
} from "../../domain/memory.js";
import type { MemoryStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import { toFtsQuery } from "./fts.js";
import { asNumber, asOptionalString, asString, optional, type SqliteRow } from "./row-helpers.js";
import { resolveStoreOptions, type StoreOptions } from "./store-options.js";

function mapMemory(row: SqliteRow | undefined): MemoryEntry | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    id: asString(row.id),
    scope: asString(row.scope, "agent") as MemoryScope,
    ...optional(asOptionalString(row.project_key), "projectKey"),
    ...optional(asOptionalString(row.session_id), "sessionId"),
    kind: asString(row.kind, "fact") as MemoryKind,
    content: asString(row.content),
    contentHash: asString(row.content_hash),
    charCount: asNumber(row.char_count),
    version: asNumber(row.version, 1),
    status: asString(row.status, "active") as MemoryStatus,
    source: asString(row.source, "import") as MemorySource,
    confidence: asNumber(row.confidence, 0.5),
    trust: asString(row.trust, "agent") as TrustLevel,
    ...optional(asOptionalString(row.supersedes_id), "supersedesId"),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    ...optional(asOptionalString(row.last_used_at), "lastUsedAt"),
  };
}

function mapRevision(row: SqliteRow): MemoryRevision {
  return {
    id: asString(row.id),
    memoryId: asString(row.memory_id),
    version: asNumber(row.version, 1),
    content: asString(row.content),
    contentHash: asString(row.content_hash),
    source: asString(row.source, "import") as MemorySource,
    ...optional(asOptionalString(row.reason), "reason"),
    createdAt: asString(row.created_at),
  };
}

export class SqliteMemoryStore implements MemoryStore {
  private readonly database: SqliteDatabase;
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(database: SqliteDatabase, options: StoreOptions = {}) {
    this.database = database;
    const resolved = resolveStoreOptions(options);
    this.now = resolved.now;
    this.id = resolved.id;
  }

  async save(entry: MemoryEntry): Promise<MemoryEntry> {
    this.database
      .prepare(
        `INSERT INTO memory_entries (
          id, scope, project_key, session_id, kind, content, content_hash, char_count,
          version, status, source, confidence, trust, supersedes_id, created_at,
          updated_at, last_used_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          scope = excluded.scope,
          project_key = excluded.project_key,
          session_id = excluded.session_id,
          kind = excluded.kind,
          content = excluded.content,
          content_hash = excluded.content_hash,
          char_count = excluded.char_count,
          version = excluded.version,
          status = excluded.status,
          source = excluded.source,
          confidence = excluded.confidence,
          trust = excluded.trust,
          supersedes_id = excluded.supersedes_id,
          updated_at = excluded.updated_at,
          last_used_at = excluded.last_used_at`,
      )
      .run(
        entry.id,
        entry.scope,
        entry.projectKey ?? null,
        entry.sessionId ?? null,
        entry.kind,
        entry.content,
        entry.contentHash,
        entry.charCount,
        entry.version,
        entry.status,
        entry.source,
        entry.confidence,
        entry.trust,
        entry.supersedesId ?? null,
        entry.createdAt,
        entry.updatedAt,
        entry.lastUsedAt ?? null,
      );
    return entry;
  }

  async getById(id: string): Promise<MemoryEntry | undefined> {
    const row = this.database
      .prepare("SELECT * FROM memory_entries WHERE id = ?")
      .get<SqliteRow>(id);
    return mapMemory(row);
  }

  async findActiveByHash(
    scope: MemoryScope,
    projectKey: string | undefined,
    sessionId: string | undefined,
    contentHash: string,
  ): Promise<MemoryEntry | undefined> {
    const row = this.database
      .prepare(
        `SELECT * FROM memory_entries
         WHERE scope = ? AND ifnull(project_key, '') = ifnull(?, '')
           AND (scope != 'workstream' OR ifnull(session_id, '') = ifnull(?, ''))
           AND content_hash = ? AND status = 'active'
         LIMIT 1`,
      )
      .get<SqliteRow>(scope, projectKey ?? null, sessionId ?? null, contentHash);
    return mapMemory(row);
  }

  async list(
    scope: MemoryScope,
    projectKey?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]> {
    const clauses = ["scope = ?", "status = 'active'"];
    const params: (string | null)[] = [scope];
    if (projectKey !== undefined) {
      clauses.push("project_key = ?");
      params.push(projectKey);
    }
    if (sessionId !== undefined) {
      clauses.push("(scope != 'workstream' OR session_id = ?)");
      params.push(sessionId);
    } else if (scope === "workstream") {
      return [];
    }
    const rows = this.database
      .prepare(
        `SELECT * FROM memory_entries
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC`,
      )
      .all<SqliteRow>(...params);

    return rows.map(mapMemory).filter((entry): entry is MemoryEntry => entry !== undefined);
  }

  async listAllActive(projectKey?: string, sessionId?: string): Promise<readonly MemoryEntry[]> {
    const clauses = ["status = 'active'"];
    const params: (string | null)[] = [];
    if (projectKey !== undefined) {
      clauses.push("(project_key IS NULL OR project_key = ?)");
      params.push(projectKey);
    }
    if (sessionId !== undefined) {
      clauses.push("(scope != 'workstream' OR session_id = ?)");
      params.push(sessionId);
    } else {
      clauses.push("scope != 'workstream'");
    }
    const rows = this.database
      .prepare(
        `SELECT * FROM memory_entries
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC`,
      )
      .all<SqliteRow>(...params);

    return rows.map(mapMemory).filter((entry): entry is MemoryEntry => entry !== undefined);
  }

  async search(
    query: string,
    options: {
      scope?: MemoryScope;
      projectKey?: string;
      sessionId?: string;
      limit?: number;
    } = {},
  ): Promise<readonly MemoryEntry[]> {
    const ftsQuery = toFtsQuery(query);
    if (ftsQuery.length === 0) {
      return [];
    }

    const clauses = ["memory_fts MATCH ?", "m.status = 'active'"];
    const params: (string | number)[] = [ftsQuery];
    if (options.scope !== undefined) {
      clauses.push("m.scope = ?");
      params.push(options.scope);
    }
    if (options.projectKey !== undefined) {
      clauses.push(
        "(m.project_key = ? OR (m.project_key IS NULL AND m.scope IN ('user', 'agent')))",
      );
      params.push(options.projectKey);
    }
    if (options.sessionId !== undefined) {
      clauses.push("(m.scope != 'workstream' OR m.session_id = ?)");
      params.push(options.sessionId);
    } else {
      clauses.push("m.scope != 'workstream'");
    }
    params.push(Math.max(1, Math.min(options.limit ?? 20, 100)));

    const rows = this.database
      .prepare(
        `SELECT m.* FROM memory_entries m
         JOIN memory_fts ON memory_fts.rowid = m.rowid
         WHERE ${clauses.join(" AND ")}
         ORDER BY m.updated_at DESC
         LIMIT ?`,
      )
      .all<SqliteRow>(...params);

    return rows.map(mapMemory).filter((entry): entry is MemoryEntry => entry !== undefined);
  }

  async archive(id: string, updatedAt: string): Promise<void> {
    this.database
      .prepare("UPDATE memory_entries SET status = 'archived', updated_at = ? WHERE id = ?")
      .run(updatedAt, id);
  }

  async saveRevision(revision: MemoryRevision): Promise<void> {
    this.database
      .prepare(
        `INSERT INTO memory_revisions (
          id, memory_id, version, content, content_hash, source, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        revision.id,
        revision.memoryId,
        revision.version,
        revision.content,
        revision.contentHash,
        revision.source,
        revision.reason ?? null,
        revision.createdAt,
      );
  }

  async listRevisions(memoryId: string): Promise<readonly MemoryRevision[]> {
    const rows = this.database
      .prepare(
        `SELECT * FROM memory_revisions
         WHERE memory_id = ?
         ORDER BY version DESC`,
      )
      .all<SqliteRow>(memoryId);
    return rows.map(mapRevision);
  }

  /** Allocate a revision id and timestamp using the store's generators. */
  nextRevisionId(): string {
    return this.id();
  }

  nowIso(): string {
    return this.now().toISOString();
  }
}
