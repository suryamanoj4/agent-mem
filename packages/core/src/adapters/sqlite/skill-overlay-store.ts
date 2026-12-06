import type { SkillOverlay, SkillOverlayStatus, SkillSource } from "../../domain/skill.js";
import type { SkillOverlayStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import {
  asNumber,
  asOptionalString,
  asString,
  asStringArray,
  optional,
  type SqliteRow,
  toJson,
} from "./row-helpers.js";

function mapOverlay(row: SqliteRow | undefined): SkillOverlay | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    id: asString(row.id),
    skillId: asString(row.skill_id),
    version: asNumber(row.version, 1),
    content: asString(row.content),
    contentHash: asString(row.content_hash),
    status: asString(row.status, "active") as SkillOverlayStatus,
    source: asString(row.source, "agent") as SkillSource,
    confidence: asNumber(row.confidence, 0.5),
    evidence: asStringArray(row.evidence),
    baseVersion: asNumber(row.base_version, 1),
    baseHash: asString(row.base_hash),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    ...optional(asOptionalString(row.merged_at), "mergedAt"),
    ...optional(asOptionalString(row.merged_revision_id), "mergedRevisionId"),
  };
}

const INSERT_OVERLAY = `INSERT INTO skill_overlays (
  id, skill_id, version, content, content_hash, status, source,
  confidence, evidence, base_version, base_hash, created_at, updated_at,
  merged_at, merged_revision_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function overlayValues(overlay: SkillOverlay): readonly (string | number | null)[] {
  return [
    overlay.id,
    overlay.skillId,
    overlay.version,
    overlay.content,
    overlay.contentHash,
    overlay.status,
    overlay.source,
    overlay.confidence,
    toJson(overlay.evidence),
    overlay.baseVersion,
    overlay.baseHash,
    overlay.createdAt,
    overlay.updatedAt,
    overlay.mergedAt ?? null,
    overlay.mergedRevisionId ?? null,
  ];
}

export class SqliteSkillOverlayStore implements SkillOverlayStore {
  constructor(private readonly database: SqliteDatabase) {}

  async save(overlay: SkillOverlay): Promise<SkillOverlay> {
    this.database
      .prepare(
        `${INSERT_OVERLAY}
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          content = excluded.content,
          content_hash = excluded.content_hash,
          status = excluded.status,
          source = excluded.source,
          confidence = excluded.confidence,
          evidence = excluded.evidence,
          base_version = excluded.base_version,
          base_hash = excluded.base_hash,
          updated_at = excluded.updated_at,
          merged_at = excluded.merged_at,
          merged_revision_id = excluded.merged_revision_id`,
      )
      .run(...overlayValues(overlay));
    return overlay;
  }

  async create(overlay: SkillOverlay): Promise<boolean> {
    const result = this.database
      .prepare(`${INSERT_OVERLAY} ON CONFLICT DO NOTHING`)
      .run(...overlayValues(overlay));
    return result.changes > 0;
  }

  async update(overlay: SkillOverlay, expectedVersion: number): Promise<boolean> {
    const result = this.database
      .prepare(
        `UPDATE skill_overlays SET
          version = ?,
          content = ?,
          content_hash = ?,
          status = ?,
          source = ?,
          confidence = ?,
          evidence = ?,
          base_version = ?,
          base_hash = ?,
          updated_at = ?,
          merged_at = ?,
          merged_revision_id = ?
        WHERE id = ? AND version = ? AND status IN ('active', 'ready')`,
      )
      .run(
        overlay.version,
        overlay.content,
        overlay.contentHash,
        overlay.status,
        overlay.source,
        overlay.confidence,
        toJson(overlay.evidence),
        overlay.baseVersion,
        overlay.baseHash,
        overlay.updatedAt,
        overlay.mergedAt ?? null,
        overlay.mergedRevisionId ?? null,
        overlay.id,
        expectedVersion,
      );
    return result.changes > 0;
  }

  async getById(id: string): Promise<SkillOverlay | undefined> {
    return mapOverlay(
      this.database.prepare("SELECT * FROM skill_overlays WHERE id = ?").get<SqliteRow>(id),
    );
  }

  async getActive(skillId: string): Promise<SkillOverlay | undefined> {
    return mapOverlay(
      this.database
        .prepare(
          `SELECT * FROM skill_overlays
           WHERE skill_id = ? AND status IN ('active', 'ready')
           ORDER BY version DESC
           LIMIT 1`,
        )
        .get<SqliteRow>(skillId),
    );
  }

  async list(skillId: string, status?: SkillOverlayStatus): Promise<readonly SkillOverlay[]> {
    const rows =
      status === undefined
        ? this.database
            .prepare(
              `SELECT * FROM skill_overlays
               WHERE skill_id = ?
               ORDER BY version DESC`,
            )
            .all<SqliteRow>(skillId)
        : this.database
            .prepare(
              `SELECT * FROM skill_overlays
               WHERE skill_id = ? AND status = ?
               ORDER BY version DESC`,
            )
            .all<SqliteRow>(skillId, status);
    return rows.map(mapOverlay).filter((overlay): overlay is SkillOverlay => overlay !== undefined);
  }

  async nextVersion(skillId: string): Promise<number> {
    const row = this.database
      .prepare(
        "SELECT coalesce(max(version), 0) + 1 AS next FROM skill_overlays WHERE skill_id = ?",
      )
      .get<SqliteRow>(skillId);
    return asNumber(row?.next, 1);
  }
}
