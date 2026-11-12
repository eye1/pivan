import { createRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ModelPickerModal } from "../features/session-interaction/ui/PiModelPickerModal";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
} from "../features/session-interaction/ui/PiSessionOverridesFieldset";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
const direct = { provider: "anthropic", id: "claude-same", authMethod: "oauth" as const };
const subscription = { provider: "claude-code", id: "claude-same" };
beforeEach(() => {
  installScrollIntoViewMock();
  modelChoices.invalidate();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockReset();
});
it("distinguishes cached refresh and retained results after failure", () => {
  const props = { models: [direct], onClose: vi.fn(), cached: true };
  const { rerender } = render(<ModelPickerModal {...props} loading />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Refreshing choices… Showing previous results.",
  );
  rerender(<ModelPickerModal {...props} warning="Synthetic refresh failure" />);
  expect(screen.getByRole("status")).toHaveTextContent("Previous choices retained.");
  expect(screen.getByRole("option")).toHaveTextContent("anthropic/claude-same");
});

it("groups known routes truthfully, retaining technical identity and unknown authentication", () => {
  render(
    <ModelPickerModal
      models={[
        direct,
        subscription,
        { provider: "custom", id: "ambient" },
        { provider: "key", id: "configured", authMethod: "api-key" },
      ]}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByRole("group", { name: "Subscription" })).toHaveTextContent(
    "Claude Code · Experimental",
  );
  expect(screen.getByRole("group", { name: /OAuth/ })).toHaveTextContent(
    "Anthropic · Direct · OAuth",
  );
  expect(screen.getByRole("group", { name: /authentication unknown/ })).toHaveTextContent(
    "custom/ambient",
  );
  expect(screen.getByRole("group", { name: "API key / other credentials" })).toHaveTextContent(
    "key/configured",
  );
  expect(screen.getAllByRole("option")).toHaveLength(4);
  fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
    target: { value: "anthropic/claude" },
  });
  expect(screen.getAllByRole("option")).toHaveLength(1);
});
it("preserves highlighted identity, filter and focus across incremental grouped insertion", async () => {
  const selected = vi.fn();
  const props = { onClose: vi.fn(), onSelectModel: selected };
  const { rerender } = render(<ModelPickerModal {...props} models={[subscription]} loading />);
  const input = screen.getByPlaceholderText("Filter models...");
  fireEvent.change(input, { target: { value: "claude" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  const option = screen.getByRole("option");
  expect(option).toHaveFocus();
  rerender(<ModelPickerModal {...props} models={[direct, subscription]} />);
  expect(input).toHaveValue("claude");
  expect(screen.getByRole("option", { name: /Claude Code/ })).toHaveFocus();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  expect(screen.getByRole("option", { name: /Claude Code/ })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Enter" });
  expect(selected).toHaveBeenCalledWith(subscription);
});
it("keeps focus when authentication projection moves a row between groups, and recovers when it disappears", () => {
  const props = { onClose: vi.fn() };
  const { rerender } = render(<ModelPickerModal {...props} models={[direct]} />);
  fireEvent.keyDown(screen.getByPlaceholderText("Filter models..."), { key: "ArrowDown" });
  rerender(<ModelPickerModal {...props} models={[{ ...direct, authMethod: "unknown" }]} />);
  expect(screen.getByRole("option")).toHaveFocus();
  rerender(<ModelPickerModal {...props} models={[]} />);
  expect(screen.getByPlaceholderText("Filter models...")).toHaveFocus();
});

it("prepares before picker use, keeps defaults usable while held, and retains a vanished explicit choice", async () => {
  let resolve!: (value: { models: (typeof direct)[] }) => void;
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockImplementation((request) =>
    request?.cancel
      ? Promise.resolve({ models: [] })
      : new Promise((done) => {
          resolve = done;
        }),
  );
  const ref = createRef<PiSessionOverridesFieldsetHandle>();
  renderWithProviders(
    <>
      <PiSessionOverridesFieldset ref={ref} />
      <PiSessionOverridesFieldset legend="Implementation" />
    </>,
  );
  expect(piRpcGetAvailableModelsSnapshot).toHaveBeenCalledTimes(1);
  expect(ref.current?.buildOverrides()).toBeUndefined();
  fireEvent.click(screen.getAllByRole("button", { name: "Choose model override" })[0]);
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByText("Preparing model choices…")).toBeVisible();
  await act(async () => resolve({ models: [direct] }));
  fireEvent.click(screen.getByText("anthropic/claude-same"));
  expect(ref.current?.buildOverrides()?.model).toEqual({
    provider: direct.provider,
    id: direct.id,
  });
  act(() => modelChoices.refresh());
  await act(async () => resolve({ models: [] }));
  await waitFor(() => expect(screen.getByText(/Selected model is unverified/)).toBeVisible());
  expect(ref.current?.buildOverrides()?.model).toEqual({
    provider: direct.provider,
    id: direct.id,
  });
  expect(screen.getAllByRole("button", { name: "Choose model override" })[1]).toHaveTextContent(
    "Use Pi default",
  );
});
