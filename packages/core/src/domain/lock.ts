export type LockMode = "advisory" | "strict";

export interface WorkspaceLock {
  readonly scopeKey: string;
  readonly path: string;
  readonly ownerActor: string;
  readonly hostSessionId: string;
  readonly acquiredAt: string;
  readonly expiresAt: string;
  readonly mode: LockMode;
}
