import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceDriftIndicator } from "../features/preferences/ui/WorkspaceDriftIndicator";
import type { TemplateRepairEntry, TemplateRepairPreview } from "../services/workspace";

const { check, preview, confirm } = vi.hoisted(() => ({
  check: vi.fn(),
  preview: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  checkWorkspaceTemplateDrift: check,
  previewWorkspaceTemplateRepair: preview,
  confirmWorkspaceTemplateRepair: confirm,
}));

const root = "/workspace";
const path = "AGENTS.md";
const id = "review-id";
const base = {
  checkout: "/repos/pivan",
  origin: "https://github.com/operators/pivan",
  commit: "ab".repeat(20),
  path: `src-tauri/workspace-scaffold/${path}`,
};

function report(workspaceRoot: string, drift = true) {
  return {
    workspaceRoot,
    checkedRequiredFileCount: 2,
    missingRequiredFiles: [],
    changedRequiredFiles: drift ? [path] : [],
  };
}

function reviewed(overrides: Partial<TemplateRepairEntry> = {}): TemplateRepairPreview {
  return {
    id,
    workspaceRoot: root,
    entries: [
      {
        path,
        missing: false,
        direction: "unclear",
        reason: "Local source setting is off.",
        patchBase: null,
        ...overrides,
      },
    ],
  };
}

async function openRepair() {
  fireEvent.click(await screen.findByRole("button", { name: "Repair" }));
}

describe("About template repair", () => {
  beforeEach(() => {
    check.mockReset().mockResolvedValue(report(root));
    preview.mockReset().mockResolvedValue(reviewed());
    confirm.mockReset();
  });

  it("keeps recovery an explicit choice when the direction is unknown and rechecks after confirmation", async () => {
    check.mockResolvedValueOnce(report(root)).mockResolvedValueOnce(report(root, false));
    confirm.mockResolvedValue({ effect: "restore", path, backup: ".reviewed.backup", error: null });
    render(<WorkspaceDriftIndicator root={root} />);
    await openRepair();
    expect(await screen.findByText(/Direction unclear/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Review patch/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Template repair" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: `Review restore: ${path}` }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel repair" }));
    expect(screen.getByRole("button", { name: "Repair" })).toHaveFocus();
    expect(confirm).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(1);
    await openRepair();
    fireEvent.click(await screen.findByRole("button", { name: `Review restore: ${path}` }));
    fireEvent.click(screen.getByRole("button", { name: "Restore from app template" }));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(root, id, path, "restore");
    expect(await screen.findByText("Up to date")).toBeVisible();
    expect(screen.getByText(".reviewed.backup")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Repair" })).not.toBeInTheDocument();
  });

  it("shows the fork and base before confirming a patch and keeps drift visible afterwards", async () => {
    preview.mockResolvedValue(
      reviewed({ direction: "patch", patchBase: base, reason: "Committed workspace change." }),
    );
    confirm.mockResolvedValue({ effect: "patch", patch: "synthetic patch bytes", base });
    render(<WorkspaceDriftIndicator root={root} />);
    await openRepair();
    fireEvent.click(await screen.findByRole("button", { name: `Review patch: ${path}` }));
    expect(screen.getByText(base.origin)).toBeVisible();
    expect(screen.getByText(base.commit)).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Prepare scaffold patch" }));
    expect(await screen.findByRole("textbox", { name: "Scaffold patch" })).toHaveValue(
      "synthetic patch bytes",
    );
    expect(confirm).toHaveBeenCalledExactlyOnceWith(root, id, path, "patch");
    expect(screen.getByText("0 missing · 1 changed")).toBeVisible();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("retires an old preview on workspace switch and never offers Repair for unavailable checks", async () => {
    let deliver!: (value: TemplateRepairPreview) => void;
    preview.mockReturnValue(
      new Promise<TemplateRepairPreview>((resolve) => {
        deliver = resolve;
      }),
    );
    check.mockResolvedValueOnce(report(root)).mockRejectedValueOnce(new Error("unavailable"));
    const view = render(<WorkspaceDriftIndicator key={root} root={root} />);
    await openRepair();
    view.rerender(<WorkspaceDriftIndicator key="next" root="/next" />);
    await act(async () => deliver(reviewed({ direction: "patch", patchBase: base })));
    expect(await screen.findByText("Check unavailable")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Repair" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Review patch/)).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });
});
