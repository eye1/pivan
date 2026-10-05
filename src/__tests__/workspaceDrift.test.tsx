import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceDriftIndicator } from "../features/preferences/ui/WorkspaceDriftIndicator";
import type { WorkspaceTemplateDriftReport } from "../shared/onboarding";

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("../services/workspace", () => ({ checkWorkspaceTemplateDrift: check }));

function report(
  root = "/ws",
  overrides: Partial<WorkspaceTemplateDriftReport> = {},
): WorkspaceTemplateDriftReport {
  return {
    workspaceRoot: root,
    checkedRequiredFileCount: 18,
    missingRequiredFiles: [],
    changedRequiredFiles: [],
    ...overrides,
  };
}
function deferred() {
  let resolve!: (value: WorkspaceTemplateDriftReport) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<WorkspaceTemplateDriftReport>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function owner(root: string | null) {
  return <WorkspaceDriftIndicator key={root ?? "none"} root={root} />;
}

describe("About-local workspace template observation", () => {
  beforeEach(() => {
    check.mockReset();
    check.mockResolvedValue(report());
  });

  it("does not check an absent workspace or label unknown as clean", () => {
    render(owner(null));
    expect(screen.getByRole("status")).toHaveTextContent("Not checked — no selected workspace");
    expect(screen.getByRole("button", { name: "Recheck" })).toBeDisabled();
    expect(check).not.toHaveBeenCalled();
  });

  it("clears old results while checking, stays compact when clean and rechecks explicitly", async () => {
    const pending = deferred();
    check.mockReturnValueOnce(pending.promise);
    render(owner("/ws"));
    expect(screen.getByRole("status")).toHaveTextContent("Checking…");
    expect(screen.getByRole("button")).toBeDisabled();
    await act(async () => pending.resolve(report()));
    expect(screen.getByRole("status")).toHaveTextContent("Up to date");
    expect(screen.queryByText("Template check details")).not.toBeInTheDocument();
    const recheck = deferred();
    check.mockReturnValueOnce(recheck.promise);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("status")).toHaveTextContent("Checking…");
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
    await act(async () => recheck.reject(new Error("read denied")));
    expect(screen.getByRole("status")).toHaveTextContent("Check unavailable");
    expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent("read denied");
  });

  it("shows bounded actionable missing/changed paths only in expandable details", async () => {
    check.mockResolvedValue(
      report("/ws", {
        missingRequiredFiles: [".agents/skills/bash-cli/SKILL.md"],
        changedRequiredFiles: Array.from({ length: 12 }, (_, i) => `.agents/changed-${i}.md`),
      }),
    );
    render(owner("/ws"));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("1 missing · 12 changed"),
    );
    const details = screen.getByText("Template check details").closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(details?.querySelectorAll("li")).toHaveLength(8);
    expect(details).toHaveTextContent("Missing: .agents/skills/bash-cli/SKILL.md");
    expect(details).toHaveTextContent("5 more owned paths differ");
    expect(details).toHaveTextContent("Read-only");
  });

  it("rejects wrong-root and empty/unknown reports instead of showing green", async () => {
    check
      .mockResolvedValueOnce(report("/other"))
      .mockResolvedValueOnce(report("/ws", { checkedRequiredFileCount: 0 }));
    render(owner("/ws"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Check unavailable"));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Check unavailable"));
  });

  it("rejects both late success and late failure after workspace switches and close/reopen", async () => {
    const old = deferred();
    const next = deferred();
    check.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const view = render(owner("/ws"));
    view.rerender(owner("/next"));
    await act(async () => old.resolve(report("/ws", { missingRequiredFiles: ["old-secret.md"] })));
    expect(screen.getByRole("status")).toHaveTextContent("Checking…");
    expect(screen.queryByText(/old-secret/)).not.toBeInTheDocument();
    await act(async () => next.resolve(report("/next")));
    expect(screen.getByRole("status")).toHaveTextContent("Up to date");
    const stale = deferred();
    check.mockReturnValueOnce(stale.promise);
    fireEvent.click(screen.getByRole("button"));
    view.unmount();
    check.mockResolvedValueOnce(report("/next"));
    render(owner("/next"));
    await act(async () => stale.reject(new Error("old failure")));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Up to date"));
    expect(screen.queryByText("old failure")).not.toBeInTheDocument();
  });

  it("discards obsolete StrictMode requests", async () => {
    const first = deferred();
    const second = deferred();
    check.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<StrictMode>{owner("/ws")}</StrictMode>);
    await act(async () => second.resolve(report()));
    await act(async () => first.reject(new Error("obsolete")));
    expect(screen.getByRole("status")).toHaveTextContent("Up to date");
  });
});
