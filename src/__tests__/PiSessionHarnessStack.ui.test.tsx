import { expect, it, vi } from "vitest";
import type { PiSessionTabView } from "../features/session-launch/hooks/usePiSessionShell";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import { renderWithProviders } from "./test-utils";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: ({ sessionId }: { sessionId: string }) => <div>{sessionId}</div>,
}));

it("does not detach the visible harness when a background tab moves ahead in the sidebar", () => {
  const foreground: PiSessionTabView = {
    sessionId: "foreground",
    cockpitSessionId: 1,
    label: "Visible session",
    status: "idle",
  };
  const background: PiSessionTabView = {
    sessionId: "background",
    cockpitSessionId: 2,
    label: "Background session",
    status: "idle",
  };
  const props = {
    effectiveActivePiSessionId: foreground.sessionId,
    focusCounter: 0,
    inputDraftsBySessionId: {},
    questionnaireDraftsBySessionId: {},
    renamePiSession: vi.fn(),
    commandRenamePiSession: vi.fn(),
    generateDefaultSessionName: vi.fn(),
    setInputDraftForSession: vi.fn(),
    setQuestionnaireDraftForSession: vi.fn(),
    clearQuestionnaireDraftForSession: vi.fn(),
    onResponseListenerReady: vi.fn(),
  };
  const { getByText, rerender } = renderWithProviders(
    <PiSessionHarnessStack {...props} tabs={[foreground]} />,
  );
  const visibleHarness = getByText(foreground.sessionId).parentElement!;
  const mutations = new MutationObserver(() => {});
  mutations.observe(visibleHarness.parentElement!, { childList: true });

  rerender(<PiSessionHarnessStack {...props} tabs={[foreground, background]} />);
  rerender(<PiSessionHarnessStack {...props} tabs={[background, foreground]} />);

  const detached = mutations.takeRecords().flatMap(({ removedNodes }) => [...removedNodes]);
  mutations.disconnect();
  expect(detached).not.toContain(visibleHarness);
  expect(getByText(foreground.sessionId).parentElement).toBe(visibleHarness);
  expect(visibleHarness).toHaveClass("active");
  expect(getByText(background.sessionId).parentElement).toHaveClass("hidden");
});
