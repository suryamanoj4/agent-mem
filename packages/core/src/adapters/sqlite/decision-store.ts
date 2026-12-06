import type { Decision, DecisionType } from "../../domain/decision.js";
import type { DecisionSearchInput, DecisionStore, NewDecision } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import {
  asBoolean,
  asObject,
  asOptionalString,
  asString,
  asStringArray,
  optional,
  type SqliteRow,
  toJson,
} from "./row-helpers.js";
import { resolveStoreOptions, type StoreOptions } from "./store-options.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function mapDecision(row: SqliteRow | undefined): Decision | undefined {
  if (row === undefined) {
    return undefined;
  }
  const tags = asStringArray(row.tags);
  return {
    id: asString(row.id),
    ...optional(asOptionalString(row.project_key), "projectKey"),
    ...optional(asOptionalString(row.workstream_id), "workstreamId"),
    sessionId: asString(row.session_id),
    actorId: asString(row.actor_id),
    authorType: asString(row.author_type) === "user" ? "user" : "agent",
    decisionType: asString(row.decision_type, "note") as DecisionType,
    content: {
      summary: asString(row.summary),
      ...optional(asOptionalString(row.diff), "diff"),
      ...(tags.length > 0 ? { tags } : {}),
    },
    ...optional(asOptionalString(row.source), "source"),
    ...optional(asOptionalString(row.idempotency_key), "idempotencyKey"),
    ...optional(asObject(row.metadata), "metadata"),
    timestamp: asString(row.timestamp),
    archived: asBoolean(row.archived),
  };
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}

/**
 * Convert user input into a safe FTS5 query. We intentionally treat every token
 * as a quoted literal phrase, so punctuation cannot become an operator.
 */
export function toFtsQuery(query: string): string {
  const tokens = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
}

export class SqliteDecisionStore implements DecisionStore {
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(
    private readonly database: SqliteDatabase,
    options: StoreOptions = {},
  ) {
    const resolved = resolveStoreOptions(options);
    this.now = resolved.now;
    this.id = resolved.id;
  }

  async append(input: NewDecision): Promise<Decision> {
    if (input.idempotencyKey !== undefined) {
      const existing = this.findByKey(input.idempotencyKey);
      if (existing !== undefined) {
        return existing;
      }
    }

    const decision: Decision = {
      ...input,
      id: this.id(),
      timestamp: this.now().toISOString(),
      archived: false,
    };

    this.database
      .prepare(
        `INSERT INTO decisions (
          id, project_key, workstream_id, session_id, actor_id, author_type,
          decision_type, summary, diff, tags, source, idempotency_key, metadata,
          timestamp, archived
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        decision.id,
        decision.projectKey ?? null,
        decision.workstreamId ?? null,
        decision.sessionId,
        decision.actorId,
        decision.authorType,
        decision.decisionType,
        decision.content.summary,
        decision.content.diff ?? null,
        toJson(decision.content.tags ?? []),
        decision.source ?? null,
        decision.idempotencyKey ?? null,
        decision.metadata === undefined ? null : toJson(decision.metadata),
        decision.timestamp,
      );

    return decision;
  }

  async getById(id: string): Promise<Decision | undefined> {
    const row = this.database.prepare("SELECT * FROM decisions WHERE id = ?").get<SqliteRow>(id);
    return mapDecision(row);
  }

  async search(input: DecisionSearchInput): Promise<readonly Decision[]> {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    let from = "FROM decisions d";

    const ftsQuery = input.query === undefined ? "" : toFtsQuery(input.query);
    if (input.query !== undefined) {
      if (ftsQuery.length === 0) {
        return [];
      }
      from += " JOIN decisions_fts ON decisions_fts.rowid = d.rowid";
      clauses.push("decisions_fts MATCH ?");
      params.push(ftsQuery);
    }

    clauses.push("d.session_id = ?");
    params.push(input.sessionId);

    if (input.includeArchived !== true) {
      clauses.push("d.archived = 0");
    }
    if (input.actorId !== undefined) {
      clauses.push("d.actor_id = ?");
      params.push(input.actorId);
    }
    if (input.decisionTypes !== undefined && input.decisionTypes.length > 0) {
      clauses.push(`d.decision_type IN (${input.decisionTypes.map(() => "?").join(", ")})`);
      params.push(...input.decisionTypes);
    }

    params.push(normalizeLimit(input.limit));
    const rows = this.database
      .prepare(
        `SELECT d.* ${from} WHERE ${clauses.join(" AND ")} ORDER BY d.timestamp DESC LIMIT ?`,
      )
      .all<SqliteRow>(...params);

    return rows.map((row) => mapDecision(row)).filter((row): row is Decision => row !== undefined);
  }

  async listByType(
    sessionId: string,
    decisionType: DecisionType,
    limit?: number,
  ): Promise<readonly Decision[]> {
    return this.search({
      sessionId,
      decisionTypes: [decisionType],
      ...(limit === undefined ? {} : { limit }),
    });
  }

  private findByKey(key: string): Decision | undefined {
    const row = this.database
      .prepare("SELECT * FROM decisions WHERE idempotency_key = ?")
      .get<SqliteRow>(key);
    return mapDecision(row);
  }
}
