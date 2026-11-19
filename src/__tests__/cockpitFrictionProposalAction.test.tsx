import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCockpitFrictionProposalAction } from "../features/cockpit/hooks/useCockpitFrictionProposalAction";
import type { PiSessionShellContextValue } from "../features/session-launch/hooks/usePiSessionShell";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
vi.mock("../services/promptTemplates", async () => {
  const { bundledPrompt } = await import("./fixtures/bundledPrompts");
  return { readWorkspacePromptTemplate: vi.fn(async (id: string) => bundledPrompt(id as never)) };
});

const taskPath = "/ws/epics/E0005-pivan/T1375-source";
const heading = "2026-10-20 13:39 — Selected";
const selected = { sourceIndex: 0, heading, body: "- Finding: SOURCE_SENTINEL" };

afterEach(cleanup);

function setup(canOpenPiSession = true) {
  const store = createTestStore();
  store.dispatch(
    workspaceLoaded(makePivanWorkspaceWithTasks([makeTaskSummary({ path: taskPath })])),
  );
  store.dispatch(sessionConnecting("source"));
  store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
  store.dispatch(userLiveSessionChanged(1));
  const load = (body: string | null, path = taskPath) => {
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: path }));
    store.dispatch(
      cockpitContentLoaded({
        sessionId: 1,
        checklistPath: `${path}/checklist.md`,
        checklistContent: "# Task",
        tracePath: null,
        traceContent: null,
        planPath: null,
        planContent: null,
        frictionPath: `${path}/friction.md`,
        frictionContent: body === null ? null : `### ${heading}\n${body}`,
      }),
    );
  };
  load(selected.body);
  const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => "destination");
  const hook = renderHookWithProviders(
    () => useCockpitFrictionProposalAction({ canOpenPiSession, openPiSession }),
    { store },
  );
  return { load, openPiSession, ...hook };
}

describe("friction proposal source lifetime", () => {
  it.each(["refresh", "task", "session", "workspace", "raw-path", "unregister"] as const)(
    "rejects a retained handler after %s changes and never silently retargets",
    async (change) => {
      const { result, store, load, openPiSession } = setup();
      const retained = result.current.onPropose;
      act(() => {
        if (change === "refresh") load("- Finding: UPDATED_SENTINEL");
        if (change === "task") load(selected.body, "/ws/epics/E0005-pivan/T1376-other");
        if (change === "session") store.dispatch(userLiveSessionChanged(2));
        if (change === "workspace")
          store.dispatch(workspaceLoaded({ ...makePivanWorkspaceWithTasks([]), root: "/other" }));
        if (change === "raw-path")
          store.dispatch(
            sessionPathUpdated({ sessionId: "source", sessionPath: "/exact/new.jsonl" }),
          );
        if (change === "unregister") store.dispatch(piRpcSessionUnregistered(1));
      });
      await act(async () => {
        await retained(selected);
      });
      await act(async () => {
        await result.current.confirmation?.onStart().catch(() => {});
      });
      expect(openPiSession).not.toHaveBeenCalled();
      expect(store.getState().uiPrefs.workspaceError).toContain("source friction context changed");
    },
  );

  it("accepts current refreshed evidence but not stale selection at the same ordinal", async () => {
    const { result, load, openPiSession } = setup();
    act(() => load("- Finding: UPDATED_SENTINEL"));
    await act(async () => {
      await result.current.onPropose(selected);
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.onPropose({ ...selected, body: "- Finding: UPDATED_SENTINEL" });
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession.mock.calls[0]?.[0]?.initialPrompt).toContain("UPDATED_SENTINEL");
    expect(openPiSession.mock.calls[0]?.[0]?.initialPrompt).not.toContain("SOURCE_SENTINEL");
  });

  it("disables missing launch/workspace/artifact/task context", async () => {
    const { result, store, load, openPiSession } = setup(false);
    expect(result.current.disabledReason).toContain("workspace");
    await act(async () => {
      await result.current.onPropose(selected);
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession).not.toHaveBeenCalled();
    act(() => {
      load(null);
      store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([])));
    });
    expect(result.current.disabledReason).not.toBeNull();
  });

  it("reports synchronous launch failure without claiming success", async () => {
    const { result, store, openPiSession } = setup();
    openPiSession.mockImplementation(() => {
      throw new Error("refused");
    });
    await act(async () => {
      await result.current.onPropose(selected);
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(store.getState().uiPrefs.workspaceError).toContain(
      "Unable to start a friction ticket-proposal",
    );
    expect(store.getState().harness.liveCockpitSessionId).toBe(1);
  });
});
