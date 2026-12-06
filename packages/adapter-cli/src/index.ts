import { CORE_PACKAGE_NAME } from "@agent-mem/core";

export const CLI_ADAPTER_NAME = "@agent-mem/cli";

export function helpText(): string {
  return [
    "agent-mem",
    "",
    "Usage:",
    "  agent-mem --version",
    "  agent-mem --help",
    "",
    `Core: ${CORE_PACKAGE_NAME}`,
    `Adapter: ${CLI_ADAPTER_NAME}`,
  ].join("\n");
}

export function main(argv: readonly string[]): number {
  if (argv.includes("--version") || argv.includes("-v")) {
    process.stdout.write("0.0.0\n");
    return 0;
  }

  process.stdout.write(`${helpText()}\n`);
  return 0;
}
