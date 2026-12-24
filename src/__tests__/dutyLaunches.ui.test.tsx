import { act, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { expect, it, vi } from "vitest";
import { useDutyLaunches } from "../features/session-launch/hooks/useDutyLaunches";
import {
  PiSessionShellContext,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import * as duty from "../services/duty";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { makeEpicSummary } from "./factories/epic";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";

vi.mock("../services/duty");
vi.mock("../services/promptTemplates");

function Launcher() {
  useDutyLaunches(true);
  return null;
}

it("coalesces repeated requests until the duty launch settles and reports real refusals", async () => {
  let requested: () => void = () => undefined;
  vi.mocked(duty.listenDutyLaunchRequested).mockImplementation(async (drain) => {
    requested = drain;
    return () => undefined;
  });
  vi.mocked(duty.takeDutyLaunches).mockResolvedValue([]);
  vi.mocked(duty.reportDutyLaunchFailed).mockResolvedValue(undefined);
  vi.mocked(readBundledPromptTemplate).mockResolvedValue({
    id: "duty-session",
    relativePath: "harness-prompts/duty-session.md",
    path: "/app/duty-session.md",
    content: "{{epicId}} {{epicSlug}} {{epicPath}} {{workspaceRoot}}",
  });
  const epic = makeEpicSummary({ id: "E0007", slug: "seven", path: "/ws/epics/E0007-seven" });
  const store = createTestStore();
  store.dispatch(
    workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root: "/ws", epics: [epic] })),
  );
  const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => "duty-tab");
  render(
    <Provider store={store}>
      <PiSessionShellContext.Provider
        value={{ openPiSession } as unknown as PiSessionShellContextValue}
      >
        <Launcher />
      </PiSessionShellContext.Provider>
    </Provider>,
  );
  await waitFor(() => expect(duty.takeDutyLaunches).toHaveBeenCalledWith("/ws"));
  expect(openPiSession).not.toHaveBeenCalled();

  vi.mocked(duty.takeDutyLaunches).mockResolvedValue([{ epicId: "E0007", select: false }]);
  requested();
  await waitFor(() => expect(openPiSession).toHaveBeenCalledOnce());
  const options = openPiSession.mock.calls[0]![0]!;
  expect(options).toMatchObject({
    label: "Duty · E0007 · seven",
    initialPrompt: "E0007 seven /ws/epics/E0007-seven /ws",
    launchIdentity: { role: "duty", epicId: "E0007" },
    backgroundStartLabel: "Starting duty session for E0007",
  });
  expect(options.showCockpit).toBeUndefined();

  await act(async () => requested());
  expect(openPiSession).toHaveBeenCalledOnce();
  expect(duty.reportDutyLaunchFailed).not.toHaveBeenCalled();

  await act(async () => options.onInitialPromptResult!(true));
  expect(duty.reportDutyLaunchFailed).not.toHaveBeenCalled();

  await act(async () => requested());
  expect(openPiSession).toHaveBeenCalledTimes(2);
  await act(async () => openPiSession.mock.calls[1]![0]!.onInitialPromptResult!(false));
  expect(duty.reportDutyLaunchFailed).toHaveBeenCalledExactlyOnceWith("/ws", "E0007");
});
