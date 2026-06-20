import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuidedCreateTaskModal } from "../components/GuidedCreateTaskModal";
import type { WorkspaceSummary } from "../types";

const piRpcGetAvailableModelsSnapshotMock = vi.hoisted(() => vi.fn());
const piRpcGetSettingsSnapshotMock = vi.hoisted(() => vi.fn());

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: piRpcGetAvailableModelsSnapshotMock,
  piRpcGetSettingsSnapshot: piRpcGetSettingsSnapshotMock,
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  piRpcGetAvailableModelsSnapshotMock.mockResolvedValue({ models: [] });
  piRpcGetSettingsSnapshotMock.mockResolvedValue({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  });
});

function taskTypeOptions() {
  return (screen.getByLabelText("Task type") as HTMLSelectElement).options;
}

describe("GuidedCreateTaskModal", () => {
  it("captures idea and existing epic, starts Pi clarification, and closes", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    const onCancel = vi.fn();
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={onCancel} onStart={onStart} />);

    const start = screen.getByRole("button", { name: "Proceed" });
    expect(start).toBeDisabled();
    expect(screen.queryByText("Pre-session contract")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Start a Pi clarification session with this intake contract."),
    ).not.toBeInTheDocument();
    expect(Array.from(taskTypeOptions()).map((option) => option.textContent)).toEqual([
      "General task (no template)",
      "friction scan",
      "increase test coverage",
      "improve code abstraction/refactoring",
      "improve documentation",
    ]);
    expect(screen.getByText(/standard guided task flow/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Task type"), {
      target: { value: "increase-test-coverage" },
    });
    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Make task creation easier." },
    });
    fireEvent.click(start);

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Make task creation easier.",
        category: "increase-test-coverage",
        frictionLookbackSessions: undefined,
        target: { mode: "existing", epicId: "E0007" },
      },
      undefined,
    );
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("keeps the generic create-any-ticket flow available", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Add a small UX polish task." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Add a small UX polish task.",
        category: "general",
        frictionLookbackSessions: undefined,
        target: { mode: "existing", epicId: "E0007" },
      },
      undefined,
    );
  });

  it("handles new epic intake with concise handoff copy", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Task type"), {
      target: { value: "improve-code-abstraction-refactoring" },
    });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Create a new family of tasks." },
    });
    fireEvent.click(screen.getByLabelText("New epic"));
    fireEvent.change(screen.getByLabelText("Proposed new epic name"), {
      target: { value: "Automation research" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Create a new family of tasks.",
        category: "improve-code-abstraction-refactoring",
        frictionLookbackSessions: undefined,
        target: { mode: "new", proposedEpicName: "Automation research" },
      },
      undefined,
    );
    expect(screen.getByText(/New epic requests start as clarification/)).toBeInTheDocument();
  });

  it("shows documentation template help without adding extra modal fields", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Task type"), {
      target: { value: "improve-documentation" },
    });
    expect(screen.getByText(/compact docs improvements/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Recent Pi session lookback")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Find docs drift after recent Create task changes." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Find docs drift after recent Create task changes.",
        category: "improve-documentation",
        frictionLookbackSessions: undefined,
        target: { mode: "existing", epicId: "E0007" },
      },
      undefined,
    );
  });

  it("shows friction lookback only for friction scans", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    expect(screen.queryByLabelText("Recent Pi session lookback")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Task type"), {
      target: { value: "friction-scan" },
    });
    expect(screen.getByLabelText("Recent Pi session lookback")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Recent Pi session lookback"), {
      target: { value: "20" },
    });
    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Find process friction worth ticketing." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Find process friction worth ticketing.",
        category: "friction-scan",
        frictionLookbackSessions: 20,
        target: { mode: "existing", epicId: "E0007" },
      },
      undefined,
    );
  });

  it("surfaces failed Pi session starts without closing", async () => {
    const onStart = vi.fn(() => Promise.reject(new Error("Pi unavailable")));
    const onCancel = vi.fn();
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={onCancel} onStart={onStart} />);

    fireEvent.change(screen.getByLabelText("Task type"), {
      target: { value: "increase-test-coverage" },
    });
    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Make task creation easier." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    expect(await screen.findByText("Pi unavailable")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("closes with Escape while editing fields or starting Pi clarification", async () => {
    const onStart = vi.fn(() => new Promise<void>(() => undefined));
    const onCancel = vi.fn();
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={onCancel} onStart={onStart} />);

    const idea = screen.getByLabelText("Rough idea");
    idea.focus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(idea, { target: { value: "Make task creation easier." } });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Starting…" })).toBeTruthy());
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("keeps the Thinking picker on its explicit control and clears selected overrides", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    await waitFor(() => expect(screen.getByText(/No override is selected/)).toBeInTheDocument());
    const overrides = screen.getByRole("group", { name: "Optional Pi session overrides" });
    const thinkingButton = within(overrides).getByRole("button", {
      name: "Choose thinking override",
    });
    expect(thinkingButton).toHaveTextContent("Use Pi default/configured thinking");

    fireEvent.click(within(overrides).getByText("Thinking"));
    fireEvent.click(
      within(overrides).getByText("Applied only to this session before its initial prompt."),
    );
    fireEvent.click(overrides);
    expect(screen.queryByRole("dialog", { name: "Choose Create task thinking" })).toBeNull();

    fireEvent.click(thinkingButton);
    const picker = screen.getByRole("dialog", { name: "Choose Create task thinking" });
    fireEvent.click(within(picker).getByText("high"));
    expect(thinkingButton).toHaveTextContent("high");
    fireEvent.click(within(overrides).getByRole("button", { name: "Clear" }));
    expect(thinkingButton).toHaveTextContent("Use Pi default/configured thinking");

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Proceed after clearing the thinking override." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ category: "general" }),
      undefined,
    );
  });

  it("passes selected model and thinking overrides to onStart", async () => {
    piRpcGetAvailableModelsSnapshotMock.mockResolvedValue({
      models: [{ provider: "openai", id: "gpt-5" }],
    });
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose model override" })).not.toBeDisabled(),
    );

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Clarify with a stronger model." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    const picker = screen.getByRole("dialog", { name: "Choose Create task model" });
    fireEvent.click(within(picker).getByText("openai/gpt-5"));
    fireEvent.click(screen.getByRole("button", { name: "Choose thinking override" }));
    const thinkingPicker = screen.getByRole("dialog", { name: "Choose Create task thinking" });
    fireEvent.click(within(thinkingPicker).getByText("high"));
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      {
        idea: "Clarify with a stronger model.",
        category: "general",
        frictionLookbackSessions: undefined,
        target: { mode: "existing", epicId: "E0007" },
      },
      { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" },
    );
  });

  it("defaults to no override and stays startable when model/settings choices cannot load", async () => {
    piRpcGetAvailableModelsSnapshotMock.mockRejectedValue(new Error("pi unavailable"));
    piRpcGetSettingsSnapshotMock.mockRejectedValue(new Error("settings missing"));
    const onStart = vi.fn(() => Promise.resolve());
    render(<GuidedCreateTaskModal workspace={workspace} onCancel={vi.fn()} onStart={onStart} />);

    await waitFor(() => expect(screen.getByText(/Model choices unavailable/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Choose model override" })).toBeDisabled();
    const thinkingButton = screen.getByRole("button", { name: "Choose thinking override" });
    expect(thinkingButton).not.toBeDisabled();
    // Safe-default thinking levels still render through the picker.
    fireEvent.click(thinkingButton);
    const thinkingPicker = await screen.findByRole("dialog", {
      name: "Choose Create task thinking",
    });
    expect(within(thinkingPicker).getByText("xhigh")).toBeInTheDocument();
    fireEvent.click(within(thinkingPicker).getByRole("button", { name: "Cancel" }));

    fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "E0007" } });
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Proceed with defaults." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ category: "general" }),
      undefined,
    );
  });
});
