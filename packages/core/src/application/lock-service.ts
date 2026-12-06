import { posix } from "node:path";
import type { AgentMemConfig } from "../config.js";
import type { LockMode, WorkspaceLock } from "../domain/lock.js";
import type { LockStore } from "../ports/stores.js";
import type { Clock } from "../ports/system.js";
import { LockedError, ValidationError } from "./errors.js";

export interface AcquireLockInput {
  readonly scopeKey: string;
  readonly path: string;
  readonly ownerActor: string;
  readonly hostSessionId: string;
  readonly mode?: LockMode;
  readonly ttlSeconds?: number;
}

export type AcquireLockResult =
  | { readonly acquired: true; readonly lock: WorkspaceLock }
  | { readonly acquired: false; readonly lock: WorkspaceLock; readonly existing?: WorkspaceLock };

export interface LockServiceDeps {
  readonly store: LockStore;
  readonly clock: Clock;
  readonly config: AgentMemConfig;
}

export function normalizeLockPath(input: string): string {
  const normalized = posix.normalize(input.replaceAll("\\", "/"));
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    posix.isAbsolute(normalized)
  ) {
    throw new ValidationError(`Lock path must be relative and inside the worktree: ${input}`);
  }
  return normalized;
}

export class LockService {
  constructor(private readonly deps: LockServiceDeps) {}

  async acquire(input: AcquireLockInput): Promise<AcquireLockResult> {
    if (input.scopeKey.trim().length === 0) {
      throw new ValidationError("A lock requires a scopeKey.");
    }
    if (input.ownerActor.trim().length === 0) {
      throw new ValidationError("A lock requires an ownerActor.");
    }

    const path = normalizeLockPath(input.path);
    const now = this.deps.clock.now();
    const ttlSeconds = input.ttlSeconds ?? this.deps.config.locks.ttlSeconds;
    if (ttlSeconds <= 0) {
      throw new ValidationError("Lock TTL must be positive.");
    }
    const lock: WorkspaceLock = {
      scopeKey: input.scopeKey,
      path,
      ownerActor: input.ownerActor,
      hostSessionId: input.hostSessionId,
      acquiredAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlSeconds * 1_000).toISOString(),
      mode: input.mode ?? this.deps.config.locks.mode,
    };

    const acquired = await this.deps.store.acquire(lock);
    if (acquired) {
      return { acquired: true, lock };
    }
    const existing = await this.deps.store.get(input.scopeKey, path);
    return {
      acquired: false,
      lock,
      ...(existing === undefined ? {} : { existing }),
    };
  }

  /**
   * Extend a lock only when the caller still owns it. This is the heartbeat
   * used before write-like tool calls; it never steals another agent's lock.
   */
  async renew(
    scopeKey: string,
    path: string,
    ownerActor: string,
    ttlSeconds?: number,
  ): Promise<WorkspaceLock | undefined> {
    const normalized = normalizeLockPath(path);
    const existing = await this.getActive(scopeKey, normalized);
    if (existing === undefined || existing.ownerActor !== ownerActor) {
      return undefined;
    }
    const result = await this.acquire({
      scopeKey,
      path: normalized,
      ownerActor,
      hostSessionId: existing.hostSessionId,
      mode: existing.mode,
      ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
    });
    return result.acquired ? result.lock : undefined;
  }

  async release(scopeKey: string, path: string, ownerActor: string): Promise<boolean> {
    return this.deps.store.release(scopeKey, normalizeLockPath(path), ownerActor);
  }

  async assertAvailable(
    scopeKey: string,
    path: string,
    ownerActor: string,
    mode: LockMode = this.deps.config.locks.mode,
  ): Promise<void> {
    const existing = await this.getActive(scopeKey, normalizeLockPath(path));
    if ((existing?.mode ?? mode) === "advisory") {
      return;
    }
    if (existing !== undefined && existing.ownerActor !== ownerActor) {
      throw new LockedError(scopeKey, existing.path, existing.ownerActor);
    }
  }

  async status(scopeKey: string, path: string): Promise<WorkspaceLock | undefined> {
    return this.getActive(scopeKey, normalizeLockPath(path));
  }

  async list(scopeKey: string): Promise<readonly WorkspaceLock[]> {
    const now = this.deps.clock.now().toISOString();
    return (await this.deps.store.listByScope(scopeKey)).filter((lock) => lock.expiresAt > now);
  }

  private async getActive(scopeKey: string, path: string): Promise<WorkspaceLock | undefined> {
    const lock = await this.deps.store.get(scopeKey, path);
    if (lock === undefined) {
      return undefined;
    }
    const now = this.deps.clock.now().toISOString();
    if (lock.expiresAt <= now) {
      await this.deps.store.deleteExpired(now);
      return undefined;
    }
    return lock;
  }

  async purgeExpired(): Promise<readonly WorkspaceLock[]> {
    const now = this.deps.clock.now().toISOString();
    const expired = await this.deps.store.listExpired(now);
    if (expired.length > 0) {
      await this.deps.store.deleteExpired(now);
    }
    return expired;
  }
}
