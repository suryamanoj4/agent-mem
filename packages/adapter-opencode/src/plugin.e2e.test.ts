import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import plugin from "./index.js";
import { CAIRN_PROTOCOL_MARKER } from "./protocol.js";
import type { OpenCodeContext } from "./types.js";

interface ToolResult {
  readonly content: string;
  readonly metadata?: Record<string, unknown>;
}

interface RegisteredTool {
  readonly name: string;
  readonly execute: (input: unknown, context: Record<string, unknown>) => Promise<ToolResult>;
}

interface RegisteredCommand {
  readonly name: string;
  readonly execute: (input: {
    readonly sessionID: string;
    readonly prompt: { readonly text: string };
  }) => Promise<void>;
}

type Hook = (event: Record<string, unknown>) => Promise<void> | void;

interface FakeHostSkill {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly path: string;
  readonly content: string;
  readonly autoinvoke?: boolean;
}

interface Harness {
  readonly root: string;
  readonly home: string;
  readonly projectRoot: string;
  readonly databasePath: string;
  readonly context: OpenCodeContext;
  readonly tools: Map<string, RegisteredTool>;
  readonly commands: Map<string, RegisteredCommand>;
  readonly sessionHooks: Map<string, Hook[]>;
  readonly toolHooks: Map<string, Hook[]>;
  readonly synthetic: Array<{ sessionID: string; text: string; description?: string }>;
  readonly externalSkills: FakeHostSkill[];
  readonly generatedPrompts: string[];
  readonly state: {
    transcript: unknown[];
    reviewResponse: string;
    reloadCount: number;
    closed: boolean;
  };
  cleanup(): Promise<void>;
}

const PROJECT_ID = "project-e2e";
const WORKSTREAM = "workstream-e2e";

function fakeSkill(id: string, path: string): FakeHostSkill {
  return {
    id,
    name: id,
    description: `Description for ${id}`,
    path,
    content: "---\nname: placeholder\n---\n",
    autoinvoke: true,
  };
}

async function createHarness(
  options: {
    readonly config?: Record<string, unknown>;
    readonly externalSkills?: readonly FakeHostSkill[];
  } = {},
): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), "cairn-e2e-"));
  const home = join(root, "home");
  const projectRoot = join(root, "project");
  const globalSkillsDir = join(root, "global-skills");
  const databasePath = join(home, "cairn.db");

  const tools = new Map<string, RegisteredTool>();
  const commands = new Map<string, RegisteredCommand>();
  const sessionHooks = new Map<string, Hook[]>();
  const toolHooks = new Map<string, Hook[]>();
  const synthetic: Array<{ sessionID: string; text: string; description?: string }> = [];
  const externalSkills = [...(options.externalSkills ?? [])];
  const generatedPrompts: string[] = [];
  const state = {
    transcript: [
      { type: "user", text: "I prefer concise answers. Next time run the release checklist." },
      { type: "assistant", content: [{ type: "text", text: "Understood." }] },
    ] as unknown[],
    reviewResponse: "[]",
    reloadCount: 0,
    closed: false,
  };

  const context = {
    options: {
      dataDir: home,
      globalSkillsDir,
      workstream: WORKSTREAM,
      config: options.config ?? { review: { mode: "off" } },
    },
    location: {
      directory: projectRoot,
      workspaceID: "workspace-e2e",
      project: { id: PROJECT_ID, canonical: projectRoot, directory: projectRoot },
    },
    tool: {
      transform: async (transform: (editor: unknown) => void) => {
        const editor = {
          namespace: () => undefined,
          add: (tool: RegisteredTool) => {
            tools.set(tool.name, tool);
          },
        };
        transform(editor);
      },
      hook: (name: string, hook: Hook) => {
        const hooks = toolHooks.get(name) ?? [];
        hooks.push(hook);
        toolHooks.set(name, hooks);
      },
    },
    session: {
      hook: (name: string, hook: Hook) => {
        const hooks = sessionHooks.get(name) ?? [];
        hooks.push(hook);
        sessionHooks.set(name, hooks);
      },
      synthetic: async (input: { sessionID: string; text: string; description?: string }) => {
        synthetic.push(input);
      },
      context: async () => state.transcript,
      get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID,
        parentID: "session-parent",
        agent: "build",
      }),
    },
    command: {
      transform: async (transform: (editor: unknown) => void) => {
        const editor = {
          add: (command: RegisteredCommand) => {
            commands.set(command.name, command);
          },
        };
        transform(editor);
      },
    },
    skill: {
      list: async () => ({ data: externalSkills }),
      reload: async () => {
        state.reloadCount += 1;
      },
    },
    experimental: {
      generate: {
        text: async ({ prompt }: { prompt: string }) => {
          generatedPrompts.push(prompt);
          return { text: state.reviewResponse };
        },
      },
    },
  } as unknown as OpenCodeContext;

  const cleanup = await plugin.setup(context);
  return {
    root,
    home,
    projectRoot,
    databasePath,
    context,
    tools,
    commands,
    sessionHooks,
    toolHooks,
    synthetic,
    externalSkills,
    generatedPrompts,
    state,
    async cleanup() {
      await cleanup?.();
      state.closed = true;
    },
  };
}

function parse<T>(result: ToolResult): T {
  return JSON.parse(result.content) as T;
}

async function callTool<T = unknown>(
  harness: Harness,
  name: string,
  input: unknown,
  sessionID = "session-1",
  agent = "build",
): Promise<T> {
  const tool = harness.tools.get(name);
  if (tool === undefined) {
    throw new Error(`Tool ${name} was not registered`);
  }
  const result = await tool.execute(input, {
    sessionID,
    agent,
    messageID: "message-1",
    id: `call-${name}`,
  });
  if (result.metadata?.isError === true) {
    throw new Error(result.content);
  }
  return parse<T>(result);
}

async function callCommand(
  harness: Harness,
  name: string,
  text: string,
  sessionID = "session-1",
): Promise<string> {
  const command = harness.commands.get(name);
  if (command === undefined) {
    throw new Error(`Command ${name} was not registered`);
  }
  await command.execute({ sessionID, prompt: { text } });
  const last = harness.synthetic.at(-1);
  return last?.text ?? "";
}

async function runSessionHook(
  harness: Harness,
  name: string,
  event: Record<string, unknown>,
): Promise<void> {
  for (const hook of harness.sessionHooks.get(name) ?? []) {
    await hook(event);
  }
}

async function runToolHook(
  harness: Harness,
  name: string,
  event: Record<string, unknown>,
): Promise<void> {
  for (const hook of harness.toolHooks.get(name) ?? []) {
    await hook(event);
  }
}

function contextEvent(sessionID: string, agent = "build") {
  return {
    sessionID,
    agent,
    model: {},
    system: [] as Array<{ type: string; text: string }>,
    messages: [],
    options: {},
    tools: {},
  };
}

function protocolPartCount(system: ReadonlyArray<{ readonly text: string }>): number {
  return system.filter((part) => part.text.includes(CAIRN_PROTOCOL_MARKER)).length;
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for condition");
}

describe("OpenCode plugin end to end", () => {
  let harness: Harness | undefined;

  afterEach(async () => {
    await harness?.cleanup();
    if (harness !== undefined) {
      rmSync(harness.root, { recursive: true, force: true });
    }
    harness = undefined;
  });

  it("runs memory, decisions, locks, context, status, and approval flows", async () => {
    harness = await createHarness({
      externalSkills: [
        fakeSkill("global-review", join("/tmp", "external-skills", "global-review", "SKILL.md")),
      ],
    });

    const initial = contextEvent("session-1");
    await runSessionHook(harness, "context", initial);
    expect(initial.system[0]?.text).toContain("global-review");
    expect(initial.system[0]?.text).toContain("Description for global-review");
    expect(initial.system[0]?.text).toContain("skills_index");
    const initialProtocols = initial.system.filter((part) =>
      part.text.includes(CAIRN_PROTOCOL_MARKER),
    );
    expect(initialProtocols).toHaveLength(1);
    expect(initialProtocols[0]?.text).toContain("cairn_remember");

    const preferText = await callCommand(harness, "memory-prefer", "Prefer concise answers.");
    expect(preferText).toContain("applied");

    const refreshed = await callTool<{ renderedText: string }>(
      harness,
      "context",
      { refresh: true },
      "session-1",
      "build",
    );
    expect(refreshed.renderedText).toContain("Prefer concise answers.");
    expect(refreshed.renderedText).toContain("global-review");

    const agentMemory = await callTool<{
      status: string;
      proposal: { id: string };
    }>(harness, "remember", {
      scope: "agent",
      kind: "lesson",
      content: "Run the test suite before committing.",
    });
    expect(agentMemory.status).toBe("pending_approval");

    const approvedAgent = await callCommand(harness, "memory-approve", agentMemory.proposal.id);
    expect(approvedAgent).toContain("applied");

    const projectMemory = await callTool<{
      status: string;
      proposal: { id: string };
    }>(harness, "remember", {
      scope: "project",
      kind: "convention",
      content: "Use conventional commit messages.",
    });
    expect(projectMemory.status).toBe("pending_approval");

    const projectApproved = await callCommand(harness, "memory-approve", projectMemory.proposal.id);
    expect(projectApproved).toContain("applied");

    const searchResult = await callTool<{ length?: number } | unknown[]>(harness, "search", {
      query: "concise",
    });
    expect(Array.isArray(searchResult) ? searchResult.length : searchResult).toBeTruthy();

    const decision = await callTool<{ id: string; content: { summary: string } }>(
      harness,
      "decision_record",
      {
        decisionType: "architecture",
        summary: "Use SQLite WAL for shared local memory.",
        tags: ["sqlite", "storage"],
        idempotencyKey: "decision-e2e",
      },
    );
    expect(decision.content.summary).toContain("SQLite");

    const duplicate = await callTool<{ id: string }>(harness, "decision_record", {
      decisionType: "architecture",
      summary: "Use SQLite WAL for shared local memory.",
      idempotencyKey: "decision-e2e",
    });
    expect(duplicate.id).toBe(decision.id);

    const decisions = await callTool<Array<{ content: { summary: string } }>>(
      harness,
      "decision_search",
      { query: "SQLite" },
    );
    expect(decisions.some((item) => item.content.summary.includes("SQLite"))).toBe(true);

    const lock = await callTool<{ acquired: boolean; lock: { path: string } }>(harness, "lock", {
      path: "src/app.ts",
      mode: "strict",
    });
    expect(lock.acquired).toBe(true);
    expect(lock.lock.path).toBe("src/app.ts");

    let blocked = false;
    try {
      await runToolHook(harness, "execute.before", {
        tool: "edit",
        input: { path: "src/app.ts" },
        sessionID: "session-2",
        agent: "build",
      });
    } catch {
      blocked = true;
    }
    expect(blocked).toBe(true);

    await runToolHook(harness, "execute.before", {
      tool: "edit",
      input: { path: join(harness.projectRoot, "src", "app.ts") },
      sessionID: "session-1",
      agent: "build",
    });
    await runToolHook(harness, "execute.after", {
      tool: "edit",
      status: "completed",
      input: { path: "src/app.ts" },
      sessionID: "session-1",
      agent: "build",
    });

    const status = await callTool<{ pendingProposals: number }>(harness, "status", {});
    expect(status.pendingProposals).toBe(0);

    const releases = await callTool<{ released: boolean }>(harness, "unlock", {
      path: "src/app.ts",
    });
    expect(releases.released).toBe(true);

    const lockStatus = await callTool<unknown[]>(harness, "lock_status", {});
    expect(lockStatus).toEqual([]);

    const activity = new DatabaseSync(harness.databasePath);
    try {
      const rows = activity
        .prepare("SELECT kind, path FROM activity WHERE host_session_id = ?")
        .all("session-1") as Array<{ kind: string; path: string }>;
      expect(rows.some((row) => row.kind === "edit" && row.path === "src/app.ts")).toBe(true);
    } finally {
      activity.close();
    }

    const rejectTarget = await callTool<{ proposal: { id: string } }>(harness, "remember", {
      scope: "agent",
      kind: "fact",
      content: "This proposal should be rejected.",
    });
    const rejectText = await callCommand(harness, "memory-reject", rejectTarget.proposal.id);
    expect(rejectText).toContain("rejected");

    const memoryCommand = await callCommand(harness, "memory", "");
    expect(memoryCommand).toContain("active memories");

    const searchCommand = await callCommand(harness, "memory-search", "conventional");
    expect(searchCommand).toContain("conventional");

    const refreshedCommand = await callCommand(harness, "memory-refresh", "");
    expect(refreshedCommand).toContain("snapshot refreshed");
    const snapshotDb = new DatabaseSync(harness.databasePath);
    try {
      const snapshots = snapshotDb
        .prepare("SELECT agent FROM context_snapshots WHERE host_session_id = ?")
        .all("session-1") as Array<{ agent: string }>;
      expect(snapshots.map((snapshot) => snapshot.agent)).toContain("build");
      expect(snapshots.map((snapshot) => snapshot.agent)).not.toContain("user");
    } finally {
      snapshotDb.close();
    }
  });

  it("injects the operating protocol into every dispatch without freezing it into memory", async () => {
    harness = await createHarness();
    await callCommand(harness, "memory-prefer", "Prefer concise answers.");

    const first = contextEvent("session-protocol");
    await runSessionHook(harness, "context", first);
    expect(protocolPartCount(first.system)).toBe(1);
    expect(first.system.some((part) => part.text.includes("Prefer concise answers."))).toBe(true);

    const second = contextEvent("session-protocol");
    await runSessionHook(harness, "context", second);
    expect(protocolPartCount(second.system)).toBe(1);

    // Running the hook again for the same request must not duplicate the protocol.
    await runSessionHook(harness, "context", second);
    expect(protocolPartCount(second.system)).toBe(1);

    // The protocol stays out of the stored snapshot; memory content stays in it.
    const snapshot = await callTool<{ renderedText: string }>(
      harness,
      "context",
      {},
      "session-protocol",
      "build",
    );
    expect(snapshot.renderedText).toContain("<cairn_memory");
    expect(snapshot.renderedText).toContain("Prefer concise answers.");
    expect(snapshot.renderedText).not.toContain(CAIRN_PROTOCOL_MARKER);
  });

  it("runs skill create, patch, archive, review, compaction, fork, and idle flows", async () => {
    harness = await createHarness({
      config: { review: { mode: "off" } },
      externalSkills: [
        fakeSkill(
          "external-release",
          join("/tmp", "external-skills", "external-release", "SKILL.md"),
        ),
      ],
    });

    const created = await callTool<{
      status: string;
      proposal: { id: string };
      warnings: unknown[];
    }>(harness, "skill_create", {
      scope: "global",
      name: "release-check",
      description: "Verify a release before publishing.",
      content:
        "---\nname: release-check\ndescription: Verify a release before publishing.\n---\n\n## When to Use\n\nBefore publishing.\n\n## Procedure\n\nRun tests.\n\n## Verification\n\nCheck the build.",
    });
    expect(created.status).toBe("pending_approval");
    expect(created.warnings).toEqual([]);

    const createApproval = await callCommand(
      harness,
      "memory-approve",
      (created as { proposal: { id: string } }).proposal.id,
    );
    expect(createApproval).toContain("applied");
    expect(harness.state.reloadCount).toBe(1);

    const skills = await callTool<Array<{ id: string; path: string; version: number }>>(
      harness,
      "skill_list",
      {},
    );
    const managed = skills.find((skill) => skill.path.includes("release-check"));
    expect(managed).toBeDefined();
    expect(existsSync(managed?.path ?? "")).toBe(true);
    expect(readFileSync(managed?.path ?? "", "utf8")).toContain("release-check");

    const patched = await callTool<{
      status: string;
      proposal: { id: string };
    }>(harness, "skill_patch", {
      skillId: managed?.id,
      content:
        "---\nname: release-check\ndescription: Verify a release before publishing.\n---\n\n## When to Use\n\nBefore publishing.\n\n## Procedure\n\nRun tests and smoke checks.\n\n## Verification\n\nCheck the build and changelog.",
    });
    expect(patched.status).toBe("pending_approval");
    await callCommand(harness, "memory-approve", patched.proposal.id);
    expect(readFileSync(managed?.path ?? "", "utf8")).toContain("smoke checks");

    const patchedSkills = await callTool<Array<{ id: string; version: number }>>(
      harness,
      "skill_list",
      {},
    );
    expect(patchedSkills.find((skill) => skill.id === managed?.id)?.version).toBe(2);

    const learned = await callTool<{
      overlay: { status: string; version: number };
      effectiveContent: string;
    }>(harness, "skill_learn", {
      skillId: managed?.id,
      content: "- Always check the generated package before publishing.",
      evidence: ["release smoke test exposed a missing tarball check"],
    });
    expect(learned.overlay.status).toBe("active");
    expect(learned.overlay.version).toBe(1);
    expect(learned.effectiveContent).toContain("Learned refinements (unverified)");
    expect(readFileSync(managed?.path ?? "", "utf8")).toContain(
      "Always check the generated package",
    );

    const edited = await callTool<{
      overlay: { status: string; version: number };
      effectiveContent: string;
    }>(harness, "skill_edit", {
      skillId: managed?.id,
      operation: "replace",
      oldText: "Always check the generated package before publishing.",
      content: "Always inspect the generated package tarball before publishing.",
      evidence: ["release smoke test clarified tarball inspection"],
    });
    expect(edited.overlay.status).toBe("active");
    expect(edited.overlay.version).toBe(2);
    expect(edited.effectiveContent).toContain("inspect the generated package tarball");

    const notReady = await callTool<{ status: string }>(harness, "skill_consolidate", {
      skillId: managed?.id,
    });
    expect(notReady.status).toBe("not_ready");

    const merge = await callTool<{ status: string; proposal: { id: string } }>(
      harness,
      "skill_consolidate",
      { skillId: managed?.id, force: true },
    );
    expect(merge.status).toBe("pending_approval");
    await callCommand(harness, "memory-approve", merge.proposal.id);

    const merged = await callTool<{
      overlays: readonly { status: string }[];
      effectiveContent: string;
    }>(harness, "skill_overlay", { skillId: managed?.id });
    expect(merged.overlays[0]?.status).toBe("merged");
    expect(merged.effectiveContent).toContain("## Learned refinements");
    expect(merged.effectiveContent).not.toContain("unverified");
    expect(merged.effectiveContent).toContain("inspect the generated package tarball");
    expect(
      (await callTool<Array<{ id: string; version: number }>>(harness, "skill_list", {})).find(
        (skill) => skill.id === managed?.id,
      )?.version,
    ).toBe(3);

    const commandSkill = await callTool<{ status: string; proposal: { id: string } }>(
      harness,
      "skill_create",
      {
        scope: "global",
        name: "command-skill",
        description: "A skill created for command testing.",
        content:
          "---\nname: command-skill\ndescription: A skill created for command testing.\n---\n\n## Procedure\n\nDo the thing.",
      },
    );
    expect(commandSkill.status).toBe("pending_approval");
    await callCommand(harness, "memory-approve", commandSkill.proposal.id);
    const commandSkills = await callTool<Array<{ id: string; name: string }>>(
      harness,
      "skill_list",
      {},
    );
    const commandManaged = commandSkills.find((skill) => skill.name === "command-skill");
    expect(commandManaged).toBeDefined();

    const archiveProposal = await callTool<{
      status: string;
      proposal: { id: string };
    }>(harness, "skill_archive", { skillId: commandManaged?.id });
    expect(archiveProposal.status).toBe("pending_approval");
    await callCommand(harness, "memory-approve", archiveProposal.proposal.id);
    const archivedSkills = await callTool<Array<{ id: string; status: string; path: string }>>(
      harness,
      "skill_list",
      {},
    );
    expect(archivedSkills.find((skill) => skill.id === commandManaged?.id)).toBeUndefined();
    const archivedDb = new DatabaseSync(harness.databasePath);
    let archivedPath: string | undefined;
    try {
      const row = archivedDb
        .prepare("SELECT status, path, archived_path FROM skills WHERE id = ?")
        .get(commandManaged?.id) as
        | { status: string; path: string; archived_path: string | null }
        | undefined;
      expect(row?.status).toBe("archived");
      expect(row?.path).toContain("global-skills/cairn/");
      archivedPath = row?.archived_path ?? undefined;
    } finally {
      archivedDb.close();
    }
    expect(existsSync(join(harness.home, "archive", "skills"))).toBe(true);
    expect(readdirSync(join(harness.home, "archive", "skills")).length).toBeGreaterThan(0);
    expect(archivedPath).toBeDefined();
    expect(existsSync(archivedPath ?? "")).toBe(true);

    const cleanupPreview = await callTool<{
      dryRun: boolean;
      candidates: Array<{ id: string }>;
      removed: string[];
    }>(harness, "skill_cleanup", {
      ids: [commandManaged?.id],
      olderThanDays: 0,
      dryRun: true,
    });
    expect(cleanupPreview.dryRun).toBe(true);
    expect(cleanupPreview.candidates.map((candidate) => candidate.id)).toContain(
      commandManaged?.id,
    );
    expect(cleanupPreview.removed).toEqual([]);
    expect(existsSync(archivedPath ?? "")).toBe(true);

    const cleanup = await callTool<{ dryRun: boolean; removed: string[] }>(
      harness,
      "skill_cleanup",
      {
        ids: [commandManaged?.id],
        olderThanDays: 0,
        dryRun: false,
      },
    );
    expect(cleanup.dryRun).toBe(false);
    expect(cleanup.removed).toEqual([commandManaged?.id]);
    expect(existsSync(archivedPath ?? "")).toBe(false);

    const cleanedDb = new DatabaseSync(harness.databasePath);
    try {
      const row = cleanedDb.prepare("SELECT id FROM skills WHERE id = ?").get(commandManaged?.id);
      expect(row).toBeUndefined();
    } finally {
      cleanedDb.close();
    }

    harness.state.reviewResponse = JSON.stringify([
      {
        kind: "memory_add",
        scope: "user",
        memoryKind: "preference",
        proposedContent: "Prefer small, reviewable commits.",
        evidence: ["I prefer small commits."],
        confidence: 0.9,
      },
      {
        kind: "skill_create",
        scope: "global",
        name: "review-before-merge",
        description: "Review the diff and tests before merging.",
        proposedContent:
          "---\nname: review-before-merge\ndescription: Review the diff and tests before merging.\n---\n\n## Procedure\n\nReview the diff.",
        evidence: ["We do this every merge."],
        confidence: 0.8,
      },
      {
        kind: "skill_overlay_add",
        skillId: managed?.id,
        proposedContent: "- Mention the changelog in the release notes.",
        evidence: ["The user asked for changelog notes."],
        confidence: 0.7,
      },
    ]);

    const reviewText = await callCommand(harness, "memory-review", "");
    expect(reviewText).toContain("3 proposals");
    expect(harness.generatedPrompts.at(-1)).toContain("Managed skills");
    expect(harness.generatedPrompts.at(-1)).toContain("external-release (external, read-only)");

    const pending = await callTool<Array<{ id: string; kind: string }>>(harness, "proposal_list", {
      status: "pending",
    });
    const reviewMemory = pending.find((proposal) => proposal.kind === "memory_add");
    const reviewSkill = pending.find((proposal) => proposal.kind === "skill_create");
    const reviewOverlay = pending.find((proposal) => proposal.kind === "skill_overlay_add");
    expect(reviewMemory).toBeDefined();
    expect(reviewSkill).toBeDefined();
    expect(reviewOverlay).toBeDefined();

    await callCommand(harness, "memory-approve", reviewMemory?.id ?? "");
    await callCommand(harness, "memory-approve", reviewSkill?.id ?? "");
    await callCommand(harness, "memory-approve", reviewOverlay?.id ?? "");
    expect(readFileSync(managed?.path ?? "", "utf8")).toContain("Mention the changelog");
    expect(readFileSync(managed?.path ?? "", "utf8")).toContain("unverified");

    const skillListCommand = await callCommand(harness, "skill-list", "");
    expect(skillListCommand).toContain("release-check");

    harness.state.reviewResponse = JSON.stringify([
      {
        kind: "skill_overlay_add",
        skillId: "external-release",
        proposedContent: "- Do not write this.",
      },
    ]);
    const externalReview = await callCommand(harness, "memory-review", "");
    expect(externalReview).toContain("0 proposals");

    const parent = contextEvent("session-1");
    await runSessionHook(harness, "context", parent);
    expect(parent.system).toHaveLength(2);
    expect(parent.system[0]?.text).toContain("<cairn_memory");
    expect(parent.system[1]?.text).toContain(CAIRN_PROTOCOL_MARKER);

    const compaction = contextEvent("session-1");
    await runSessionHook(harness, "compaction", compaction);
    expect(compaction.system).toHaveLength(1);
    expect(compaction.system[0]?.text).toContain("cairn_memory_compaction");

    await runSessionHook(harness, "fork", { sessionID: "session-child" });
    const childContext = await callTool<{ renderedText: string }>(
      harness,
      "context",
      {},
      "session-child",
      "build",
    );
    expect(childContext.renderedText).toBe(
      (await callTool<{ renderedText: string }>(harness, "context", {}, "session-1", "build"))
        .renderedText,
    );

    await callTool(harness, "lock", { path: "src/release.ts", mode: "strict" });
    await runSessionHook(harness, "experimental.idle", {
      sessionID: "session-1",
      background: [],
    });
    const locksAfterIdle = await callTool<unknown[]>(harness, "lock_status", {});
    expect(locksAfterIdle).toHaveLength(1);
    await callTool(harness, "unlock", { path: "src/release.ts" });
    expect(await callTool<unknown[]>(harness, "lock_status", {})).toEqual([]);
  });

  it("performs automatic idle review when review mode is auto", async () => {
    harness = await createHarness({
      config: { review: { mode: "auto", everyTurns: 1 } },
    });
    harness.state.reviewResponse = JSON.stringify([
      {
        kind: "memory_add",
        scope: "user",
        memoryKind: "preference",
        proposedContent: "Prefer explicit error handling.",
        evidence: ["I prefer explicit errors."],
        confidence: 0.8,
      },
    ]);

    await runSessionHook(harness, "experimental.idle", {
      sessionID: "session-1",
      background: [],
    });

    await waitFor(async () => {
      const proposals = await callTool<Array<{ kind: string }>>(harness, "proposal_list", {
        status: "pending",
      });
      return proposals.some((proposal) => proposal.kind === "memory_add");
    });

    expect(harness.generatedPrompts).toHaveLength(1);
    expect(harness.generatedPrompts[0]).toContain("background reviewer for cairn");
  });

  it("scopes proposal reads and approvals to the current project and workstream", async () => {
    harness = await createHarness();
    const database = new DatabaseSync(harness.databasePath);
    const now = new Date().toISOString();
    const insert = database.prepare(`
      INSERT INTO learning_proposals (
        id, kind, scope, project_key, session_id, target_type,
        proposed_content, status, source, created_at
      ) VALUES (?, 'memory_add', ?, ?, ?, 'memory', ?, 'pending', 'review', ?)
    `);
    insert.run(
      "current-project-proposal",
      "project",
      harness.projectRoot,
      null,
      "Current project proposal.",
      now,
    );
    insert.run(
      "other-project-proposal",
      "project",
      "other-project",
      null,
      "Other project proposal.",
      now,
    );
    insert.run(
      "other-workstream-proposal",
      "workstream",
      null,
      "other-session",
      "Other workstream proposal.",
      now,
    );
    database.close();

    const listed = await callTool<Array<{ id: string }>>(harness, "proposal_list", {
      status: "pending",
    });
    expect(listed.map((proposal) => proposal.id)).toEqual(["current-project-proposal"]);

    const commandList = await callCommand(harness, "memory-proposals", "");
    expect(commandList).toContain("current-project-proposal");
    expect(commandList).not.toContain("other-project-proposal");
    expect(commandList).not.toContain("other-workstream-proposal");

    await expect(callCommand(harness, "memory-approve", "other-project-proposal")).rejects.toThrow(
      /not found/,
    );
  });

  it("lists only global and current-project skills", async () => {
    harness = await createHarness();
    const database = new DatabaseSync(harness.databasePath);
    const now = new Date().toISOString();
    const insert = database.prepare(`
      INSERT INTO skills (
        id, managed, scope, project_key, path, name, description, version,
        content_hash, status, source, locked, last_used_at, success_count,
        failure_count, created_at, updated_at
      ) VALUES (?, 1, ?, ?, ?, ?, ?, 1, ?, 'active', 'user', 0, NULL, 0, 0, ?, ?)
    `);
    insert.run(
      "global-skill",
      "global",
      null,
      "/tmp/global-skill/SKILL.md",
      "Global Skill",
      "A global managed skill.",
      "hash-global",
      now,
      now,
    );
    insert.run(
      "other-project-skill",
      "project",
      "other-project",
      "/tmp/other-project-skill/SKILL.md",
      "Other Project Skill",
      "Must not leak into this project's index.",
      "hash-other",
      now,
      now,
    );
    database.close();

    const all = await callTool<Array<{ name: string }>>(harness, "skill_list", {});
    expect(all.map((skill) => skill.name)).toContain("Global Skill");
    expect(all.map((skill) => skill.name)).not.toContain("Other Project Skill");

    const globalOnly = await callTool<Array<{ name: string }>>(harness, "skill_list", {
      scope: "global",
    });
    expect(globalOnly.map((skill) => skill.name)).toEqual(["Global Skill"]);
  });
});
