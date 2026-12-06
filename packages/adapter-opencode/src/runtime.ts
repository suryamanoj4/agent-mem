import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type AgentMemConfig,
  ContextAssembler,
  DecisionService,
  type DeepPartial,
  LearningService,
  LockService,
  MemoryService,
  ProposalService,
  type ReviewExecutor,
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
  /**
   * Root directory OpenCode scans for global skills. Managed skills are written
   * under `<globalSkillsDir>/agent-mem` so OpenCode can discover them. Defaults
   * to `$XDG_CONFIG_HOME/opencode/skills` (or `~/.config/opencode/skills`).
   */
  readonly globalSkillsDir?: string;
  readonly projectKey?: string;
  readonly workstream?: string;
  readonly config?: DeepPartial<AgentMemConfig>;
}

export interface OpenCodeRuntime {
  readonly database: SqliteDatabase;
  readonly stores: SqliteStores;
  readonly config: AgentMemConfig;
  readonly home: string;
  readonly skillsRoot: string;
  readonly projectKey?: string;
  readonly workstream?: string;
  readonly memory: MemoryService;
  readonly decisions: DecisionService;
  readonly skills: SkillService;
  readonly learning: LearningService;
  readonly proposals: ProposalService;
  readonly locks: LockService;
  readonly context: ContextAssembler;
  close(): void;
}

export interface OpenCodeRuntimeDependencies {
  readonly reviewExecutor?: ReviewExecutor;
  readonly projectRoot?: string;
}

function readFileConfig(home: string): DeepPartial<AgentMemConfig> {
  const path = join(home, "config.json");
  if (!existsSync(path)) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as DeepPartial<AgentMemConfig>)
      : {};
  } catch {
    return {};
  }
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
  dependencies: OpenCodeRuntimeDependencies = {},
): Promise<OpenCodeRuntime> {
  const home = expandHome(options.dataDir ?? options.config?.home ?? "~/.agent-mem");
  const config = resolveConfig({
    ...readFileConfig(home),
    ...options.config,
    home,
  });
  const databasePath = options.databasePath ?? join(home, "agent-mem.db");
  const globalSkillsRoot =
    options.globalSkillsDir ??
    join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "opencode", "skills");
  const skillsRoot = join(expandHome(globalSkillsRoot), "agent-mem");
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
  const archiveDir = join(home, "archive", "skills");
  const managedRoots = [skillsRoot, archiveDir, join(home, "skills")];
  if (dependencies.projectRoot !== undefined) {
    managedRoots.push(
      join(dependencies.projectRoot, ".opencode", "skills", "agent-mem"),
      join(dependencies.projectRoot, ".agent-mem", "skills", "agent-mem"),
    );
  }

  return {
    database,
    stores,
    config,
    home,
    skillsRoot,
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
      overlays: stores.skillOverlays,
      proposals: stores.proposals,
      projection: new FileSkillProjection({ archiveDir, roots: managedRoots }),
      privacy,
      clock,
      ids,
      config,
    }),
    learning: new LearningService({
      proposals: stores.proposals,
      clock,
      config,
      privacy,
      ...(dependencies.reviewExecutor === undefined
        ? {}
        : { executor: dependencies.reviewExecutor }),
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
