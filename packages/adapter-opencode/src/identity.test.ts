import { describe, expect, it } from "vitest";
import { hostIdentity } from "./identity.js";
import type { OpenCodeAdapterOptions } from "./runtime.js";
import type { OpenCodeContext } from "./types.js";

function contextForSession(projectID: string, directory: string): OpenCodeContext {
  return {
    location: {
      project: {
        id: "workspace-project",
        canonical: "/workspace/project",
      },
    },
    session: {
      get: async () => ({
        projectID,
        location: { directory },
      }),
    },
  } as unknown as OpenCodeContext;
}

const options = {} as OpenCodeAdapterOptions;

describe("hostIdentity", () => {
  it("resolves the project from the current session, not plugin setup", async () => {
    const identity = await hostIdentity(
      contextForSession("session-project", "/workspace/other"),
      "ses_test",
      "build",
      options,
    );

    expect(identity.projectRoot).toBe("/workspace/other");
    expect(identity.projectKey).toBe("/workspace/other");
    expect(identity.scopeKey).toBe("worktree:/workspace/other");
  });

  it("falls back to the setup project when the session cannot be read", async () => {
    const context = contextForSession("ignored", "/ignored");
    context.session.get = async () => {
      throw new Error("session moved");
    };

    const identity = await hostIdentity(context, "ses_test", "build", options);

    expect(identity.projectRoot).toBe("/workspace/project");
    expect(identity.projectKey).toBe("/workspace/project");
  });
});
