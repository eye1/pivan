import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkspaceSelectionDiagnosticsPanel } from "../features/onboarding/ui/WorkspaceSelectionDiagnosticsPanel";
import { formatWorkspaceSelectionDiagnostics } from "../features/onboarding/domain/workspaceSelectionDiagnostics";
import type { WorkspaceSelectionDiagnostics } from "../types/workspaceSelectionDiagnostics";

const diagnostics: WorkspaceSelectionDiagnostics = {
  firstAttempt: {
    statePath: "/isolated home/Library/Application Support/com.pivan.app/workspace.json",
    outcome: "readError",
    detail: "Permission denied (os error 13)",
    osError: 13,
    workspaceRoot: null,
    workspaceValid: null,
    legacyRecovery: null,
  },
  latestAttempt: {
    statePath: "/isolated home/Library/Application Support/com.pivan.app/workspace.json",
    outcome: "read",
    detail: null,
    osError: null,
    workspaceRoot: "/workspace A",
    workspaceValid: false,
    legacyRecovery: null,
  },
};

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

describe("workspace selection diagnostics", () => {
  it("shows and copies the exact path/error while preserving first failure after a later read", async () => {
    render(<WorkspaceSelectionDiagnosticsPanel diagnostics={diagnostics} />);
    const text = formatWorkspaceSelectionDiagnostics(diagnostics);
    expect(text).toContain("First read: Cannot read state file");
    expect(text).toContain("Latest read: Selected path read successfully");
    expect(text).toContain("Workspace markers: not valid or inaccessible");
    expect(screen.getByText(/Permission denied/, { selector: "pre" })).toBeTruthy();
    expect(screen.getByText(/isolated home/, { selector: "pre" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy workspace diagnostics" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(text));
    expect(await screen.findByText("Copied workspace diagnostics")).toBeTruthy();
  });

  it("offers selectable text if clipboard access is denied", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("denied"));
    render(<WorkspaceSelectionDiagnosticsPanel diagnostics={diagnostics} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy workspace diagnostics" }));
    expect(await screen.findByText(/Copy failed — select and copy/)).toBeTruthy();
  });

  it("does not invent an error when no persisted-state read is captured", () => {
    const { container } = render(<WorkspaceSelectionDiagnosticsPanel diagnostics={undefined} />);
    expect(container.textContent).toBe("");
    expect(formatWorkspaceSelectionDiagnostics(undefined)).toContain(
      "no persisted-state read captured",
    );
  });
});
