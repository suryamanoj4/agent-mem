import { randomUUID } from "node:crypto";

export interface StoreOptions {
  readonly now?: () => Date;
  readonly id?: () => string;
}

export function resolveStoreOptions(options: StoreOptions = {}): Required<StoreOptions> {
  return {
    now: options.now ?? (() => new Date()),
    id: options.id ?? randomUUID,
  };
}
