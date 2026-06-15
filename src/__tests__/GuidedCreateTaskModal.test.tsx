import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GuidedCreateTaskModal } from "../components/GuidedCreateTaskModal";
import type { WorkspaceSummary } from "../types";

const workspace: WorkspaceSummary = {
  root: "/workspace",
  repos: [],
  epics: [
    {
      id: "E0007",
      slug: "repohub-gui",
      path: "/workspace/epics/E0007-repohub-gui",
      statusText: "🟡 In progress",
      tasks: [
        {
          id: "T221",
          slug: "guided-create-task-ux",
          path: "/workspace/epics/E0007-repohub-gui/T221-guided-create-task-ux",
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "🟡 In progress",
          progressText: "10%",
          progressPercent: 10,
          lock: null,
        },
      ],
    },
  ],
};

describe("GuidedCreateTaskModal", () => {
  it("captures idea and existing epic before starting Pi clarification", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    const start = screen.getByRole("button", { name: "Start Pi clarification" });
    expect(start).toBeDisabled();
    expect(screen.getByText("Pre-session contract")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Make task creation easier." },
    });
    fireEvent.click(
      screen.getByLabelText("Start a Pi clarification session with this intake contract."),
    );
    fireEvent.click(start);

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith({
      idea: "Make task creation easier.",
      target: { mode: "existing", epicId: "E0007" },
    });
    expect(screen.getByText("Awaiting answers in Pi")).toBeInTheDocument();
  });

  it("handles new epic intake as a visible handoff state", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Create a new family of tasks." },
    });
    fireEvent.click(screen.getByLabelText("New epic"));
    fireEvent.change(screen.getByLabelText("Proposed new epic name"), {
      target: { value: "Automation research" },
    });
    fireEvent.click(
      screen.getByLabelText("Start a Pi clarification session with this intake contract."),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start Pi clarification" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith({
      idea: "Create a new family of tasks.",
      target: { mode: "new", proposedEpicName: "Automation research" },
    });
    expect(screen.getByText(/New epic flow is a clarification handoff/)).toBeInTheDocument();
  });

  it("surfaces failed Pi session starts", async () => {
    const onStart = vi.fn(() => Promise.reject(new Error("Pi unavailable")));
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Make task creation easier." },
    });
    fireEvent.click(
      screen.getByLabelText("Start a Pi clarification session with this intake contract."),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start Pi clarification" }));

    expect(await screen.findByText("Pi unavailable")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });
});
