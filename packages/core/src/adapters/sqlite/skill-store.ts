import type {
  Skill,
  SkillRevision,
  SkillScope,
  SkillSource,
  SkillStatus,
} from "../../domain/skill.js";
import type { SkillStore } from "../../ports/stores.js";
import type { SqliteDatabase } from "./driver.js";
import {
  asBoolean,
  asNumber,
  asOptionalString,
  asString,
  optional,
  type SqliteRow,
} from "./row-helpers.js";

function mapSkill(row: SqliteRow | undefined): Skill | undefined {
  if (row === undefined) {
    return undefined;
  }
  return {
    id: asString(row.id),
    managed: asBoolean(row.managed),
    scope: asString(row.scope, "global") as SkillScope,
    ...optional(asOptionalString(row.project_key), "projectKey"),
    path: asString(row.path),
    ...optional(asOptionalString(row.archived_path), "archivedPath"),
    name: asString(row.name),
    description: asString(row.description),
    version: asNumber(row.version, 1),
    contentHash: asString(row.content_hash),
    status: asString(row.status, "active") as SkillStatus,
    source: asString(row.source, "import") as SkillSource,
    locked: asBoolean(row.locked),
    ...optional(asOptionalString(row.last_used_at), "lastUsedAt"),
    successCount: asNumber(row.success_count),
    failureCount: asNumber(row.failure_count),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapRevision(row: SqliteRow): SkillRevision {
  return {
    id: asString(row.id),
    skillId: asString(row.skill_id),
    version: asNumber(row.version, 1),
    content: asString(row.content),
    contentHash: asString(row.content_hash),
    source: asString(row.source, "import") as SkillSource,
    ...optional(asOptionalString(row.reason), "reason"),
    createdAt: asString(row.created_at),
  };
}

export class SqliteSkillStore implements SkillStore {
  constructor(private readonly database: SqliteDatabase) {}

  async save(skill: Skill): Promise<Skill> {
    this.database
      .prepare(
        `INSERT INTO skills (
          id, managed, scope, project_key, path, archived_path, name,
          description, version, content_hash, status, source, locked,
          last_used_at, success_count, failure_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          managed = excluded.managed,
          scope = excluded.scope,
          project_key = excluded.project_key,
          path = excluded.path,
          archived_path = excluded.archived_path,
          name = excluded.name,
          description = excluded.description,
          version = excluded.version,
          content_hash = excluded.content_hash,
          status = excluded.status,
          source = excluded.source,
          locked = excluded.locked,
          last_used_at = excluded.last_used_at,
          success_count = excluded.success_count,
          failure_count = excluded.failure_count,
          updated_at = excluded.updated_at`,
      )
      .run(
        skill.id,
        skill.managed ? 1 : 0,
        skill.scope,
        skill.projectKey ?? null,
        skill.path,
        skill.archivedPath ?? null,
        skill.name,
        skill.description,
        skill.version,
        skill.contentHash,
        skill.status,
        skill.source,
        skill.locked ? 1 : 0,
        skill.lastUsedAt ?? null,
        skill.successCount,
        skill.failureCount,
        skill.createdAt,
        skill.updatedAt,
      );
    return skill;
  }

  async getById(id: string): Promise<Skill | undefined> {
    const row = this.database.prepare("SELECT * FROM skills WHERE id = ?").get<SqliteRow>(id);
    return mapSkill(row);
  }

  async findByPath(
    scope: SkillScope,
    projectKey: string | undefined,
    path: string,
  ): Promise<Skill | undefined> {
    const row = this.database
      .prepare(
        `SELECT * FROM skills
         WHERE scope = ? AND ifnull(project_key, '') = ifnull(?, '') AND path = ?`,
      )
      .get<SqliteRow>(scope, projectKey ?? null, path);
    return mapSkill(row);
  }

  async list(scope?: SkillScope, projectKey?: string): Promise<readonly Skill[]> {
    const clauses = ["status = 'active'"];
    const params: (string | number)[] = [];
    if (scope !== undefined) {
      clauses.push("scope = ?");
      params.push(scope);
    }
    if (projectKey !== undefined) {
      clauses.push("(project_key IS NULL OR project_key = ?)");
      params.push(projectKey);
    }
    const rows = this.database
      .prepare(`SELECT * FROM skills WHERE ${clauses.join(" AND ")} ORDER BY name ASC`)
      .all<SqliteRow>(...params);
    return rows.map(mapSkill).filter((skill): skill is Skill => skill !== undefined);
  }

  async listArchived(
    olderThan: string,
    scope?: SkillScope,
    projectKey?: string,
  ): Promise<readonly Skill[]> {
    const clauses = ["status = 'archived'", "managed = 1", "locked = 0", "updated_at < ?"];
    const params: (string | number)[] = [olderThan];
    if (scope !== undefined) {
      clauses.push("scope = ?");
      params.push(scope);
    }
    if (projectKey !== undefined) {
      clauses.push("(project_key IS NULL OR project_key = ?)");
      params.push(projectKey);
    }
    const rows = this.database
      .prepare(`SELECT * FROM skills WHERE ${clauses.join(" AND ")} ORDER BY updated_at ASC`)
      .all<SqliteRow>(...params);
    return rows.map(mapSkill).filter((skill): skill is Skill => skill !== undefined);
  }

  async archive(id: string, updatedAt: string, archivedPath?: string): Promise<void> {
    this.database
      .prepare(
        "UPDATE skills SET status = 'archived', archived_path = ?, updated_at = ? WHERE id = ?",
      )
      .run(archivedPath ?? null, updatedAt, id);
  }

  async delete(id: string): Promise<void> {
    this.database.prepare("DELETE FROM skills WHERE id = ? AND status = 'archived'").run(id);
  }

  async remove(id: string): Promise<void> {
    this.database.prepare("DELETE FROM skills WHERE id = ?").run(id);
  }

  async saveRevision(revision: SkillRevision): Promise<void> {
    this.database
      .prepare(
        `INSERT INTO skill_revisions (
          id, skill_id, version, content, content_hash, source, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        revision.id,
        revision.skillId,
        revision.version,
        revision.content,
        revision.contentHash,
        revision.source,
        revision.reason ?? null,
        revision.createdAt,
      );
  }

  async listRevisions(skillId: string): Promise<readonly SkillRevision[]> {
    const rows = this.database
      .prepare(
        `SELECT * FROM skill_revisions
         WHERE skill_id = ?
         ORDER BY version DESC`,
      )
      .all<SqliteRow>(skillId);
    return rows.map(mapRevision);
  }
}
