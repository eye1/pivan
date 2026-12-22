import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceDriftIndicator } from "../features/preferences/ui/WorkspaceDriftIndicator";
import type { TemplateRepairFacts } from "../services/workspace";

const { check, observe } = vi.hoisted(() => ({ check: vi.fn(), observe: vi.fn() }));
vi.mock("../services/workspace", () => ({
  checkWorkspaceTemplateDrift: check,
  getWorkspaceTemplateRepairFacts: observe,
}));

const root = "/workspace";
const path = "AGENTS.md";
const facts: TemplateRepairFacts = {
  workspaceRoot: root,
  sourceAvailable: false,
  sourceCheckout: null,
  entries: [
    {
      path,
      appSha256: "a".repeat(64),
      workspaceSha256: "b".repeat(64),
      facts: {
        appContent: 1,
        workspaceContent: 2,
        sourceContent: null,
        workspaceHistory: [{ commit: "ab".repeat(20), content: 2 }],
        sourceHistory: null,
      },
    },
  ],
};

function report(workspaceRoot: string, drift = true) {
  return {
    workspaceRoot,
    checkedRequiredFileCount: 2,
    missingRequiredFiles: [],
    changedRequiredFiles: drift ? [path] : [],
  };
}

async function clickRepair() {
  fireEvent.click(await screen.findByRole("button", { name: "Repair" }));
}

describe("About template repair", () => {
  beforeEach(() => {
    check.mockReset().mockResolvedValue(report(root));
    observe.mockReset().mockResolvedValue(facts);
  });

  it("one gesture hands off fresh facts once and dismisses only on a successful launch", async () => {
    let settle!: (opened: boolean) => void;
    const launch = vi.fn(() => new Promise<boolean>((resolve) => (settle = resolve)));
    const dismiss = vi.fn();
    render(<WorkspaceDriftIndicator root={root} onRepair={launch} onRepairOpened={dismiss} />);
    await clickRepair();
    const opening = screen.getByRole("button", { name: "Opening…" });
    expect(opening).toBeDisabled();
    fireEvent.click(opening);
    await waitFor(() => expect(launch).toHaveBeenCalledExactlyOnceWith(facts));
    expect(observe).toHaveBeenCalledExactlyOnceWith(root);
    expect(dismiss).not.toHaveBeenCalled();
    await act(async () => settle(true));
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("keeps About open and allows Recheck when the ordinary session cannot open", async () => {
    const launch = vi.fn().mockResolvedValue(false);
    const dismiss = vi.fn();
    check.mockResolvedValueOnce(report(root)).mockResolvedValueOnce(report(root, false));
    render(<WorkspaceDriftIndicator root={root} onRepair={launch} onRepairOpened={dismiss} />);
    await clickRepair();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    expect(await screen.findByText("Up to date")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Repair" })).not.toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("does not launch if the workspace changes during fact gathering", async () => {
    let deliver!: (value: TemplateRepairFacts) => void;
    observe.mockReturnValue(new Promise<TemplateRepairFacts>((resolve) => (deliver = resolve)));
    check.mockResolvedValueOnce(report(root)).mockResolvedValueOnce(report("/next", false));
    const launch = vi.fn();
    const view = render(<WorkspaceDriftIndicator key={root} root={root} onRepair={launch} />);
    await clickRepair();
    view.rerender(<WorkspaceDriftIndicator key="next" root="/next" onRepair={launch} />);
    await act(async () => deliver(facts));
    expect(await screen.findByText("Up to date")).toBeVisible();
    expect(launch).not.toHaveBeenCalled();
  });
});
