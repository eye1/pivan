import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ModelPickerModal } from "../features/session-interaction/ui/PiModelPickerModal";
import { readRecentTaskModels } from "../services/workspace";
import { installScrollIntoViewMock } from "./test-utils";

vi.mock("../services/workspace", () => ({ readRecentTaskModels: vi.fn() }));

const readRecent = vi.mocked(readRecentTaskModels);
const direct = { provider: "anthropic", id: "same", authMethod: "api-key" as const };
const subscription = { provider: "claude-code", id: "same" };
const unused = { provider: "google", id: "same" };
const ambiguous = { provider: "custom/path", id: "model" };
const models = [direct, subscription, unused, ambiguous];
const refs = ["anthropic/same", "claude-code/same", "custom/path/model", "fixture/removed"];

beforeEach(() => {
  installScrollIntoViewMock();
  readRecent.mockReset();
});

it("opens on All and toggles exact recent choices without losing grouping or text filtering", async () => {
  readRecent.mockResolvedValue({ refs, complete: true });
  const props = { models, onClose: vi.fn(), onRefresh: vi.fn() };
  const { unmount } = render(<ModelPickerModal {...props} />);
  const recent = screen.getByRole("button", { name: "Recent", pressed: false });
  expect(screen.getByRole("button", { name: "Refresh choices" })).toBeEnabled();
  expect(screen.getAllByRole("option")).toHaveLength(4);
  expect(readRecent).not.toHaveBeenCalled();

  fireEvent.click(recent);
  expect(recent).toHaveAttribute("aria-pressed", "true");
  const rows = await screen.findAllByRole("option");
  expect(rows).toHaveLength(2);
  const group = screen.getByRole("group", { name: "Subscription" });
  expect(rows[0]).toBe(within(group).getByRole("option"));
  expect(rows[1]).toHaveTextContent("anthropic/same");

  const filter = screen.getByRole("textbox", { name: "Filter Select Model" });
  fireEvent.change(filter, { target: { value: "google" } });
  expect(screen.getByText('No matches for "google"')).toBeVisible();
  fireEvent.click(recent);
  expect(recent).toHaveAttribute("aria-pressed", "false");
  expect(filter).toHaveValue("google");
  expect(screen.getByRole("option")).toHaveTextContent("google/same");

  fireEvent.click(recent);
  expect(readRecent).toHaveBeenCalledTimes(2);
  unmount();
  render(<ModelPickerModal {...props} />);
  expect(screen.getByRole("button", { name: "Recent", pressed: false })).toBeEnabled();
  expect(screen.getAllByRole("option")).toHaveLength(4);
});

it("keeps keyboard selection on the same recent model when another group arrives", async () => {
  readRecent.mockResolvedValue({ refs, complete: true });
  const onSelectModel = vi.fn();
  const props = { onClose: vi.fn(), onSelectModel };
  const { rerender } = render(<ModelPickerModal {...props} models={[direct, unused]} loading />);
  fireEvent.click(screen.getByRole("button", { name: "Recent" }));
  const row = await screen.findByRole("option", { name: /anthropic\/same/ });
  const input = screen.getByRole("textbox", { name: "Filter Select Model" });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(row).toHaveFocus();

  rerender(<ModelPickerModal {...props} models={models} />);
  expect(screen.getAllByRole("option")[0]).toHaveTextContent("claude-code/same");
  expect(row).toHaveFocus();
  expect(row).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(row, { key: "Enter" });
  expect(onSelectModel).toHaveBeenCalledExactlyOnceWith(direct);
});

it.each([
  { result: { refs: [], complete: true }, message: /No models were used on tasks/ },
  { result: { refs: ["fixture/removed"], complete: true }, message: /No available models match/ },
  { result: null, message: /Recent models are unavailable/ },
  { result: { refs: [], complete: false }, message: /No confirmed recent models/ },
])(
  "distinguishes empty, unmatched, unavailable and incomplete results: $message",
  async ({ result, message }) => {
    readRecent.mockResolvedValue(result);
    render(<ModelPickerModal models={models} onClose={vi.fn()} />);
    const recent = screen.getByRole("button", { name: "Recent" });
    fireEvent.click(recent);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    fireEvent.click(recent);
    expect(screen.getAllByRole("option")).toHaveLength(4);
  },
);

it("re-reads after a failed query, preserving confirmed matches with an incomplete notice", async () => {
  readRecent.mockRejectedValueOnce(new Error("fixture unavailable"));
  readRecent.mockResolvedValueOnce({ refs: ["anthropic/same"], complete: false });
  render(<ModelPickerModal models={models} onClose={vi.fn()} />);
  const recent = screen.getByRole("button", { name: "Recent" });
  fireEvent.click(recent);
  expect(await screen.findByText(/Recent models are unavailable/)).toBeVisible();
  fireEvent.click(recent);
  fireEvent.click(recent);
  expect(await screen.findByRole("option")).toHaveTextContent("anthropic/same");
  expect(screen.getByText(/Recent models may be incomplete/)).toBeVisible();
});

it("ignores a late result from an earlier toggle", async () => {
  type Result = Awaited<ReturnType<typeof readRecentTaskModels>>;
  let resolveFirst!: (result: Result) => void;
  readRecent.mockReturnValueOnce(
    new Promise<Result>((resolve) => {
      resolveFirst = resolve;
    }),
  );
  readRecent.mockResolvedValueOnce({ refs: ["claude-code/same"], complete: true });
  render(<ModelPickerModal models={models} onClose={vi.fn()} />);
  const recent = screen.getByRole("button", { name: "Recent" });
  fireEvent.click(recent);
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  fireEvent.click(recent);
  fireEvent.click(recent);
  expect(await screen.findByRole("option")).toHaveTextContent("claude-code/same");
  await act(async () => resolveFirst({ refs: ["anthropic/same"], complete: true }));
  expect(screen.getByRole("option")).toHaveTextContent("claude-code/same");
});
