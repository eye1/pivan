import { act, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { makeProjectFileTab, renderWithProviders } from "./test-utils";

const runtime = vi.hoisted(() => {
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { pending, finish, requested: vi.fn() };
});

vi.mock("../features/editor/ui/monacoEditorRuntime", async () => {
  runtime.requested();
  await runtime.pending;
  return {
    default: ({ defaultValue }: { defaultValue?: string }) => (
      <textarea aria-label="Source editor" defaultValue={defaultValue} />
    ),
  };
});

it("renders Markdown preview without loading Monaco and only opens the editor after the runtime loads", async () => {
  const tab = makeProjectFileTab();
  const { rerender } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />);

  expect(screen.getByRole("heading", { name: "Hello" })).toBeVisible();
  expect(runtime.requested).not.toHaveBeenCalled();

  rerender(<TabEditorPane tab={tab} markdownMode="source" />);

  await waitFor(() => expect(runtime.requested).toHaveBeenCalledOnce());
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  expect(screen.queryByRole("textbox", { name: "Source editor" })).not.toBeInTheDocument();

  await act(async () => runtime.finish());
  expect(await screen.findByRole("textbox", { name: "Source editor" })).toHaveValue(tab.content);
});
