import { describe, expect, it, vi } from "vitest";
import {
  launchManualSession,
  launchRepairSession,
} from "../features/session-launch/application/editorSessionLaunch";

const COORDINATOR_TEMPLATE_ID = "builtin:coordinator";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const epic = { id: "E0001" };
const intake = { idea: "Investigate restore" };
const overrides = { model: { provider: "fixture", id: "planner" }, thinkingLevel: "off" };
const resumeSession = { id: "saved", path: "/history/saved.jsonl", label: "Saved", timestamp: "" };

function manual() {
  const canLand = () => true;
  const ports = {
    startCreateTask: vi.fn(async (): Promise<void> => undefined),
    isResumeOpen: vi.fn(() => false),
    captureFocus: vi.fn(() => canLand),
    buildEpicPrompt: vi.fn(async () => "Epic prompt"),
    close: vi.fn(),
    startOrdinary: vi.fn(),
    startEpic: vi.fn(),
  };
  return {
    ports,
    canLand,
    start: (input: Parameters<typeof launchManualSession>[0]) => launchManualSession(input, ports),
  };
}

describe("manual editor launch", () => {
  it("hands Create both override sets and waits for intake launch before closing", async () => {
    const { ports, start } = manual();
    const launch = deferred<void>();
    ports.startCreateTask.mockImplementation(() => launch.promise);
    const pending = start({
      mode: "create-task",
      sessionName: "Unrelated draft",
      guidedCreateTaskIntake: intake,
      overrides,
    });
    expect(ports.startCreateTask).toHaveBeenCalledExactlyOnceWith(intake, overrides);
    expect(ports.close).not.toHaveBeenCalled();
    launch.resolve();
    await pending;
    expect(ports.close).toHaveBeenCalledOnce();
    expect(ports.captureFocus).not.toHaveBeenCalled();
    expect(ports.startOrdinary).not.toHaveBeenCalled();
  });

  it("keeps Create open on missing intake or launch failure", async () => {
    const { ports, start } = manual();
    await expect(start({ mode: "create-task" })).rejects.toThrow("Create task intake is missing.");
    expect(ports.startCreateTask).not.toHaveBeenCalled();
    const error = new Error("intake refused");
    ports.startCreateTask.mockRejectedValueOnce(error);
    await expect(start({ mode: "create-task", guidedCreateTaskIntake: intake })).rejects.toBe(
      error,
    );
    expect(ports.close).not.toHaveBeenCalled();
  });

  it("requires a chosen, not-yet-open Resume file and closes before starting without overrides", async () => {
    const { ports, start } = manual();
    await expect(
      start({ mode: "resume", resumeSession: { ...resumeSession, path: " " } }),
    ).rejects.toThrow("Choose a session to resume.");
    expect(ports.isResumeOpen).not.toHaveBeenCalled();
    ports.isResumeOpen.mockReturnValueOnce(true);
    await expect(start({ mode: "resume", resumeSession })).rejects.toThrow(
      "This session is already open. Choose another session to resume.",
    );
    expect(ports.close).not.toHaveBeenCalled();
    expect(ports.startOrdinary).not.toHaveBeenCalled();
    await start({ mode: "resume", resumeSession, overrides, sessionName: "Unrelated draft" });
    expect(ports.startOrdinary).toHaveBeenCalledExactlyOnceWith({ resumeSession });
    expect(ports.close).toHaveBeenCalledBefore(ports.startOrdinary);
    expect(ports.captureFocus).not.toHaveBeenCalled();
  });

  it("captures landing before starting Epic prompt work, closes after it and forwards the Epic launch", async () => {
    const { ports, start, canLand } = manual();
    const prompt = deferred<string>();
    ports.buildEpicPrompt.mockReturnValue(prompt.promise);
    const pending = start({
      mode: "epic-assistant",
      epic,
      overrides,
      assistantTemplate: COORDINATOR_TEMPLATE_ID,
    });
    expect(ports.buildEpicPrompt).toHaveBeenCalledExactlyOnceWith(epic, COORDINATOR_TEMPLATE_ID);
    expect(ports.captureFocus).toHaveBeenCalledBefore(ports.buildEpicPrompt);
    expect(ports.close).not.toHaveBeenCalled();
    prompt.resolve("Start this epic assistant.");
    await pending;
    expect(ports.startEpic).toHaveBeenCalledExactlyOnceWith(epic, {
      overrides,
      canLand,
      label: "Epic assistant",
      sessionName: "Epic assistant",
      initialPrompt: "Start this epic assistant.",
    });
    expect(ports.close).toHaveBeenCalledBefore(ports.startEpic);
  });

  it.each([
    { sessionName: "  Release prep  ", expected: "Release prep" },
    { sessionName: "", expected: "Epic assistant" },
    { sessionName: " \t ", expected: "Epic assistant" },
  ])(
    "uses the authored or default name for Epic assistant: $sessionName",
    async ({ sessionName, expected }) => {
      const { ports, start } = manual();
      await start({
        mode: "epic-assistant",
        epic,
        sessionName,
        assistantTemplate: COORDINATOR_TEMPLATE_ID,
      });
      expect(ports.startEpic).toHaveBeenCalledExactlyOnceWith(
        epic,
        expect.objectContaining({ label: expected, sessionName: expected }),
      );
    },
  );

  it("names an Epic assistant launched with a template without changing its prompt or target", async () => {
    const { ports, start } = manual();
    await start({
      mode: "epic-assistant",
      epic,
      assistantTemplate: COORDINATOR_TEMPLATE_ID,
      sessionName: "  Weekly coordination  ",
    });
    expect(ports.buildEpicPrompt).toHaveBeenCalledExactlyOnceWith(epic, COORDINATOR_TEMPLATE_ID);
    expect(ports.startEpic).toHaveBeenCalledExactlyOnceWith(
      epic,
      expect.objectContaining({
        label: "Weekly coordination",
        sessionName: "Weekly coordination",
        initialPrompt: "Epic prompt",
      }),
    );
  });

  it.each([
    { sessionName: "  Release prep  ", expected: "Release prep" },
    { sessionName: "", expected: undefined },
    { sessionName: " \t ", expected: undefined },
  ])(
    "uses the authored name or lets Plain session default: $sessionName",
    async ({ sessionName, expected }) => {
      const { ports, start, canLand } = manual();
      await start({ mode: "plain", sessionName });
      expect(ports.startOrdinary).toHaveBeenCalledExactlyOnceWith({
        canLand,
        sessionName: expected,
      });
      expect(ports.buildEpicPrompt).not.toHaveBeenCalled();
    },
  );

  it("keeps the Epic dialog open when its selected template fails to load", async () => {
    const { ports, start } = manual();
    const error = new Error("Unable to load bundled Coordinator");
    ports.buildEpicPrompt.mockRejectedValueOnce(error);
    await expect(
      start({ mode: "epic-assistant", epic, assistantTemplate: COORDINATOR_TEMPLATE_ID }),
    ).rejects.toBe(error);
    expect(ports.buildEpicPrompt).toHaveBeenCalledExactlyOnceWith(epic, COORDINATOR_TEMPLATE_ID);
    expect(ports.close).not.toHaveBeenCalled();
    expect(ports.startEpic).not.toHaveBeenCalled();
    expect(ports.startOrdinary).not.toHaveBeenCalled();
  });

  it("starts an epic assistant without an epic as an epic assistant, not a plain session", async () => {
    const { ports, start, canLand } = manual();
    await start({ mode: "epic-assistant", overrides, assistantTemplate: COORDINATOR_TEMPLATE_ID });
    expect(ports.buildEpicPrompt).toHaveBeenCalledExactlyOnceWith(
      undefined,
      COORDINATOR_TEMPLATE_ID,
    );
    expect(ports.startEpic).toHaveBeenCalledExactlyOnceWith(undefined, {
      overrides,
      canLand,
      label: "Epic assistant",
      sessionName: "Epic assistant",
      initialPrompt: "Epic prompt",
    });
    expect(ports.startOrdinary).not.toHaveBeenCalled();
  });
});

describe.each(["Harness sync repair", "Local Check repair"])("%s prelaunch", (label) => {
  function repair() {
    const lifetime = { generation: 1, mounted: true, workspaceRoot: "/workspace" };
    const ports = {
      readLifetime: vi.fn(() => lifetime),
      currentWorkspace: vi.fn(() => "/workspace"),
      buildPrompt: vi.fn(async () => "Repair this workspace."),
      close: vi.fn(),
      start: vi.fn(),
    };
    return {
      ports,
      lifetime,
      start: (choices?: typeof overrides) =>
        launchRepairSession({ label, workspaceRoot: "/workspace", overrides: choices }, ports),
    };
  }

  it.each([undefined, overrides])(
    "closes then starts with the confirmed choices %j",
    async (choices) => {
      const { ports, start } = repair();
      await start(choices);
      expect(ports.readLifetime).toHaveBeenCalledBefore(ports.buildPrompt);
      expect(ports.buildPrompt).toHaveBeenCalledBefore(ports.close);
      expect(ports.close).toHaveBeenCalledBefore(ports.start);
      expect(ports.start).toHaveBeenCalledExactlyOnceWith({
        overrides: choices,
        label,
        sessionName: label,
        initialPrompt: "Repair this workspace.",
        defaultGroup: "repairCleanup",
      });
    },
  );

  it("preserves Error identity and normalizes non-Error prompt failures without closing or starting", async () => {
    const { ports, start } = repair();
    const error = new Error("prompt unavailable");
    ports.buildPrompt.mockRejectedValueOnce(error).mockRejectedValueOnce("not a template");
    await expect(start()).rejects.toBe(error);
    await expect(start()).rejects.toThrow("not a template");
    expect(ports.close).not.toHaveBeenCalled();
    expect(ports.start).not.toHaveBeenCalled();
  });

  it.each(["cancel/reopen", "unmount", "dialog scope", "selected workspace"])(
    "rejects obsolete prompt work after %s",
    async (change) => {
      const { ports, lifetime, start } = repair();
      const prompt = deferred<string>();
      ports.buildPrompt.mockReturnValue(prompt.promise);
      const pending = start();
      if (change === "cancel/reopen") lifetime.generation += 1;
      if (change === "unmount") lifetime.mounted = false;
      if (change === "dialog scope") lifetime.workspaceRoot = "/other";
      if (change === "selected workspace") ports.currentWorkspace.mockReturnValue("/other");
      prompt.resolve("late prompt");
      if (change === "cancel/reopen" || change === "unmount")
        await expect(pending).resolves.toBeUndefined();
      else
        await expect(pending).rejects.toThrow(
          "The repair workspace changed. Cancel and open repair again.",
        );
      expect(ports.close).not.toHaveBeenCalled();
      expect(ports.start).not.toHaveBeenCalled();
    },
  );
});
