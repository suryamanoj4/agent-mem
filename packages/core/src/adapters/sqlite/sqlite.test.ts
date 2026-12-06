import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MemoryEntry } from "../../domain/memory.js";
import type { LearningProposal } from "../../domain/proposal.js";
import type { Skill } from "../../domain/skill.js";
import {
  CURRENT_SCHEMA_VERSION,
  createSqliteStores,
  migrate,
  openSqliteDatabase,
  readSchemaVersion,
  type SqliteDatabase,
  type SqliteStores,
} from "./index.js";

let database: SqliteDatabase;
let stores: SqliteStores;

beforeEach(async () => {
  database = await openSqliteDatabase(":memory:");
  stores = createSqliteStores(database);
});

afterEach(() => {
  database.close();
});

describe("sqlite migrations", () => {
  it("records the current schema version", () => {
    expect(readSchemaVersion(database)).toBe(CURRENT_SCHEMA_VERSION);
    const second = migrate(database);
    expect(second.from).toBe(CURRENT_SCHEMA_VERSION);
    expect(second.to).toBe(CURRENT_SCHEMA_VERSION);
  });
});

describe("concurrent migration", () => {
  it("opens a fresh database safely from multiple connections", async () => {
    const directory = await mkdtemp(join(tmpdir(), "agent-mem-migrate-"));
    const path = join(directory, "concurrent.db");
    const connections = await Promise.all(
      Array.from({ length: 4 }, () => openSqliteDatabase(path)),
    );
    try {
      for (const connection of connections) {
        expect(readSchemaVersion(connection)).toBe(CURRENT_SCHEMA_VERSION);
      }
    } finally {
      for (const connection of connections) {
        connection.close();
      }
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("decision store", () => {
  it("appends decisions and searches the FTS index", async () => {
    const decision = await stores.decisions.append({
      sessionId: "feature-auth",
      actorId: "opencode/build",
      authorType: "agent",
      decisionType: "architecture",
      content: {
        summary: "Use SQLite WAL mode for concurrent reads",
        tags: ["storage", "sqlite"],
      },
    });

    expect(decision.id).toBeTruthy();
    expect(decision.archived).toBe(false);

    const results = await stores.decisions.search({
      sessionId: "feature-auth",
      query: "SQLite WAL",
    });
    expect(results.map((result) => result.id)).toEqual([decision.id]);
  });

  it("is idempotent when an idempotency key is supplied", async () => {
    const input = {
      sessionId: "feature-auth",
      actorId: "opencode/build",
      authorType: "agent" as const,
      decisionType: "note" as const,
      content: { summary: "Repeated tool call should not duplicate." },
      idempotencyKey: "call-123",
    };

    const first = await stores.decisions.append(input);
    const second = await stores.decisions.append(input);
    expect(second.id).toBe(first.id);
  });

  it("does not let punctuation become an FTS operator", async () => {
    await stores.decisions.append({
      sessionId: "s",
      actorId: "a",
      authorType: "agent",
      decisionType: "note",
      content: { summary: "safe query handling" },
    });

    const results = await stores.decisions.search({
      sessionId: "s",
      query: 'safe" OR "query',
    });
    expect(results).toHaveLength(0);
    expect(await stores.decisions.search({ sessionId: "s", query: "safe query" })).toHaveLength(1);
  });
});

describe("memory store", () => {
  it("deduplicates active memory by scope and content hash", async () => {
    const entry: MemoryEntry = {
      id: "mem-1",
      scope: "user",
      kind: "preference",
      content: "Prefer concise answers.",
      contentHash: "hash-1",
      charCount: 24,
      version: 1,
      status: "active",
      source: "user",
      confidence: 1,
      trust: "user",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await stores.memory.save(entry);
    const found = await stores.memory.findActiveByHash("user", undefined, undefined, "hash-1");
    expect(found?.id).toBe("mem-1");
    expect(await stores.memory.list("user")).toHaveLength(1);
  });

  it("archives entries and stores revisions", async () => {
    const entry: MemoryEntry = {
      id: "mem-2",
      scope: "project",
      projectKey: "repo-1",
      kind: "convention",
      content: "Use npm workspaces.",
      contentHash: "hash-2",
      charCount: 18,
      version: 1,
      status: "active",
      source: "review",
      confidence: 0.8,
      trust: "approved",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await stores.memory.save(entry);
    await stores.memory.saveRevision({
      id: "rev-1",
      memoryId: entry.id,
      version: 1,
      content: entry.content,
      contentHash: entry.contentHash,
      source: "review",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await stores.memory.archive(entry.id, "2026-01-02T00:00:00.000Z");

    expect(await stores.memory.list("project", "repo-1")).toHaveLength(0);
    expect(await stores.memory.listRevisions(entry.id)).toHaveLength(1);
  });
});

describe("lock store", () => {
  const lock = {
    scopeKey: "worktree:/repo",
    path: "src/index.ts",
    ownerActor: "agent-a",
    hostSessionId: "host-1",
    acquiredAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T01:00:00.000Z",
    mode: "strict" as const,
  };

  it("allows only one live owner", async () => {
    expect(await stores.locks.acquire(lock)).toBe(true);
    expect(
      await stores.locks.acquire({
        ...lock,
        ownerActor: "agent-b",
        acquiredAt: "2026-01-01T00:10:00.000Z",
      }),
    ).toBe(false);
    expect(await stores.locks.release(lock.scopeKey, lock.path, "agent-b")).toBe(false);
    expect(await stores.locks.release(lock.scopeKey, lock.path, "agent-a")).toBe(true);
  });

  it("takes over an expired lock atomically", async () => {
    await stores.locks.acquire(lock);
    expect(
      await stores.locks.acquire({
        ...lock,
        ownerActor: "agent-b",
        acquiredAt: "2026-01-01T02:00:00.000Z",
        expiresAt: "2026-01-01T03:00:00.000Z",
      }),
    ).toBe(true);
    expect((await stores.locks.get(lock.scopeKey, lock.path))?.ownerActor).toBe("agent-b");
  });
});

describe("snapshot and proposal stores", () => {
  it("round-trips a frozen snapshot", async () => {
    await stores.snapshots.save({
      hostSessionId: "host-1",
      agent: "build",
      mode: "frozen",
      renderedText: "<agent_memory>hello</agent_memory>",
      renderedHash: "hash",
      memoryVersion: 1,
      tokenCount: 5,
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    expect((await stores.snapshots.get("host-1", "build"))?.memoryVersion).toBe(1);
    await stores.snapshots.delete("host-1", "build");
    expect(await stores.snapshots.get("host-1", "build")).toBeUndefined();
  });

  it("creates and resolves proposals", async () => {
    const proposal: LearningProposal = {
      id: "proposal-1",
      kind: "memory_add",
      scope: "project",
      targetType: "memory",
      proposedContent: "Use npm workspaces.",
      evidence: ["Repeated repository convention"],
      confidence: 0.7,
      status: "pending",
      source: "review",
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    await stores.proposals.create(proposal);
    expect(await stores.proposals.list("pending")).toHaveLength(1);
    const resolved = await stores.proposals.updateStatus(
      proposal.id,
      "approved",
      "2026-01-02T00:00:00.000Z",
    );
    expect(resolved?.status).toBe("approved");
  });
});

describe("skill store", () => {
  it("stores managed skills and revisions", async () => {
    const skill: Skill = {
      id: "skill-1",
      managed: true,
      scope: "project",
      projectKey: "repo-1",
      path: ".opencode/skills/agent-mem/release/SKILL.md",
      name: "release",
      description: "Release the package safely.",
      version: 1,
      contentHash: "hash",
      status: "active",
      source: "review",
      locked: false,
      successCount: 0,
      failureCount: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await stores.skills.save(skill);
    expect((await stores.skills.findByPath("project", "repo-1", skill.path))?.id).toBe(skill.id);
    await stores.skills.saveRevision({
      id: "skill-rev-1",
      skillId: skill.id,
      version: 1,
      content: "# release",
      contentHash: "hash",
      source: "review",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(await stores.skills.listRevisions(skill.id)).toHaveLength(1);
  });
});
