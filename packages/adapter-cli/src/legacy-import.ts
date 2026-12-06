import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { DecisionContent, DecisionService, DecisionType } from "@agent-mem/core";
import { NodeSqliteDriver, type SqliteDatabase } from "@agent-mem/core/sqlite";

export interface LegacyImportOptions {
  readonly from: string;
  readonly projectKey?: string;
  readonly dryRun?: boolean;
}

export interface LegacyImportError {
  readonly id: string;
  readonly message: string;
}

export interface LegacyImportResult {
  readonly from: string;
  readonly dryRun: boolean;
  readonly total: number;
  readonly imported: number;
  readonly skippedExisting: number;
  readonly skippedArchived: number;
  readonly rejected: number;
  readonly errors: readonly LegacyImportError[];
}

interface LegacyDecisionRow {
  readonly id: string | number | bigint;
  readonly session_id: string | null;
  readonly agent_id: string | null;
  readonly author_type: string | null;
  readonly content: string | null;
  readonly decision_type: string | null;
  readonly timestamp: string | number | bigint | null;
  readonly archived: number | bigint | null;
}

const DECISION_TYPES: readonly DecisionType[] = ["architecture", "code_change", "plan", "note"];

function parseContent(value: string | null): DecisionContent | undefined {
  if (value === null) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const record = parsed as Record<string, unknown>;
  const summary = typeof record.summary === "string" ? record.summary.trim() : "";
  if (summary.length === 0) {
    return undefined;
  }
  const diff = typeof record.diff === "string" && record.diff.length > 0 ? record.diff : undefined;
  const tags = Array.isArray(record.tags)
    ? record.tags.filter((tag): tag is string => typeof tag === "string" && tag.length > 0)
    : undefined;
  return {
    summary,
    ...(diff === undefined ? {} : { diff }),
    ...(tags === undefined || tags.length === 0 ? {} : { tags }),
  };
}

function parseTimestamp(value: LegacyDecisionRow["timestamp"]): string {
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.valueOf())) {
      return parsed.toISOString();
    }
  }
  const numeric = typeof value === "bigint" ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isFinite(numeric) || numeric <= 0) {
    return new Date().toISOString();
  }
  const magnitude = Math.abs(numeric);
  const milliseconds =
    magnitude > 1e15 ? Math.floor(numeric / 1e6) : magnitude > 1e11 ? numeric : numeric * 1000;
  const parsed = new Date(milliseconds);
  return Number.isNaN(parsed.valueOf()) ? new Date().toISOString() : parsed.toISOString();
}

function mapDecisionType(value: string | null): DecisionType {
  return DECISION_TYPES.includes(value as DecisionType) ? (value as DecisionType) : "note";
}

function rowId(row: LegacyDecisionRow): string {
  return String(row.id);
}

async function readLegacyRows(database: SqliteDatabase): Promise<readonly LegacyDecisionRow[]> {
  const table = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'decisions'")
    .get<{ name: string }>();
  if (table === undefined) {
    throw new Error("Legacy database has no decisions table.");
  }
  return database
    .prepare(
      `SELECT id, session_id, agent_id, author_type, content,
              decision_type, timestamp, archived
       FROM decisions
       ORDER BY id ASC`,
    )
    .all<LegacyDecisionRow>();
}

export async function importLegacyDecisions(
  decisions: DecisionService,
  options: LegacyImportOptions,
): Promise<LegacyImportResult> {
  if (!existsSync(options.from)) {
    throw new Error(`Legacy database not found: ${options.from}`);
  }
  const database = await new NodeSqliteDriver().open(options.from);
  try {
    const rows = await readLegacyRows(database);
    const sourceKey = createHash("sha256").update(options.from).digest("hex").slice(0, 16);
    const errors: LegacyImportError[] = [];
    let imported = 0;
    let skippedExisting = 0;
    let skippedArchived = 0;
    let rejected = 0;

    for (const row of rows) {
      const id = rowId(row);
      if (Number(row.archived ?? 0) === 1) {
        skippedArchived += 1;
        continue;
      }
      const sessionId = row.session_id?.trim() || "legacy";
      const idempotencyKey = `legacy:${sourceKey}:${id}`;
      const existing = await decisions.findByIdempotencyKey(idempotencyKey, sessionId);
      if (existing !== undefined) {
        skippedExisting += 1;
        continue;
      }

      const content = parseContent(row.content);
      if (content === undefined) {
        rejected += 1;
        errors.push({ id, message: "Missing or invalid content JSON." });
        continue;
      }

      if (options.dryRun === true) {
        imported += 1;
        continue;
      }

      try {
        await decisions.record({
          sessionId,
          workstreamId: sessionId,
          actorId: row.agent_id?.trim() || "legacy-agent",
          authorType: row.author_type === "user" ? "user" : "agent",
          decisionType: mapDecisionType(row.decision_type),
          content,
          source: "legacy-import",
          idempotencyKey,
          timestamp: parseTimestamp(row.timestamp),
          ...(options.projectKey === undefined ? {} : { projectKey: options.projectKey }),
          metadata: {
            legacyId: id,
            legacySessionId: row.session_id,
            legacyAgentId: row.agent_id,
            legacyDecisionType: row.decision_type,
            legacyTimestamp: row.timestamp === null ? null : String(row.timestamp),
          },
        });
        imported += 1;
      } catch (error) {
        rejected += 1;
        errors.push({
          id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      from: options.from,
      dryRun: options.dryRun === true,
      total: rows.length,
      imported,
      skippedExisting,
      skippedArchived,
      rejected,
      errors,
    };
  } finally {
    database.close();
  }
}
