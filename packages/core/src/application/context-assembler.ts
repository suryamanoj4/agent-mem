import type { AgentMemConfig } from "../config.js";
import type { ContextMode, ContextSnapshot } from "../domain/context.js";
import type { Decision } from "../domain/decision.js";
import type { MemoryEntry, MemoryScope } from "../domain/memory.js";
import type { PrivacyPolicy } from "../ports/privacy.js";
import type {
  ContextSnapshotStore,
  DecisionStore,
  LockStore,
  MemoryStore,
  SkillStore,
} from "../ports/stores.js";
import type { Clock } from "../ports/system.js";
import { sha256 } from "./hash.js";

export interface ExternalSkillSummary {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly path?: string;
  readonly source?: string;
}

export interface AssembleContextInput {
  readonly hostSessionId: string;
  readonly agent: string;
  readonly projectKey?: string;
  readonly workstreamSessionId?: string;
  readonly scopeKey?: string;
  readonly refresh?: boolean;
  readonly mode?: ContextMode;
  /**
   * Skills already exposed by the host. They are indexed for context but never
   * written to, or treated as managed skills.
   */
  readonly externalSkills?: readonly ExternalSkillSummary[];
}

export interface ContextAssemblerDeps {
  readonly memory: MemoryStore;
  readonly decisions: DecisionStore;
  readonly locks: LockStore;
  readonly snapshots: ContextSnapshotStore;
  readonly skills: SkillStore;
  readonly privacy: PrivacyPolicy;
  readonly clock: Clock;
  readonly config: AgentMemConfig;
}

interface Section {
  readonly key: string;
  readonly tag: string;
  readonly trust: "user" | "approved" | "untrusted";
  body: string;
}

const SECTION_PRIORITY = [
  "skills",
  "locks",
  "workstream_memory",
  "workstream_decisions",
  "agent_memory",
  "project_memory",
  "user_profile",
] as const;

export class ContextAssembler {
  constructor(private readonly deps: ContextAssemblerDeps) {}

  async assemble(input: AssembleContextInput): Promise<ContextSnapshot> {
    const mode = input.mode ?? this.deps.config.context.mode;
    if (input.refresh !== true && mode === "frozen") {
      const existing = await this.deps.snapshots.get(input.hostSessionId, input.agent);
      if (
        existing !== undefined &&
        existing.mode === "frozen" &&
        existing.projectKey === input.projectKey &&
        existing.workstreamSessionId === input.workstreamSessionId
      ) {
        return existing;
      }
    }

    const user = await this.deps.memory.list("user");
    const agent = await this.deps.memory.list("agent");
    const project =
      input.projectKey === undefined
        ? []
        : await this.deps.memory.list("project", input.projectKey);
    const workstream =
      input.workstreamSessionId === undefined
        ? []
        : await this.deps.memory.list("workstream", undefined, input.workstreamSessionId);
    const skills = await this.deps.skills.list(undefined, input.projectKey);
    const externalSkills = input.externalSkills ?? [];
    const decisions =
      input.workstreamSessionId === undefined
        ? []
        : await this.deps.decisions.search({
            sessionId: input.workstreamSessionId,
            limit: 20,
          });
    const locks =
      input.scopeKey === undefined ? [] : await this.deps.locks.listByScope(input.scopeKey);

    const sections: Section[] = [];
    this.addMemorySection(sections, "user_profile", "user", user, this.deps.config.memory.user);
    this.addMemorySection(
      sections,
      "project_memory",
      "approved",
      project,
      this.deps.config.memory.project,
    );
    this.addMemorySection(
      sections,
      "agent_memory",
      "approved",
      agent,
      this.deps.config.memory.agent,
    );
    this.addMemorySection(
      sections,
      "workstream_memory",
      "untrusted",
      workstream,
      this.deps.config.memory.workstream,
    );

    const decisionBody = this.renderDecisions(decisions, this.deps.config.context.workstreamBudget);
    if (decisionBody.length > 0) {
      sections.push({
        key: "workstream_decisions",
        tag: "workstream_decisions",
        trust: "untrusted",
        body: decisionBody,
      });
    }

    const lockBody = this.renderLocks(locks, this.deps.config.context.lockBudget);
    if (lockBody.length > 0) {
      sections.push({
        key: "locks",
        tag: "active_locks",
        trust: "untrusted",
        body: lockBody,
      });
    }

    const skillBody = this.renderSkills(
      skills,
      externalSkills,
      this.deps.config.context.skillBudget,
    );
    if (skillBody.length > 0) {
      sections.push({
        key: "skills",
        tag: "skills_index",
        trust: "approved",
        body: skillBody,
      });
    }

    const version = this.memoryVersion([...user, ...project, ...agent, ...workstream, ...skills]);
    const renderedText = this.fitTotalBudget(sections, version);
    const now = this.deps.clock.now().toISOString();
    const snapshot: ContextSnapshot = {
      hostSessionId: input.hostSessionId,
      agent: input.agent,
      ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
      ...(input.workstreamSessionId === undefined
        ? {}
        : { workstreamSessionId: input.workstreamSessionId }),
      mode,
      renderedText,
      renderedHash: sha256(renderedText),
      memoryVersion: version,
      tokenCount: estimateTokens(renderedText),
      createdAt: now,
      ...(input.refresh === true ? { refreshedAt: now } : {}),
    };

    await this.deps.snapshots.save(snapshot);
    return snapshot;
  }

  async current(hostSessionId: string, agent: string): Promise<ContextSnapshot | undefined> {
    return this.deps.snapshots.get(hostSessionId, agent);
  }

  /**
   * A fork starts from the same frozen context as its parent. Copying the
   * rendered snapshot keeps the child's prompt stable and avoids re-reading
   * memory that the parent was already working from. Locks are intentionally
   * not copied; they remain owned by the parent session.
   */
  async fork(
    parentHostSessionId: string,
    childHostSessionId: string,
    agent: string,
  ): Promise<ContextSnapshot | undefined> {
    const parent = await this.deps.snapshots.get(parentHostSessionId, agent);
    if (parent === undefined) {
      return undefined;
    }
    const now = this.deps.clock.now().toISOString();
    const { refreshedAt: _refreshedAt, ...rest } = parent;
    const child: ContextSnapshot = {
      ...rest,
      hostSessionId: childHostSessionId,
      createdAt: now,
    };
    await this.deps.snapshots.save(child);
    return child;
  }

  private addMemorySection(
    sections: Section[],
    key: string,
    trust: Section["trust"],
    entries: readonly MemoryEntry[],
    budget: number,
  ): void {
    const body = this.renderMemory(entries, budget);
    if (body.length > 0) {
      const sectionTrust =
        trust === "untrusted" || entries.some((entry) => entry.trust === "agent")
          ? "untrusted"
          : trust;
      sections.push({ key, tag: key, trust: sectionTrust, body });
    }
  }

  private renderMemory(entries: readonly MemoryEntry[], budget: number): string {
    const lines: string[] = [];
    for (const entry of entries) {
      const content = this.inspect(entry.content);
      if (content === undefined) {
        continue;
      }
      lines.push(`- [${entry.kind}] ${sanitizeXmlText(content)}`);
    }
    return truncate(lines.join("\n"), budget);
  }

  private renderDecisions(decisions: readonly Decision[], budget: number): string {
    const lines = decisions.map((decision) => {
      const summary = this.inspect(decision.content.summary) ?? "[redacted]";
      return `- [${sanitizeXmlText(decision.timestamp)}] ${sanitizeXmlText(decision.actorId)}: ${sanitizeXmlText(summary)}`;
    });
    return truncate(lines.join("\n"), budget);
  }

  private renderLocks(
    locks: readonly import("../domain/lock.js").WorkspaceLock[],
    budget: number,
  ): string {
    const lines = locks.map(
      (lock) =>
        `- ${sanitizeXmlText(lock.path)}: ${sanitizeXmlText(lock.ownerActor)} (expires ${lock.expiresAt})`,
    );
    return truncate(lines.join("\n"), budget);
  }

  private renderSkills(
    skills: readonly import("../domain/skill.js").Skill[],
    externalSkills: readonly ExternalSkillSummary[],
    budget: number,
  ): string {
    const seen = new Set(skills.map((skill) => skill.name.trim().toLowerCase()));
    const lines = skills.map((skill) => {
      const name = this.inspect(skill.name) ?? "[redacted]";
      const description = this.inspect(skill.description) ?? "[redacted]";
      return `- ${sanitizeXmlText(name)}: ${sanitizeXmlText(description)}`;
    });

    for (const skill of externalSkills) {
      const rawName = skill.name.trim();
      if (rawName.length === 0) {
        continue;
      }
      const name = this.inspect(rawName) ?? "[redacted]";
      const key = rawName.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const rawDescription = skill.description?.trim();
      const description =
        rawDescription === undefined || rawDescription.length === 0
          ? undefined
          : (this.inspect(rawDescription) ?? "[redacted]");
      lines.push(
        description === undefined
          ? `- ${sanitizeXmlText(name)}`
          : `- ${sanitizeXmlText(name)}: ${sanitizeXmlText(description)}`,
      );
    }

    return truncate(lines.join("\n"), budget);
  }

  private inspect(text: string): string | undefined {
    const result = this.deps.privacy.inspect(text);
    return result.action === "block" ? undefined : result.text;
  }

  private memoryVersion(
    entries: readonly (MemoryEntry | import("../domain/skill.js").Skill)[],
  ): number {
    const newest = entries.reduce((max, entry) => {
      const timestamp = Date.parse(entry.updatedAt);
      return Number.isFinite(timestamp) ? Math.max(max, timestamp) : max;
    }, 1);
    return newest;
  }

  private fitTotalBudget(sections: Section[], version: number): string {
    let current = this.compose(sections, version);
    let guard = 0;
    while (current.length > this.deps.config.context.totalBudget && guard < 32) {
      guard += 1;
      let changed = false;
      for (let index = 0; index < SECTION_PRIORITY.length; index += 1) {
        const key = SECTION_PRIORITY[index];
        if (key === "user_profile") {
          continue;
        }
        const section = sections.find((candidate) => candidate.key === key);
        if (section === undefined || section.body.length === 0) {
          continue;
        }
        section.body =
          section.body.length > 400
            ? truncate(section.body, Math.max(200, Math.floor(section.body.length / 2)))
            : "";
        changed = true;
        break;
      }
      if (!changed) {
        const user = sections.find((section) => section.key === "user_profile");
        if (user !== undefined) {
          user.body = truncate(user.body, Math.max(200, Math.floor(user.body.length / 2)));
        }
      }
      current = this.compose(sections, version);
    }
    return current;
  }

  private compose(sections: readonly Section[], version: number): string {
    const body = sections
      .filter((section) => section.body.length > 0)
      .map(
        (section) =>
          `<${section.tag} trust="${section.trust}">\n${section.body}\n</${section.tag}>`,
      )
      .join("\n");
    return `<agent_memory version="${version}" trust="mixed">\n${body}\n</agent_memory>`;
  }
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  if (limit <= 20) {
    return text.slice(0, Math.max(0, limit));
  }
  return `${text.slice(0, limit - 16)}\n… [truncated]`;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function sanitizeXmlText(text: string): string {
  let clean = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if ((code >= 32 && code !== 127) || character === "\n" || character === "\t") {
      clean += character;
    }
  }
  return clean.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function filterMemoryByScope(
  entries: readonly MemoryEntry[],
  scope: MemoryScope,
): readonly MemoryEntry[] {
  return entries.filter((entry) => entry.scope === scope);
}
