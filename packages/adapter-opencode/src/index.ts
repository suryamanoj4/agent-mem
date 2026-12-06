import { randomUUID } from "node:crypto";
import type { DecisionType } from "@agent-mem/core";
import { Plugin } from "@opencode/plugin";
import {
  type HostIdentity,
  hostIdentity,
  isWriteTool,
  projectRelativePath,
  readPathFromToolInput,
} from "./identity.js";
import {
  createOpenCodeRuntime,
  type OpenCodeAdapterOptions,
  type OpenCodeRuntime,
} from "./runtime.js";
import type { OpenCodeContext } from "./types.js";

export type { OpenCodeAdapterOptions, OpenCodeRuntime } from "./runtime.js";
export { createOpenCodeRuntime } from "./runtime.js";
export const OPENCODE_ADAPTER_NAME = "@agent-mem/opencode";

type ToolResult = { content: string; metadata?: Record<string, unknown> };

const MEMORY_SCOPES = ["user", "agent", "project", "workstream"] as const;
const MEMORY_KINDS = ["preference", "fact", "convention", "lesson", "constraint"] as const;
const DECISION_TYPES = ["architecture", "code_change", "plan", "note"] as const;

function ok(value: unknown): ToolResult {
  return {
    content: typeof value === "string" ? value : JSON.stringify(value, null, 2),
    metadata: { source: OPENCODE_ADAPTER_NAME },
  };
}

function failed(error: unknown): ToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: `agent-mem error: ${message}`,
    metadata: { source: OPENCODE_ADAPTER_NAME, isError: true },
  };
}

async function tool<T>(run: () => Promise<T>): Promise<ToolResult> {
  try {
    return ok(await run());
  } catch (error) {
    return failed(error);
  }
}

function identityFor(
  context: OpenCodeContext,
  options: OpenCodeAdapterOptions,
  sessionID: string,
  agent: string,
): HostIdentity {
  return hostIdentity(context, sessionID, agent, options);
}

function placement(
  scope: (typeof MEMORY_SCOPES)[number],
  identity: HostIdentity,
): { projectKey?: string; sessionId?: string } {
  if (scope === "project") {
    return { projectKey: identity.projectKey };
  }
  if (scope === "workstream") {
    return { sessionId: identity.workstream };
  }
  return {};
}

function registerTools(
  context: OpenCodeContext,
  runtime: OpenCodeRuntime,
  options: OpenCodeAdapterOptions,
) {
  return context.tool.transform((editor) => {
    editor.namespace({
      name: "agent_mem",
      description: "Persistent, approval-first memory shared across coding agents.",
    });

    editor.add({
      name: "remember",
      description:
        "Propose a durable preference, fact, convention, lesson, or constraint. Project and agent memory may require approval.",
      input: {
        type: "object",
        additionalProperties: false,
        required: ["scope", "kind", "content"],
        properties: {
          scope: { type: "string", enum: [...MEMORY_SCOPES] },
          kind: { type: "string", enum: [...MEMORY_KINDS] },
          content: { type: "string", minLength: 1, maxLength: 5000 },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as {
          scope: (typeof MEMORY_SCOPES)[number];
          kind: (typeof MEMORY_KINDS)[number];
          content: string;
          confidence?: number;
        };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        const where = placement(input.scope, identity);
        return tool(async () =>
          runtime.memory.remember({
            scope: input.scope,
            kind: input.kind,
            content: input.content,
            source: "agent",
            ...(where.projectKey === undefined ? {} : { projectKey: where.projectKey }),
            ...(where.sessionId === undefined ? {} : { sessionId: where.sessionId }),
            ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
            evidence: [`tool call ${String(toolContext.id)}`],
          }),
        );
      },
    });

    editor.add({
      name: "search",
      description: "Search semantic memory visible to this project and user.",
      input: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1 },
          scope: { type: "string", enum: [...MEMORY_SCOPES] },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as {
          query: string;
          scope?: (typeof MEMORY_SCOPES)[number];
          limit?: number;
        };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          runtime.memory.search(input.query, {
            ...(input.scope === undefined ? {} : { scope: input.scope }),
            projectKey: identity.projectKey,
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        );
      },
    });

    editor.add({
      name: "context",
      description: "Return the active memory snapshot or refresh it explicitly.",
      input: {
        type: "object",
        additionalProperties: false,
        properties: { refresh: { type: "boolean" } },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as { refresh?: boolean };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          runtime.context.assemble({
            hostSessionId: String(toolContext.sessionID),
            agent: String(toolContext.agent),
            projectKey: identity.projectKey,
            workstreamSessionId: identity.workstream,
            scopeKey: identity.scopeKey,
            refresh: input.refresh === true,
          }),
        );
      },
    });

    editor.add({
      name: "decision_record",
      description: "Record an episodic decision for this workstream and other agents.",
      input: {
        type: "object",
        additionalProperties: false,
        required: ["decisionType", "summary"],
        properties: {
          decisionType: { type: "string", enum: [...DECISION_TYPES] },
          summary: { type: "string", minLength: 1, maxLength: 5000 },
          diff: { type: "string", maxLength: 20000 },
          tags: { type: "array", items: { type: "string", maxLength: 80 }, maxItems: 20 },
          idempotencyKey: { type: "string", maxLength: 200 },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as {
          decisionType: DecisionType;
          summary: string;
          diff?: string;
          tags?: string[];
          idempotencyKey?: string;
        };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          runtime.decisions.record({
            sessionId: identity.workstream,
            actorId: identity.actor,
            authorType: "agent",
            decisionType: input.decisionType,
            projectKey: identity.projectKey,
            workstreamId: identity.workstream,
            content: {
              summary: input.summary,
              ...(input.diff === undefined ? {} : { diff: input.diff }),
              ...(input.tags === undefined ? {} : { tags: input.tags }),
            },
            ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
            source: "opencode",
          }),
        );
      },
    });

    editor.add({
      name: "decision_search",
      description: "Search episodic decisions in this workstream.",
      input: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as { query?: string; limit?: number };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          runtime.decisions.search({
            sessionId: identity.workstream,
            ...(input.query === undefined ? {} : { query: input.query }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        );
      },
    });

    editor.add({
      name: "lock",
      description: "Acquire an advisory or strict lock for a project-relative path.",
      input: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: {
          path: { type: "string", minLength: 1 },
          mode: { type: "string", enum: ["advisory", "strict"] },
          ttlSeconds: { type: "integer", minimum: 1, maximum: 86400 },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as {
          path: string;
          mode?: "advisory" | "strict";
          ttlSeconds?: number;
        };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          runtime.locks.acquire({
            scopeKey: identity.scopeKey,
            path: projectRelativePath(identity.projectRoot, input.path),
            ownerActor: identity.actor,
            hostSessionId: String(toolContext.sessionID),
            ...(input.mode === undefined ? {} : { mode: input.mode }),
            ...(input.ttlSeconds === undefined ? {} : { ttlSeconds: input.ttlSeconds }),
          }),
        );
      },
    });

    editor.add({
      name: "unlock",
      description: "Release a lock owned by this session.",
      input: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string", minLength: 1 } },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as { path: string };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () => ({
          released: await runtime.locks.release(
            identity.scopeKey,
            projectRelativePath(identity.projectRoot, input.path),
            identity.actor,
          ),
        }));
      },
    });

    editor.add({
      name: "lock_status",
      description: "Inspect locks in the current worktree.",
      input: {
        type: "object",
        additionalProperties: false,
        properties: { path: { type: "string" } },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput, toolContext) => {
        const input = rawInput as { path?: string };
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () =>
          input.path === undefined
            ? runtime.locks.list(identity.scopeKey)
            : runtime.locks.status(
                identity.scopeKey,
                projectRelativePath(identity.projectRoot, input.path),
              ),
        );
      },
    });

    editor.add({
      name: "proposal_list",
      description: "List pending memory and skill proposals awaiting user approval.",
      input: {
        type: "object",
        additionalProperties: false,
        properties: {
          status: { type: "string", enum: ["pending", "approved", "rejected", "applied"] },
        },
      } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (rawInput) => {
        const input = rawInput as {
          status?: "pending" | "approved" | "rejected" | "applied";
        };
        return tool(async () => runtime.proposals.list(input.status));
      },
    });

    editor.add({
      name: "status",
      description: "Show memory counts, pending proposals, and the active snapshot version.",
      input: { type: "object", additionalProperties: false, properties: {} } as const,
      options: { namespace: "agent_mem", codemode: true },
      execute: async (_rawInput, toolContext) => {
        const identity = identityFor(
          context,
          options,
          String(toolContext.sessionID),
          String(toolContext.agent),
        );
        return tool(async () => {
          const [memory, pending, snapshot] = await Promise.all([
            runtime.stores.memory.listAllActive(identity.projectKey),
            runtime.proposals.listPending(),
            runtime.context.current(String(toolContext.sessionID), String(toolContext.agent)),
          ]);
          return {
            memoryCount: memory.length,
            pendingProposals: pending.length,
            snapshotVersion: snapshot?.memoryVersion,
            projectKey: identity.projectKey,
            workstream: identity.workstream,
          };
        });
      },
    });
  });
}

function registerHooks(
  context: OpenCodeContext,
  runtime: OpenCodeRuntime,
  options: OpenCodeAdapterOptions,
) {
  return Promise.all([
    context.session.hook("context", async (session) => {
      const identity = identityFor(
        context,
        options,
        String(session.sessionID),
        String(session.agent),
      );
      const snapshot = await runtime.context.assemble({
        hostSessionId: String(session.sessionID),
        agent: String(session.agent),
        projectKey: identity.projectKey,
        workstreamSessionId: identity.workstream,
        scopeKey: identity.scopeKey,
      });
      session.system.push({ type: "text", text: snapshot.renderedText });
    }),

    context.tool.hook("execute.before", async (event) => {
      if (!isWriteTool(event.tool)) {
        return;
      }
      const rawPath = readPathFromToolInput(event.input);
      if (rawPath === undefined) {
        return;
      }
      const identity = identityFor(context, options, String(event.sessionID), String(event.agent));
      await runtime.locks.assertAvailable(
        identity.scopeKey,
        projectRelativePath(identity.projectRoot, rawPath),
        identity.actor,
        runtime.config.locks.mode,
      );
    }),

    context.tool.hook("execute.after", async (event) => {
      if (!isWriteTool(event.tool)) {
        return;
      }
      const rawPath = readPathFromToolInput(event.input);
      const identity = identityFor(context, options, String(event.sessionID), String(event.agent));
      await runtime.stores.activity.record({
        id: randomUUID(),
        hostSessionId: String(event.sessionID),
        actorId: identity.actor,
        kind: event.tool,
        ...(rawPath === undefined
          ? {}
          : { path: projectRelativePath(identity.projectRoot, rawPath) }),
        metadata: { status: event.status },
        createdAt: new Date().toISOString(),
      });
    }),

    context.session.hook("experimental.idle", async (event) => {
      const identity = identityFor(context, options, String(event.sessionID), "system");
      const locks = await runtime.locks.list(identity.scopeKey);
      await Promise.all(
        locks
          .filter((lock) => lock.hostSessionId === String(event.sessionID))
          .map((lock) => runtime.locks.release(identity.scopeKey, lock.path, lock.ownerActor)),
      );
    }),
  ]);
}

type SyntheticSessionID = Parameters<OpenCodeContext["session"]["synthetic"]>[0]["sessionID"];

async function respond(context: OpenCodeContext, sessionID: string, text: string): Promise<void> {
  await context.session.synthetic({
    sessionID: sessionID as SyntheticSessionID,
    text,
    description: "agent-mem",
  });
}

function registerCommands(
  context: OpenCodeContext,
  runtime: OpenCodeRuntime,
  options: OpenCodeAdapterOptions,
) {
  return context.command.transform((editor) => {
    editor.add({
      name: "memory",
      description: "Show agent-mem status.",
      execute: async (invocation) => {
        const identity = identityFor(context, options, String(invocation.sessionID), "user");
        const [memory, pending, snapshot] = await Promise.all([
          runtime.stores.memory.listAllActive(identity.projectKey),
          runtime.proposals.listPending(),
          runtime.context.current(String(invocation.sessionID), "user"),
        ]);
        await respond(
          context,
          String(invocation.sessionID),
          [
            `agent-mem: ${memory.length} active memories, ${pending.length} pending proposals`,
            `snapshot: ${snapshot?.memoryVersion ?? "not rendered"}`,
            `project: ${identity.projectKey}`,
            `workstream: ${identity.workstream}`,
          ].join("\n"),
        );
      },
    });

    editor.add({
      name: "memory-refresh",
      description: "Re-render the frozen memory snapshot for this session.",
      execute: async (invocation) => {
        const identity = identityFor(context, options, String(invocation.sessionID), "user");
        const snapshot = await runtime.context.assemble({
          hostSessionId: String(invocation.sessionID),
          agent: "user",
          projectKey: identity.projectKey,
          workstreamSessionId: identity.workstream,
          scopeKey: identity.scopeKey,
          refresh: true,
        });
        await respond(
          context,
          String(invocation.sessionID),
          `agent-mem snapshot refreshed: version ${snapshot.memoryVersion}`,
        );
      },
    });

    editor.add({
      name: "memory-prefer",
      description: "Store an explicit user preference in global user memory.",
      execute: async (invocation) => {
        const content = invocation.prompt.text.trim();
        if (content.length === 0) {
          await respond(
            context,
            String(invocation.sessionID),
            "Usage: /memory-prefer <preference>",
          );
          return;
        }
        const result = await runtime.memory.remember({
          scope: "user",
          kind: "preference",
          content,
          source: "user",
        });
        await respond(context, String(invocation.sessionID), JSON.stringify(result, null, 2));
      },
    });

    editor.add({
      name: "memory-remember",
      description: "Store an explicit user fact in global user memory.",
      execute: async (invocation) => {
        const content = invocation.prompt.text.trim();
        if (content.length === 0) {
          await respond(context, String(invocation.sessionID), "Usage: /memory-remember <fact>");
          return;
        }
        const result = await runtime.memory.remember({
          scope: "user",
          kind: "fact",
          content,
          source: "user",
        });
        await respond(context, String(invocation.sessionID), JSON.stringify(result, null, 2));
      },
    });

    editor.add({
      name: "memory-forget",
      description: "Archive a memory entry by id.",
      execute: async (invocation) => {
        const id = invocation.prompt.text.trim();
        if (id.length === 0) {
          await respond(context, String(invocation.sessionID), "Usage: /memory-forget <id>");
          return;
        }
        await runtime.memory.archive(id);
        await respond(context, String(invocation.sessionID), `agent-mem: archived ${id}`);
      },
    });

    editor.add({
      name: "memory-proposals",
      description: "List pending memory and skill proposals.",
      execute: async (invocation) => {
        const pending = await runtime.proposals.listPending();
        await respond(context, String(invocation.sessionID), JSON.stringify(pending, null, 2));
      },
    });

    editor.add({
      name: "memory-approve",
      description: "Approve and apply a pending proposal by id.",
      execute: async (invocation) => {
        const id = invocation.prompt.text.trim();
        if (id.length === 0) {
          await respond(context, String(invocation.sessionID), "Usage: /memory-approve <id>");
          return;
        }
        const approved = await runtime.proposals.approve(id);
        let applied = "approved";
        if (approved.kind.startsWith("memory_")) {
          const entry = await runtime.memory.applyProposal(approved);
          applied = entry === undefined ? "applied (removed)" : `applied (${entry.id})`;
        }
        await respond(context, String(invocation.sessionID), `agent-mem: ${id} ${applied}`);
      },
    });

    editor.add({
      name: "memory-reject",
      description: "Reject a pending proposal by id.",
      execute: async (invocation) => {
        const id = invocation.prompt.text.trim();
        if (id.length === 0) {
          await respond(context, String(invocation.sessionID), "Usage: /memory-reject <id>");
          return;
        }
        await runtime.proposals.reject(id);
        await respond(context, String(invocation.sessionID), `agent-mem: rejected ${id}`);
      },
    });

    editor.add({
      name: "memory-search",
      description: "Search memory and decisions.",
      execute: async (invocation) => {
        const query = invocation.prompt.text.trim();
        if (query.length === 0) {
          await respond(context, String(invocation.sessionID), "Usage: /memory-search <query>");
          return;
        }
        const identity = identityFor(context, options, String(invocation.sessionID), "user");
        const [memory, decisions] = await Promise.all([
          runtime.memory.search(query, { projectKey: identity.projectKey }),
          runtime.decisions.search({ sessionId: identity.workstream, query }),
        ]);
        await respond(
          context,
          String(invocation.sessionID),
          JSON.stringify({ memory, decisions }, null, 2),
        );
      },
    });

    editor.add({
      name: "memory-review",
      description: "Review memory candidates. Model-assisted review is not enabled yet.",
      execute: async (invocation) => {
        await respond(
          context,
          String(invocation.sessionID),
          "agent-mem: review is available via /memory-proposals. Model-assisted review is opt-in and not configured.",
        );
      },
    });
  });
}

export default Plugin.define({
  id: "agent-mem",
  async setup(context) {
    const options = context.options as OpenCodeAdapterOptions;
    const runtime = await createOpenCodeRuntime(options);
    await Promise.all([
      registerTools(context, runtime, options),
      registerHooks(context, runtime, options),
      registerCommands(context, runtime, options),
    ]);
    return () => {
      runtime.close();
    };
  },
});
