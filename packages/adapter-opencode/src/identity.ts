import { isAbsolute, relative } from "node:path";
import type { OpenCodeAdapterOptions } from "./runtime.js";
import type { OpenCodeContext } from "./types.js";

export interface HostIdentity {
  readonly projectKey: string;
  readonly projectRoot: string;
  readonly scopeKey: string;
  readonly workstream: string;
  readonly actor: string;
}

export function hostIdentity(
  context: OpenCodeContext,
  sessionID: string,
  agent: string,
  options: OpenCodeAdapterOptions,
): HostIdentity {
  const projectRoot = String(context.location.project.canonical);
  return {
    projectKey: options.projectKey ?? String(context.location.project.id),
    projectRoot,
    scopeKey: `worktree:${projectRoot}`,
    workstream: options.workstream ?? sessionID,
    actor: `opencode:${agent}@${sessionID}`,
  };
}

export function projectRelativePath(projectRoot: string, input: string): string {
  const normalized = input.replaceAll("\\", "/");
  if (!isAbsolute(normalized)) {
    return normalized;
  }
  return relative(projectRoot, normalized).replaceAll("\\", "/");
}

export function readPathFromToolInput(input: unknown): string | undefined {
  if (input === null || typeof input !== "object") {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  for (const key of ["path", "filePath", "file_path", "filename", "file"]) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

export function isWriteTool(name: string): boolean {
  return /(?:edit|write|patch|create|delete|rename|move)/i.test(name);
}
