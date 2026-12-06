import { SqliteActivityStore } from "./activity-store.js";
import { SqliteDecisionStore } from "./decision-store.js";
import { NodeSqliteDriver, type SqliteDatabase, type SqliteDriver } from "./driver.js";
import { SqliteLockStore } from "./lock-store.js";
import { SqliteMemoryStore } from "./memory-store.js";
import { configureDatabase, migrate } from "./migrations.js";
import { SqliteProposalStore } from "./proposal-store.js";
import { SqliteSkillOverlayStore } from "./skill-overlay-store.js";
import { SqliteSkillStore } from "./skill-store.js";
import { SqliteContextSnapshotStore } from "./snapshot-store.js";
import type { StoreOptions } from "./store-options.js";

export * from "./activity-store.js";
export * from "./decision-store.js";
export * from "./driver.js";
export * from "./fts.js";
export * from "./lock-store.js";
export * from "./memory-store.js";
export * from "./migrations.js";
export * from "./proposal-store.js";
export * from "./row-helpers.js";
export * from "./skill-overlay-store.js";
export * from "./skill-store.js";
export * from "./snapshot-store.js";
export * from "./store-options.js";

export interface OpenSqliteOptions extends StoreOptions {
  readonly driver?: SqliteDriver;
}

export interface SqliteStores {
  readonly database: SqliteDatabase;
  readonly decisions: SqliteDecisionStore;
  readonly memory: SqliteMemoryStore;
  readonly skills: SqliteSkillStore;
  readonly skillOverlays: SqliteSkillOverlayStore;
  readonly proposals: SqliteProposalStore;
  readonly snapshots: SqliteContextSnapshotStore;
  readonly locks: SqliteLockStore;
  readonly activity: SqliteActivityStore;
}

export async function openSqliteDatabase(
  path: string,
  options: OpenSqliteOptions = {},
): Promise<SqliteDatabase> {
  const driver = options.driver ?? new NodeSqliteDriver();
  const database = await driver.open(path);
  configureDatabase(database);
  migrate(database);
  return database;
}

export function createSqliteStores(
  database: SqliteDatabase,
  options: StoreOptions = {},
): SqliteStores {
  return {
    database,
    decisions: new SqliteDecisionStore(database, options),
    memory: new SqliteMemoryStore(database, options),
    skills: new SqliteSkillStore(database),
    skillOverlays: new SqliteSkillOverlayStore(database),
    proposals: new SqliteProposalStore(database),
    snapshots: new SqliteContextSnapshotStore(database),
    locks: new SqliteLockStore(database),
    activity: new SqliteActivityStore(database),
  };
}
