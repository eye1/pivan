import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { listEpicAssistantTemplates } from "../features/session-launch/adapters/epicAssistantTemplates";
import { listEpicTaskTemplates } from "../features/session-launch/adapters/epicTaskTemplates";
import type { AssistantTemplateCatalog } from "../features/session-launch/domain/epicAssistantTemplates";
import {
  installScrollIntoViewMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";

vi.mock("../features/session-launch/adapters/epicAssistantTemplates", () => ({
  listEpicAssistantTemplates: vi.fn(),
}));
vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn().mockResolvedValue({ templates: [], diagnostics: [] }),
}));

const workspace = makeWorkspaceSummary({
  root: "/workspace",
  epics: [
    makeEpicSummary({ id: "E0005", slug: "fixture" }),
    makeEpicSummary({ id: "E0006", slug: "other" }),
  ],
});
const custom = {
  id: "assistant:E0005:coordinator",
  epicId: "E0005",
  workspaceRoot: workspace.root,
  name: "Coordinator",
  description: "Local guidance, not the bundled template.",
  relativePath: "epics/E0005-fixture/assistant-templates/coordinator.md",
  guidance: "Review the epic.",
} as const;
const empty: AssistantTemplateCatalog = { templates: [], diagnostics: [] };
const start = () => screen.getByRole("button", { name: "Start epic assistant" });
const picker = () => screen.getByRole("combobox", { name: "Template" });
function chooseEpic(name: string) {
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name }));
}
function showAssistant(onStart = vi.fn()) {
  renderWithProviders(
    <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={() => undefined} />,
  );
  fireEvent.click(screen.getByRole("radio", { name: /^Epic assistant/ }));
  chooseEpic("E0005 — fixture");
  return onStart;
}

beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(listEpicAssistantTemplates).mockReset().mockResolvedValue(empty);
  vi.mocked(listEpicTaskTemplates).mockClear();
});

describe("epic assistant template choice", () => {
  it("defaults to Coordinator, distinct from a same-name local template", async () => {
    vi.mocked(listEpicAssistantTemplates).mockImplementation(async (_root, id) =>
      id === "E0005"
        ? {
            templates: [custom],
            diagnostics: [
              {
                relativePath: "epics/E0005-fixture/assistant-templates/bad.md",
                message: "Missing name metadata",
              },
            ],
          }
        : empty,
    );
    const onStart = showAssistant();
    const diagnostics = await screen.findByRole("list", { name: "Assistant template diagnostics" });
    expect(diagnostics).toHaveTextContent("assistant-templates/bad.md: Missing name metadata");
    expect(picker()).toHaveValue("builtin:coordinator");
    expect(
      within(picker())
        .getAllByRole("option")
        .map((option) => option.getAttribute("value")),
    ).toEqual(["builtin:coordinator", "builtin:improvement-coordinator", custom.id]);
    const name = screen.getByRole("textbox", { name: "Name (optional)" });
    fireEvent.change(name, { target: { value: "Weekly coordination" } });
    fireEvent.change(picker(), { target: { value: custom.id } });
    expect(picker()).toHaveAccessibleDescription(custom.description);
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(start());
    expect(name).toBeDisabled();
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mode: "epic-assistant",
        assistantTemplate: custom,
        sessionName: "Weekly coordination",
      }),
    );
    expect(listEpicAssistantTemplates).toHaveBeenCalledWith(workspace.root, "E0005");
    expect(listEpicTaskTemplates).not.toHaveBeenCalledWith(workspace.root, "E0005");
  });

  it.each(["builtin:improvement-coordinator", custom.id])(
    "starts Coordinator with No epic yet after picking %s",
    async (priorTemplate) => {
      vi.mocked(listEpicAssistantTemplates).mockImplementation(async (_root, id) =>
        id === "E0005" ? { templates: [custom], diagnostics: [] } : empty,
      );
      const onStart = showAssistant();
      await within(picker()).findByTitle(custom.description);
      fireEvent.change(picker(), { target: { value: priorTemplate } });
      if (priorTemplate === custom.id) {
        chooseEpic("E0006 — other");
        expect(start()).toBeDisabled();
      }
      chooseEpic("No epic yet");
      expect(screen.queryByRole("combobox", { name: "Template" })).not.toBeInTheDocument();
      fireEvent.click(start());
      expect(onStart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          mode: "epic-assistant",
          epic: undefined,
          assistantTemplate: "builtin:coordinator",
        }),
      );
    },
  );

  it("blocks a stale selection through loading and failure until the operator explicitly picks again", async () => {
    let reject!: (error: Error) => void;
    const unavailable = new Promise<AssistantTemplateCatalog>((_, fail) => {
      reject = fail;
    });
    vi.mocked(listEpicAssistantTemplates).mockImplementation(async (_root, id) =>
      id === "E0005" ? { templates: [custom], diagnostics: [] } : unavailable,
    );
    const onStart = showAssistant();
    await within(picker()).findByTitle(custom.description);
    fireEvent.change(picker(), { target: { value: custom.id } });
    chooseEpic("E0006 — other");
    expect(screen.getByText("Loading epic assistant templates…")).toBeVisible();
    expect(start()).toBeDisabled();
    await act(async () => reject(new Error("Permission denied")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied");
    fireEvent.click(start());
    expect(onStart).not.toHaveBeenCalled();
    const improvement = within(picker()).getByRole("option", { name: "Improvement coordinator" });
    fireEvent.change(picker(), { target: { value: improvement.getAttribute("value") } });
    expect(picker()).toHaveAccessibleDescription(improvement.title);
    fireEvent.click(start());
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mode: "epic-assistant",
        assistantTemplate: "builtin:improvement-coordinator",
        epic: expect.objectContaining({ id: "E0006" }),
      }),
    );
  });
});
