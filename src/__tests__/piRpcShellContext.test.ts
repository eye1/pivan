import { describe, expect, it } from "vitest";
import { buildEpicPiRpcShellContext, buildTaskPiRpcShellContext } from "../lib/piRpcShellContext";

describe("piRpcShellContext", () => {
  it("derives task and epic facts without guessing repo facts", () => {
    expect(
      buildTaskPiRpcShellContext({
        path: "/ws/epics/E0007-repohub-gui/T749-pi-rpc-session-shell-context",
      }),
    ).toEqual({
      taskPath: "/ws/epics/E0007-repohub-gui/T749-pi-rpc-session-shell-context",
      epicId: "E0007",
      epicPath: "/ws/epics/E0007-repohub-gui",
    });
  });

  it("keeps ambiguous task paths partial instead of inventing epic facts", () => {
    expect(buildTaskPiRpcShellContext({ path: "/ws/not-a-task" })).toEqual({
      taskPath: "/ws/not-a-task",
      epicId: null,
      epicPath: null,
    });
  });

  it("derives manual epic assistant context", () => {
    expect(
      buildEpicPiRpcShellContext({ id: "E0007", path: "/ws/epics/E0007-repohub-gui" }),
    ).toEqual({
      epicId: "E0007",
      epicPath: "/ws/epics/E0007-repohub-gui",
    });
  });
});
