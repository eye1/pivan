import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ManualPiSessionDialog } from "../components/ManualPiSessionDialog";
import { StartTaskConfirmationDialog } from "../features/kanban/ui/KanbanStartTaskDialog";
import {
  applyLaunchPreferences,
  createLaunchLifetime,
  launchOrdinarySession,
} from "../features/session-launch/application/index";
import { applyPiThinkingLevelForActiveModel } from "../features/session-launch/application/thinkingPreference";
import { normalizePiThinkingLevels } from "../lib/piThinkingCapabilities";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";

vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
    models: [{ provider: "fixture", id: "unknown", reasoning: true }],
  });
});
async function selectFallback() {
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Choose model override" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
  fireEvent.click(screen.getByText("fixture/unknown"));
  fireEvent.click(screen.getByRole("button", { name: "Choose thinking override" }));
  fireEvent.click(screen.getByText("high"));
}

describe("unverified preference submission and authoritative launch", () => {
  it.each(["supported", "unsupported", "timeout", "malformed"] as const)(
    "manual selection reaches ordinary launch: %s",
    async (capabilities) => {
      const effects: string[] = [];
      const warnings: string[] = [];
      const send = vi.fn(async (_sid: string, json: string) => {
        effects.push(JSON.parse(json).type);
      });
      const onStart = vi.fn(async (overrides?: PiSessionOverrides) => {
        await launchOrdinarySession(
          { sessionId: "s", sessionName: "Test", initialPrompt: "hello", resume: null },
          createLaunchLifetime(),
          {
            start: async () => 7,
            name: async () => {},
            restore: async () => {},
            configure: () =>
              applyLaunchPreferences(
                {
                  sessionId: "s",
                  overrides,
                  defaultModel: () => null,
                  defaultThinking: () => "low",
                  includeDefaultModelLabel: true,
                },
                {
                  send,
                  defaultModel: async () => {
                    throw new Error("override should win");
                  },
                  defaultThinking: async () => {
                    throw new Error("override should win even when rejected");
                  },
                  thinking: (input) =>
                    applyPiThinkingLevelForActiveModel({
                      ...input,
                      getAvailableThinkingLevels: async () => {
                        effects.push("capabilities");
                        if (capabilities === "timeout")
                          throw new Error("capability lookup timed out");
                        const raw =
                          capabilities === "supported"
                            ? ["off", "high"]
                            : capabilities === "unsupported"
                              ? ["off", "low"]
                              : [1];
                        const levels = normalizePiThinkingLevels(raw);
                        if (!levels) throw new Error("malformed actual capabilities");
                        return { levels };
                      },
                      sendRawAndWaitForResponse: send,
                    }),
                  formatError: (error) => String(error),
                },
              ),
            connected: (_id, values) => {
              warnings.push(...values);
            },
            recordInitialPrompt: () => {},
            resumeSelected: async () => {},
            sendRaw: async () => {},
            running: () => {},
            sendPrompt: async () => {
              effects.push("prompt");
            },
            failed: (error) => {
              throw error;
            },
          },
        );
      });
      renderWithProviders(<ManualPiSessionDialog onCancel={vi.fn()} onStart={onStart} />);
      await selectFallback();
      fireEvent.click(screen.getByRole("button", { name: "Start session" }));
      await waitFor(() => expect(effects).toContain("prompt"));
      expect(onStart).toHaveBeenCalledWith({
        model: { provider: "fixture", id: "unknown" },
        thinkingLevel: "high",
      });
      expect(effects).toEqual(
        capabilities === "supported"
          ? ["set_model", "capabilities", "set_thinking_level", "prompt"]
          : ["set_model", "capabilities", "prompt"],
      );
      if (capabilities === "supported") expect(warnings).toEqual([]);
      else expect(warnings.join()).toMatch(/Pi thinking override high .*using Pi default/);
    },
  );

  it("Kanban submits the same preference without changing saved HITL gates", async () => {
    const onStart = vi.fn();
    renderWithProviders(
      <StartTaskConfirmationDialog
        task={makeTaskSummary({
          kanban: makeKanbanMetadata({ hitlGates: { qaManualSmoke: false, reviewPr: true } }),
        })}
        saving={false}
        error={null}
        onCancel={vi.fn()}
        onStart={onStart}
      />,
    );
    await selectFallback();
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(screen.getByText(/Saved approvals:/).parentElement).toHaveTextContent(
      "Review/PR approval before merge",
    );
    expect(onStart.mock.calls[0][0]).toBeUndefined();
    expect(onStart.mock.calls[0][1]).toEqual({
      model: { provider: "fixture", id: "unknown" },
      thinkingLevel: "high",
    });
  });
});
