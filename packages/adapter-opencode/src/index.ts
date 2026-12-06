import { CORE_PACKAGE_NAME } from "@agent-mem/core";

export const OPENCODE_ADAPTER_NAME = "@agent-mem/opencode";

export interface OpenCodeAdapterOptions {
  readonly dataDir?: string;
  readonly workstream?: string;
  readonly contextMode?: "frozen" | "live";
}

export function describeAdapter(): string {
  return `${OPENCODE_ADAPTER_NAME} -> ${CORE_PACKAGE_NAME}`;
}
