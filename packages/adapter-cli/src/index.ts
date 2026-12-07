import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type CairnConfig,
  CORE_PACKAGE_NAME,
  ContextAssembler,
  DecisionService,
  type DeepPartial,
  LockService,
  type MemoryScope,
  MemoryService,
  type ProposalScopeFilter,
  ProposalService,
  type ProposalStatus,
  resolveConfig,
  SkillService,
} from "@cairn-dev/core";
import { createPrivacyFilter } from "@cairn-dev/core/privacy";
import { FileSkillProjection } from "@cairn-dev/core/skills";
import {
  createSqliteStores,
  openSqliteDatabase,
  type SqliteDatabase,
} from "@cairn-dev/core/sqlite";
import { importLegacyDecisions } from "./legacy-import.js";
import { setupOpenCode } from "./setup.js";

export const CLI_ADAPTER_NAME = "@cairn-dev/cli";
const CLI_VERSION = "0.1.0-alpha.3";

const MEMORY_SCOPES: readonly MemoryScope[] = ["user", "agent", "project", "workstream"];
const MEMORY_KINDS = ["preference", "fact", "convention", "lesson", "constraint"] as const;
const PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "applied",
  "superseded",
] as const satisfies readonly ProposalStatus[];

export function helpText(): string {
  return [
    "cairn",
    "",
    "Usage:",
    "  cairn status [--home <dir>] [--project <key>]",
    "  cairn context [--home <dir>] [--project <key>] [--workstream <id>]",
    "  cairn backup [--output <path>]",
    "  cairn memory list [--scope <scope>] [--project <key>]",
    "  cairn memory search <query> [--scope <scope>] [--project <key>]",
    "  cairn memory prefer <text>",
    "  cairn memory remember <text> [--scope <scope>] [--kind <kind>] [--project <key>]",
    "  cairn memory forget <id>",
    "  cairn proposals list [--status <status>] [--all]",
    "  cairn proposals approve <id>",
    "  cairn proposals reject <id>",
    "  cairn skills list [--scope <scope>] [--project <key>]",
    "  cairn skills lint --content-file <path>",
    "  cairn skills create <name> <description> --content-file <path> [--scope <scope>]",
    "  cairn skills patch <id> --content-file <path>",
    "  cairn skills archive <id>",
    "  cairn skills overlay <id>",
    "  cairn skills learn <id> --content-file <path> [--evidence <text>]",
    "  cairn skills edit <id> --operation <add|replace|remove> [--old-text <text>] [--content-file <path>]",
    "  cairn skills consolidate <id> [--force]",
    "  cairn skills cleanup [ids...] [--older-than-days <n>] [--scope <scope>] [--apply]",
    "  cairn import legacy --from <db> [--project <key>] [--dry-run]",
    "  cairn setup opencode [--scope global|project] [--local-plugin <dir>]",
    "  cairn setup opencode [--package <spec>] [--skip-plugin] [--dry-run]",
    "  cairn init [--home <dir>]",
    "",
    "Options:",
    "  --home <dir>       cairn home (default: $CAIRN_HOME or ~/.cairn)",
    "  --project <key>    project key (default: $CAIRN_PROJECT or cwd)",
    "  --workstream <id>  workstream/session id (default: project key)",
    "",
    "Setup options:",
    "  --scope <scope>        global or project for setup opencode",
    "  --local-plugin <dir>   register a built local plugin directory",
    "  --package <spec>       npm package spec (default @cairn-dev/opencode@next)",
    "  --opencode-dir <dir>   OpenCode config directory",
    "  --project-dir <dir>    project root for project-scoped setup",
    "  --skip-plugin          create config/home without registering the plugin",
    "  --force                replace an existing non-cairn plugin shim",
    "  --dry-run              print the plan without writing files",
    "",
    `Core: ${CORE_PACKAGE_NAME}`,
    `Adapter: ${CLI_ADAPTER_NAME}`,
  ].join("\n");
}

interface ParsedArgs {
  readonly positional: readonly string[];
  readonly flags: ReadonlyMap<string, string>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--") {
      positional.push(...argv.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf("=");
    if (equals >= 0) {
      flags.set(body.slice(0, equals), body.slice(equals + 1));
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(body, next);
      index += 1;
      continue;
    }
    flags.set(body, "true");
  }
  return { positional, flags };
}

function expandHome(input: string): string {
  return input === "~"
    ? homedir()
    : input.startsWith("~/")
      ? join(homedir(), input.slice(2))
      : input;
}

function print(value: unknown): void {
  process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`);
}

function scopeFlag(
  flags: ReadonlyMap<string, string>,
  fallback: MemoryScope = "user",
): MemoryScope {
  const value = flags.get("scope") ?? fallback;
  if (!MEMORY_SCOPES.includes(value as MemoryScope)) {
    throw new Error(`Unknown memory scope: ${value}`);
  }
  return value as MemoryScope;
}

function projectFlag(flags: ReadonlyMap<string, string>): string {
  const explicit = flags.get("project") ?? process.env.CAIRN_PROJECT;
  if (explicit !== undefined) {
    return explicit;
  }
  try {
    return realpathSync(process.cwd());
  } catch {
    return process.cwd();
  }
}

function workstreamFlag(flags: ReadonlyMap<string, string>, projectKey: string): string {
  return flags.get("workstream") ?? process.env.CAIRN_WORKSTREAM ?? projectKey;
}

function skillSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "skill"
  );
}

function readContentFile(flags: ReadonlyMap<string, string>): string {
  const path = flags.get("content-file");
  if (path === undefined) {
    throw new Error("Provide --content-file <path>.");
  }
  return readFileSync(expandHome(path), "utf8");
}

interface CliRuntime {
  readonly database: SqliteDatabase;
  readonly home: string;
  readonly config: CairnConfig;
  readonly memory: MemoryService;
  readonly decisions: DecisionService;
  readonly skills: SkillService;
  readonly proposals: ProposalService;
  readonly locks: LockService;
  readonly context: ContextAssembler;
  close(): void;
}

function readConfig(home: string): DeepPartial<CairnConfig> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
    return parsed !== null && typeof parsed === "object"
      ? (parsed as DeepPartial<CairnConfig>)
      : {};
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

async function openRuntime(flags: ReadonlyMap<string, string>): Promise<CliRuntime> {
  const home = expandHome(flags.get("home") ?? process.env.CAIRN_HOME ?? "~/.cairn");
  mkdirSync(home, { recursive: true });
  const config = resolveConfig({ ...readConfig(home), home });
  const database = await openSqliteDatabase(join(home, "cairn.db"));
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
    home,
    config,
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
      projection: new FileSkillProjection({
        archiveDir: join(home, "archive", "skills"),
        roots: [
          join(home, "skills"),
          join(process.cwd(), ".cairn", "skills", "cairn"),
          join(process.cwd(), ".opencode", "skills", "cairn"),
          join(home, "archive", "skills"),
        ],
      }),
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

async function applyProposal(
  runtime: CliRuntime,
  id: string,
  filter: ProposalScopeFilter,
): Promise<unknown> {
  const proposal = await runtime.proposals.getScoped(id, filter);
  if (proposal === undefined) {
    throw new Error(`Proposal not found in this project: ${id}`);
  }
  const approved = await runtime.proposals.approveScoped(id, filter);
  try {
    if (proposal.kind.startsWith("memory_")) {
      return await runtime.memory.applyProposal(approved);
    }
    if (proposal.kind.startsWith("skill_")) {
      return await runtime.skills.applyProposal(approved);
    }
  } catch (error) {
    await runtime.proposals.reopen(id).catch(() => undefined);
    throw error;
  }
  throw new Error(`Unsupported proposal kind: ${proposal.kind}`);
}

async function run(runtime: CliRuntime, argv: readonly string[]): Promise<number> {
  const { positional, flags } = parseArgs(argv);
  const [command, subcommand, ...rest] = positional;
  const projectKey = projectFlag(flags);

  switch (command) {
    case "init": {
      print({ home: runtime.home, database: join(runtime.home, "cairn.db") });
      return 0;
    }
    case "status": {
      const workstream = workstreamFlag(flags, projectKey);
      const [memory, pending, skills] = await Promise.all([
        runtime.memory.listAllActive(projectKey, workstream),
        runtime.proposals.listPendingScoped({ projectKey, sessionId: workstream }),
        runtime.skills.list(undefined, projectKey),
      ]);
      print({
        home: runtime.home,
        projectKey,
        memory: memory.length,
        pendingProposals: pending.length,
        managedSkills: skills.length,
      });
      return 0;
    }
    case "context": {
      const workstream = workstreamFlag(flags, projectKey);
      const snapshot = await runtime.context.assemble({
        hostSessionId: workstream,
        agent: "cli",
        projectKey,
        workstreamSessionId: workstream,
        scopeKey: `worktree:${projectKey}`,
        refresh: true,
      });
      print(snapshot.renderedText);
      return 0;
    }
    case "backup": {
      const requested = flags.get("output");
      const output =
        requested === undefined
          ? join(
              runtime.home,
              "backups",
              `cairn-${new Date().toISOString().replaceAll(":", "-")}.db`,
            )
          : expandHome(requested);
      if (existsSync(output)) {
        throw new Error(`Backup target already exists: ${output}`);
      }
      mkdirSync(dirname(output), { recursive: true });
      runtime.database.exec(`VACUUM INTO '${output.replaceAll("'", "''")}'`);
      print({ path: output, bytes: statSync(output).size });
      return 0;
    }
    case "import": {
      if (subcommand !== "legacy") {
        throw new Error("Usage: cairn import legacy --from <db> [--dry-run]");
      }
      const from = flags.get("from");
      if (from === undefined) {
        throw new Error("Usage: cairn import legacy --from <db> [--dry-run]");
      }
      print(
        await importLegacyDecisions(runtime.decisions, {
          from: expandHome(from),
          projectKey,
          dryRun: flags.get("dry-run") === "true",
        }),
      );
      return 0;
    }
    case "memory": {
      const text = rest.join(" ").trim();
      if (subcommand === "list") {
        const scope = scopeFlag(flags);
        const entries = await runtime.memory.list(
          scope,
          scope === "project" ? projectKey : undefined,
          scope === "workstream" ? workstreamFlag(flags, projectKey) : undefined,
        );
        print(entries);
        return 0;
      }
      if (subcommand === "search") {
        if (text.length === 0) {
          throw new Error("Usage: cairn memory search <query>");
        }
        print(await runtime.memory.search(text, { projectKey }));
        return 0;
      }
      if (subcommand === "prefer") {
        if (text.length === 0) {
          throw new Error("Usage: cairn memory prefer <text>");
        }
        print(
          await runtime.memory.remember({
            scope: "user",
            kind: "preference",
            content: text,
            source: "user",
          }),
        );
        return 0;
      }
      if (subcommand === "remember") {
        if (text.length === 0) {
          throw new Error("Usage: cairn memory remember <text>");
        }
        const scope = scopeFlag(flags);
        const kindValue = flags.get("kind") ?? "fact";
        if (!MEMORY_KINDS.includes(kindValue as (typeof MEMORY_KINDS)[number])) {
          throw new Error(`Unknown memory kind: ${kindValue}`);
        }
        print(
          await runtime.memory.remember({
            scope,
            kind: kindValue as (typeof MEMORY_KINDS)[number],
            content: text,
            source: "user",
            ...(scope === "project" ? { projectKey } : {}),
            ...(scope === "workstream" ? { sessionId: workstreamFlag(flags, projectKey) } : {}),
          }),
        );
        return 0;
      }
      if (subcommand === "forget") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error("Usage: cairn memory forget <id>");
        }
        await runtime.memory.archive(id);
        print({ archived: id });
        return 0;
      }
      throw new Error(`Unknown memory command: ${subcommand ?? ""}`);
    }
    case "proposals": {
      const workstream = workstreamFlag(flags, projectKey);
      const filter: ProposalScopeFilter = { projectKey, sessionId: workstream };
      if (subcommand === "list") {
        const status = flags.get("status");
        if (
          status !== undefined &&
          !PROPOSAL_STATUSES.includes(status as (typeof PROPOSAL_STATUSES)[number])
        ) {
          throw new Error(`Unknown proposal status: ${status}`);
        }
        const proposals =
          flags.get("all") === "true"
            ? await runtime.proposals.list(status as ProposalStatus | undefined)
            : await runtime.proposals.listScoped(status as ProposalStatus | undefined, filter);
        print(proposals);
        return 0;
      }
      const id = rest[0];
      if (id === undefined) {
        throw new Error("Usage: cairn proposals approve|reject <id>");
      }
      if (subcommand === "approve") {
        print(await applyProposal(runtime, id, filter));
        return 0;
      }
      if (subcommand === "reject") {
        const proposal = await runtime.proposals.getScoped(id, filter);
        if (proposal === undefined) {
          throw new Error(`Proposal not found in this project: ${id}`);
        }
        print(
          proposal.kind === "skill_merge"
            ? await runtime.skills.rejectMerge(id)
            : await runtime.proposals.rejectScoped(id, filter),
        );
        return 0;
      }
      throw new Error(`Unknown proposals command: ${subcommand ?? ""}`);
    }
    case "skills": {
      if (subcommand === "list") {
        const scope = flags.get("scope");
        print(
          await runtime.skills.list(
            scope === "global" || scope === "project" ? scope : undefined,
            projectKey,
          ),
        );
        return 0;
      }
      if (subcommand === "lint") {
        const issues = runtime.skills.lint(readContentFile(flags));
        print({ issues, valid: !issues.some((issue) => issue.severity === "error") });
        return issues.some((issue) => issue.severity === "error") ? 1 : 0;
      }
      if (subcommand === "create") {
        const name = rest[0];
        const description = rest.slice(1).join(" ").trim();
        if (name === undefined || description.length === 0) {
          throw new Error("Usage: cairn skills create <name> <description> --content-file <path>");
        }
        const requestedScope = flags.get("scope") ?? "global";
        if (requestedScope !== "global" && requestedScope !== "project") {
          throw new Error(`Unknown skill scope: ${requestedScope}`);
        }
        const slug = skillSlug(name);
        const path =
          requestedScope === "global"
            ? join(runtime.home, "skills", slug, "SKILL.md")
            : join(process.cwd(), ".cairn", "skills", "cairn", slug, "SKILL.md");
        print(
          await runtime.skills.proposeCreate({
            scope: requestedScope,
            path,
            name,
            description,
            content: readContentFile(flags),
            source: "user",
            ...(requestedScope === "project" ? { projectKey } : {}),
          }),
        );
        return 0;
      }
      if (subcommand === "patch") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error("Usage: cairn skills patch <id> --content-file <path>");
        }
        print(
          await runtime.skills.proposePatch({
            skillId: id,
            content: readContentFile(flags),
            source: "user",
          }),
        );
        return 0;
      }
      if (subcommand === "archive") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error("Usage: cairn skills archive <id>");
        }
        print(await runtime.skills.proposeArchive({ skillId: id, source: "user" }));
        return 0;
      }
      if (subcommand === "overlay") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error("Usage: cairn skills overlay <id>");
        }
        const [overlays, effectiveContent] = await Promise.all([
          runtime.skills.listOverlays(id),
          runtime.skills.getEffectiveContent(id),
        ]);
        print({ overlays, effectiveContent });
        return 0;
      }
      if (subcommand === "learn") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error(
            "Usage: cairn skills learn <id> --content-file <path> [--evidence <text>]",
          );
        }
        const evidence = flags.get("evidence");
        print(
          await runtime.skills.recordOverlay({
            skillId: id,
            content: readContentFile(flags),
            source: "user",
            ...(evidence === undefined ? {} : { evidence: [evidence] }),
          }),
        );
        return 0;
      }
      if (subcommand === "edit") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error(
            "Usage: cairn skills edit <id> --operation <add|replace|remove> [--old-text <text>] [--content-file <path>]",
          );
        }
        const operation = flags.get("operation");
        if (operation !== "add" && operation !== "replace" && operation !== "remove") {
          throw new Error("--operation must be add, replace, or remove.");
        }
        const oldText = flags.get("old-text");
        const content = operation === "remove" ? undefined : readContentFile(flags);
        print(
          await runtime.skills.editOverlay({
            skillId: id,
            operation,
            ...(content === undefined ? {} : { content }),
            ...(oldText === undefined ? {} : { oldText }),
            source: "user",
          }),
        );
        return 0;
      }
      if (subcommand === "consolidate") {
        const id = rest[0];
        if (id === undefined) {
          throw new Error("Usage: cairn skills consolidate <id> [--force]");
        }
        print(
          await runtime.skills.proposeMerge({
            skillId: id,
            source: "user",
            force: flags.get("force") === "true",
          }),
        );
        return 0;
      }
      if (subcommand === "cleanup") {
        const olderThanDays = Number(flags.get("older-than-days") ?? "30");
        if (!Number.isFinite(olderThanDays) || olderThanDays < 0) {
          throw new Error("--older-than-days must be a non-negative number.");
        }
        const scopeValue = flags.get("scope");
        if (scopeValue !== undefined && scopeValue !== "global" && scopeValue !== "project") {
          throw new Error("--scope must be global or project.");
        }
        const scope = scopeValue;
        print(
          await runtime.skills.cleanupStale({
            olderThanDays,
            dryRun: flags.get("apply") !== "true",
            ...(scope === undefined ? {} : { scope }),
            ...(scope === "global" ? {} : { projectKey }),
            ...(rest.length === 0 ? {} : { ids: rest }),
          }),
        );
        return 0;
      }
      throw new Error(`Unknown skills command: ${subcommand ?? ""}`);
    }
    default:
      print(helpText());
      return command === undefined || command === "help" ? 0 : 1;
  }
}

async function runSetup(
  positional: readonly string[],
  flags: ReadonlyMap<string, string>,
): Promise<number> {
  if (positional[1] !== "opencode") {
    throw new Error("Usage: cairn setup opencode [options]");
  }
  const scopeValue = flags.get("scope") ?? "global";
  if (scopeValue !== "global" && scopeValue !== "project") {
    throw new Error(`Unknown setup scope: ${scopeValue}`);
  }
  const localPluginPath = flags.get("local-plugin");
  const packageSpec = flags.get("package");
  const opencodeDir = flags.get("opencode-dir");
  const projectDir = flags.get("project-dir");
  if (localPluginPath !== undefined && packageSpec !== undefined) {
    throw new Error("Use either --local-plugin or --package, not both.");
  }
  const setup = await setupOpenCode({
    home: flags.get("home") ?? process.env.CAIRN_HOME ?? "~/.cairn",
    ...(opencodeDir === undefined ? {} : { opencodeDir }),
    ...(projectDir === undefined ? {} : { projectDir }),
    scope: scopeValue,
    ...(localPluginPath === undefined ? {} : { localPluginPath }),
    ...(packageSpec === undefined ? {} : { packageSpec }),
    ...(flags.get("skip-plugin") === "true" ? { skipPlugin: true } : {}),
    ...(flags.get("force") === "true" ? { force: true } : {}),
    ...(flags.get("dry-run") === "true" ? { dryRun: true } : {}),
  });
  print(setup);
  return 0;
}

export async function main(argv: readonly string[]): Promise<number> {
  const first = argv[0];
  if (first === "--version" || first === "-v") {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }
  if (argv.length === 0 || first === "--help" || first === "-h") {
    process.stdout.write(`${helpText()}\n`);
    return 0;
  }

  let runtime: CliRuntime | undefined;
  try {
    const parsed = parseArgs(argv);
    if (parsed.positional[0] === "setup") {
      return await runSetup(parsed.positional, parsed.flags);
    }
    runtime = await openRuntime(parsed.flags);
    return await run(runtime, argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`cairn: ${message}\n`);
    return 1;
  } finally {
    runtime?.close();
  }
}
