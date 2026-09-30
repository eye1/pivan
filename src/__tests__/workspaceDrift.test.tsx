import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceDriftCheck } from "../features/preferences/hooks/useWorkspaceDriftCheck";
import { WorkspaceDriftBanner } from "../features/preferences/ui/WorkspaceDriftBanner";
import { WorkspaceDriftDetails } from "../features/preferences/ui/WorkspaceDriftDetails";
import { selectWorkspaceDrift } from "../features/preferences/state/workspaceDriftSelectors";
import { recheckWorkspaceDrift } from "../features/preferences/state/workspaceDriftThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { checkWorkspaceTemplateDrift } from "../services/workspace";
import type { PrerequisiteCheckResult } from "../shared/onboarding";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

vi.mock("../services/workspace", () => ({ checkWorkspaceTemplateDrift: vi.fn() }));
const check = vi.mocked(checkWorkspaceTemplateDrift);
const clean: PrerequisiteCheckResult = {
  id: "workspace-template",
  title: "Workspace template drift",
  severity: "warning",
  status: "passed",
  explanation: "Files match; workspace extras are informational.",
  command: null,
  outputSummary: "1 extra ignored",
  remediationCommand: null,
  docsUrl: null,
  retryable: true,
};
const drift: PrerequisiteCheckResult = {
  ...clean,
  status: "warning",
  explanation: "Missing and changed required files",
  outputSummary: "missing: AGENTS.md; changed: .agents/skills/rh-task/SKILL.md",
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function Lifetime() {
  useWorkspaceDriftCheck();
  return <WorkspaceDriftBanner />;
}
function selectedStore(root: string | null = "/saved") {
  const store = createTestStore();
  if (root) store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));
  return store;
}

beforeEach(() => {
  check.mockReset();
});

describe("selected workspace drift lifetime", () => {
  it("keeps a healthy result with extras compact without truncating the diagnostic projection", async () => {
    const richClean = {
      ...clean,
      outputSummary: "checked 18 files; 1 extra ignored: local.md",
      docsUrl: "https://example.com/template",
    };
    check.mockResolvedValue(richClean);
    const store = selectedStore();
    renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store },
    );
    await screen.findByText("Template-owned files match");
    const section = screen.getByRole("region", { name: "Current workspace template" });
    expect(section.querySelectorAll("p")).toHaveLength(1);
    expect(section.querySelector(".workspace-drift-heading [role=status]")).toHaveTextContent(
      "Template-owned files match",
    );
    expect(section).not.toHaveTextContent("/saved");
    expect(section).not.toHaveTextContent("Checked at:");
    expect(section).not.toHaveTextContent("Read-only");
    expect(section).not.toHaveTextContent(richClean.explanation);
    expect(section).not.toHaveTextContent(richClean.outputSummary);
    expect(section).not.toHaveTextContent(richClean.docsUrl);
    expect(screen.queryByRole("status", { name: "Workspace template warning" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recheck" })).toBeEnabled();
    const projected = selectWorkspaceDrift(store.getState());
    expect(projected.summary).toContain("Selected root: /saved");
    expect(projected.summary).toContain(`Checked at: ${projected.checkedAt}`);
    expect(projected.summary).toContain(richClean.explanation);
    expect(projected.summary).toContain(richClean.outputSummary);
    expect(projected.summary).toContain(`Docs: ${richClean.docsUrl}`);
  });

  it.each(["warning", "failed"] as const)("retains actionable %s details", async (status) => {
    check.mockResolvedValue({
      ...drift,
      status,
      remediationCommand: "Review scaffold files",
      docsUrl: "https://example.com/template",
    });
    renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store: selectedStore() },
    );
    await screen.findByText("Workspace template drift detected");
    expect(screen.getByText(drift.explanation)).toBeTruthy();
    expect(screen.getByText(drift.outputSummary!)).toBeTruthy();
    expect(screen.getByText("Guidance: Review scaffold files")).toBeTruthy();
    expect(screen.getByText("Docs: https://example.com/template")).toBeTruthy();
    expect(screen.getByText("/saved")).toBeTruthy();
    expect(screen.getByText(/^Checked at:/)).toBeTruthy();
    expect(screen.queryByText("Template-owned files match")).toBeNull();
  });

  it("shows an unchecked result truthfully without starting a dialog-owned check", () => {
    renderWithProviders(<WorkspaceDriftDetails />, { store: selectedStore() });
    expect(screen.getByRole("status")).toHaveTextContent("Workspace template not checked");
    expect(screen.getByRole("button", { name: "Recheck" })).toBeDisabled();
    expect(check).not.toHaveBeenCalled();
  });

  it("checks a saved root without a wizard; dialogs only consume and Recheck clears all surfaces", async () => {
    const first = deferred<PrerequisiteCheckResult>();
    check.mockReturnValueOnce(first.promise).mockResolvedValue(clean);
    const store = selectedStore();
    const view = renderWithProviders(<Lifetime />, { store });
    expect(check).toHaveBeenCalledExactlyOnceWith("/saved");
    view.rerender(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
    );
    expect(screen.getByText("Checking workspace template…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recheck" })).toBeDisabled();
    await act(async () => first.resolve(drift));
    expect(screen.getByRole("status", { name: "Workspace template warning" })).toBeTruthy();
    expect(screen.getByText(/missing: AGENTS/)).toBeTruthy();
    act(() => store.dispatch(workspaceLoaded({ root: "/saved", epics: [], repos: [] })));
    expect(check).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    expect(screen.getByText("Checking workspace template…")).toBeTruthy();
    expect(screen.queryByText(drift.explanation)).toBeNull();
    expect(screen.queryByText(drift.outputSummary!)).toBeNull();
    await waitFor(() => expect(screen.getByText("Template-owned files match")).toBeTruthy());
    expect(screen.queryByRole("status", { name: "Workspace template warning" })).toBeNull();
    expect(check).toHaveBeenCalledTimes(2);
    view.rerender(<Lifetime />);
    view.rerender(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
    );
    expect(screen.getByText("Template-owned files match")).toBeTruthy();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("does not check a null root; hydration starts it and root removal immediately hides the result", async () => {
    check.mockResolvedValue(drift);
    const store = selectedStore(null);
    renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store },
    );
    expect(check).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Unavailable — select a workspace");
    expect(screen.getByRole("button", { name: "Recheck" })).toBeDisabled();
    act(() => store.dispatch(workspaceLoaded({ root: "/later", epics: [], repos: [] })));
    await waitFor(() => expect(selectWorkspaceDrift(store.getState()).warning).toBe(true));
    // Selected-root removal is represented by the workspace reducer's initial state in selector tests.
    const state = store.getState();
    expect(
      selectWorkspaceDrift({ ...state, workspace: { ...state.workspace, summary: null } }).warning,
    ).toBe(false);
  });

  it.each(["success", "failure"])("ignores late A %s after switching to B", async (outcome) => {
    const a = deferred<PrerequisiteCheckResult>();
    const b = deferred<PrerequisiteCheckResult>();
    check.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const store = selectedStore("/A");
    renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store },
    );
    act(() => store.dispatch(workspaceLoaded({ root: "/B", epics: [], repos: [] })));
    await act(async () => b.resolve(clean));
    await act(async () =>
      outcome === "success" ? a.resolve(drift) : a.reject(new Error("stale A")),
    );
    expect(selectWorkspaceDrift(store.getState())).toMatchObject({
      root: "/B",
      warning: false,
      status: "ready",
      error: null,
    });
    expect(screen.queryByText(/stale A/)).toBeNull();
  });

  it("coalesces manual requests and exposes failure/missing-result without claiming clean", async () => {
    const first = deferred<PrerequisiteCheckResult>();
    check
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ...clean, id: "wrong" })
      .mockResolvedValueOnce(clean);
    const store = selectedStore();
    renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store },
    );
    await act(async () => {
      await store.dispatch(recheckWorkspaceDrift());
      await store.dispatch(recheckWorkspaceDrift());
    });
    expect(check).toHaveBeenCalledTimes(1);
    await act(async () => first.reject(new Error("fixture unavailable")));
    expect(screen.getByRole("alert")).toHaveTextContent("fixture unavailable");
    expect(screen.queryByText("Template-owned files match")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("result unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await waitFor(() => expect(screen.getByText("Template-owned files match")).toBeTruthy());
  });

  it("invalidates disposed requests and admits a fresh StrictMode lifetime", async () => {
    const old = deferred<PrerequisiteCheckResult>();
    const active = deferred<PrerequisiteCheckResult>();
    check.mockReturnValueOnce(old.promise).mockReturnValueOnce(active.promise);
    const store = selectedStore();
    const view = renderWithProviders(
      <>
        <Lifetime />
        <WorkspaceDriftDetails />
      </>,
      { store, reactStrictMode: true },
    );
    expect(check).toHaveBeenCalledTimes(2);
    await act(async () => old.resolve(drift));
    expect(selectWorkspaceDrift(store.getState()).status).toBe("checking");
    await act(async () => active.resolve(clean));
    expect(selectWorkspaceDrift(store.getState()).status).toBe("ready");
    const late = deferred<PrerequisiteCheckResult>();
    check.mockReturnValueOnce(late.promise);
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    view.unmount();
    await act(async () => late.resolve(drift));
    expect(store.getState().workspaceDrift.status).toBe("unchecked");
    expect(selectWorkspaceDrift(store.getState()).warning).toBe(false);
  });
});
