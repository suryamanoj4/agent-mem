import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Skill } from "../../domain/skill.js";
import { createSqliteStores, openSqliteDatabase } from "./index.js";
import { CURRENT_SCHEMA_VERSION, readSchemaVersion } from "./migrations.js";

function skill(id: string, path: string): Skill {
  const now = new Date().toISOString();
  return {
    id,
    managed: true,
    scope: "global",
    path,
    name: "Migration test",
    description: "A skill that must survive an upgrade.",
    version: 1,
    contentHash: "migration-hash",
    status: "active",
    source: "user",
    locked: false,
    successCount: 0,
    failureCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

describe("migration upgrades", () => {
  it("preserves skills and enforces unique paths when upgrading v5 to v6", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cairn-migration-"));
    const databasePath = join(directory, "cairn.db");

    try {
      let database = await openSqliteDatabase(databasePath);
      let stores = createSqliteStores(database);
      const existing = skill("skill-1", "/skills/migration/SKILL.md");
      await stores.skills.save(existing);

      database.exec("DROP INDEX IF EXISTS skills_active_path_unique");
      database.exec("DELETE FROM schema_migrations WHERE version = 6");
      database.exec("PRAGMA user_version = 5");
      database.close();

      database = await openSqliteDatabase(databasePath);
      stores = createSqliteStores(database);

      expect(readSchemaVersion(database)).toBe(CURRENT_SCHEMA_VERSION);
      await expect(stores.skills.getById(existing.id)).resolves.toMatchObject({
        id: existing.id,
        path: existing.path,
        version: 1,
        status: "active",
      });
      await expect(stores.skills.save(skill("skill-2", existing.path))).rejects.toThrow(/UNIQUE/);
      database.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
