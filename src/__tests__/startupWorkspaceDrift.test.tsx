import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStartupWorkspaceDrift } from "../features/preferences/hooks/useStartupWorkspaceDrift";
import { GlobalErrorBanners } from "../components/GlobalErrorBanners";
import type { WorkspaceTemplateDriftReport } from "../shared/onboarding";
import { createTestStore } from "./factories/store";

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("../services/workspace", () => ({ checkWorkspaceTemplateDrift: check }));

function report(
  overrides: Partial<WorkspaceTemplateDriftReport> = {},
): WorkspaceTemplateDriftReport {
  return {
    workspaceRoot: "/ws",
    checkedRequiredFileCount: 2,
    missingRequiredFiles: [],
    changedRequiredFiles: [],
    ...overrides,
  };
}
function deferred() {
  let resolve!: (report: WorkspaceTemplateDriftReport) => void;
  const promise = new Promise<WorkspaceTemplateDriftReport>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function Observer({ root }: { root?: string }) {
  useStartupWorkspaceDrift(root);
  return (
    <>
      <span>Main workspace usable</span>
      <GlobalErrorBanners />
    </>
  );
}
function setup(root?: string, strict = false) {
  const store = createTestStore();
  const content = (value?: string) => (
    <Provider store={store}>
      {strict ? (
        <StrictMode>
          <Observer root={value} />
        </StrictMode>
      ) : (
        <Observer root={value} />
      )}
    </Provider>
  );
  const view = render(content(root));
  return { store, view, content };
}

describe("startup workspace template observation", () => {
  beforeEach(() => {
    check.mockReset();
  });

  it.each([
    { missingRequiredFiles: ["AGENTS.md"] },
    { changedRequiredFiles: [".gitignore"] },
    { missingRequiredFiles: ["AGENTS.md"], changedRequiredFiles: [".gitignore"] },
  ])("warns once for confirmed drift under StrictMode: %o", async (drift) => {
    const pending = deferred();
    check.mockReturnValue(pending.promise);
    const { store, view, content } = setup("/ws", true);
    expect(screen.getByText("Main workspace usable")).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(report(drift)));
    expect(screen.getByText(/Workspace template differs/)).toBeInTheDocument();
    expect(store.getState().uiPrefs.notifications[0]).toMatchObject({
      type: "warning",
      autoDismissMs: 10000,
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    view.rerender(content("/ws"));
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it.each([
    report(),
    report({ workspaceRoot: "/other", missingRequiredFiles: ["AGENTS.md"] }),
    report({ checkedRequiredFileCount: 0, missingRequiredFiles: ["AGENTS.md"] }),
    report({ checkedRequiredFileCount: NaN, missingRequiredFiles: ["AGENTS.md"] }),
    report({ missingRequiredFiles: null as unknown as string[] }),
  ])("does not warn for clean or invalid reports: %o", async (result) => {
    check.mockResolvedValue(result);
    const { store } = setup("/ws");
    await act(async () => {});
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  });

  it("does not warn on rejection or absent root", async () => {
    check.mockRejectedValue(new Error("unavailable"));
    const { store, view, content } = setup();
    expect(check).not.toHaveBeenCalled();
    view.rerender(content("/ws"));
    await act(async () => {});
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  });

  it("retires pending requests across switches and unmount without checking later roots", async () => {
    const pending = deferred();
    check.mockReturnValue(pending.promise);
    const { store, view, content } = setup("/ws");
    view.rerender(content("/next"));
    view.rerender(content("/ws"));
    await act(async () => pending.resolve(report({ changedRequiredFiles: ["AGENTS.md"] })));
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
    expect(check).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("expires normally without rechecking", async () => {
    vi.useFakeTimers();
    try {
      check.mockResolvedValue(report({ changedRequiredFiles: ["AGENTS.md"] }));
      const { store } = setup("/ws");
      await act(async () => {});
      expect(store.getState().uiPrefs.notifications).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(10000);
      });
      expect(store.getState().uiPrefs.notifications).toHaveLength(0);
      expect(check).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
