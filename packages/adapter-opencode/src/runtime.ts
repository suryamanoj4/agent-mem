import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type AgentMemConfig,
  ContextAssembler,
  DecisionService,
  type DeepPartial,
  LockService,
  MemoryService,
  ProposalService,
  resolveConfig,
  SkillService,
} from "@agent-mem/core";
import { createPrivacyFilter } from "@agent-mem/core/privacy";
import { FileSkillProjection } from "@agent-mem/core/skills";
import {
  createSqliteStores,
  openSqliteDatabase,
  type SqliteDatabase,
  type SqliteStores,
} from "@agent-mem/core/sqlite";

export interface OpenCodeAdapterOptions {
  readonly dataDir?: string;
  readonly databasePath?: string;
  readonly projectKey?: string;
  readonly workstream?: string;
  readonly config?: DeepPartial<AgentMemConfig>;
}

export interface OpenCodeRuntime {
  readonly database: SqliteDatabase;
  readonly stores: SqliteStores;
  readonly config: AgentMemConfig;
  readonly projectKey?: string;
  readonly workstream?: string;
  readonly memory: MemoryService;
  readonly decisions: DecisionService;
  readonly skills: SkillService;
  readonly proposals: ProposalService;
  readonly locks: LockService;
  readonly context: ContextAssembler;
  close(): void;
}

function expandHome(input: string): string {
  return input === "~"
    ? homedir()
    : input.startsWith("~/")
      ? join(homedir(), input.slice(2))
      : input;
}

export async function createOpenCodeRuntime(
  options: OpenCodeAdapterOptions = {},
): Promise<OpenCodeRuntime> {
  const home = expandHome(options.dataDir ?? options.config?.home ?? "~/.agent-mem");
  const config = resolveConfig({ ...options.config, home });
  const databasePath = options.databasePath ?? join(home, "agent-mem.db");
  mkdirSync(dirname(databasePath), { recursive: true });

  const database = await openSqliteDatabase(databasePath);
  const stores = createSqliteStores(database);
  const privacy = createPrivacyFilter({
    patterns: config.privacy.patterns,
    redactSecrets: config.privacy.redactSecrets,
    blockPromptInjection: config.privacy.blockPromptInjection,
  });
  const clock = { now: () => new Date() };
  const ids = { next: () => randomUUID() };

  return {
    database,
    stores,
    config,
    ...(options.projectKey === undefined ? {} : { projectKey: options.projectKey }),
    ...(options.workstream === undefined ? {} : { workstream: options.workstream }),
    memory: new MemoryService({
      store: stores.memory,
      proposals: stores.proposals,
      privacy,
      clock,
      ids,
      config,
    }),
    decisions: new DecisionService({ store: stores.decisions, privacy }),
    skills: new SkillService({
      store: stores.skills,
      proposals: stores.proposals,
      projection: new FileSkillProjection(),
      privacy,
      clock,
      ids,
      config,
    }),
    proposals: new ProposalService({ store: stores.proposals, clock }),
    locks: new LockService({ store: stores.locks, clock, config }),
    context: new ContextAssembler({
      memory: stores.memory,
      decisions: stores.decisions,
      locks: stores.locks,
      snapshots: stores.snapshots,
      skills: stores.skills,
      privacy,
      clock,
      config,
    }),
    close: () => database.close(),
  };
}
