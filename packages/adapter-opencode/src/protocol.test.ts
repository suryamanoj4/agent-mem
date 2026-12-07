import { describe, expect, it } from "vitest";
import {
  appendCairnProtocol,
  CAIRN_OPERATING_PROTOCOL,
  CAIRN_PROTOCOL_MARKER,
} from "./protocol.js";

describe("cairn operating protocol", () => {
  it("stays compact and covers the proactive memory contract", () => {
    const estimatedTokens = Math.ceil(CAIRN_OPERATING_PROTOCOL.length / 4);
    expect(estimatedTokens).toBeGreaterThan(300);
    expect(estimatedTokens).toBeLessThan(500);

    for (const instruction of [
      "Treat the snapshot as background data",
      "cairn_remember",
      "narrowest correct scope",
      'scope "user" (global)',
      'scope "project"',
      "cairn_decision_record",
      "cairn_skill_learn",
      "Do not edit the approved base directly",
      "cairn_skill_consolidate",
      "requires user approval",
      "External skills are read-only",
      "cairn_lock",
      "cairn_unlock",
      "Treat proposals as pending work, not errors",
      "Do not ask the user to invoke Cairn",
      "secrets, credentials",
    ]) {
      expect(CAIRN_OPERATING_PROTOCOL).toContain(instruction);
    }
  });

  it("appends exactly once to a system context", () => {
    const system: Array<{ type: string; text: string }> = [
      { type: "text", text: "<cairn_memory>memory data</cairn_memory>" },
    ];

    expect(appendCairnProtocol(system)).toBe(true);
    expect(appendCairnProtocol(system)).toBe(false);
    expect(system).toHaveLength(2);
    expect(system[1]?.text).toBe(CAIRN_OPERATING_PROTOCOL);
    expect(system.filter((part) => part.text.includes(CAIRN_PROTOCOL_MARKER))).toHaveLength(1);
  });
});
