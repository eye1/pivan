import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

const diffEditorMock = vi.fn((props: unknown) => props);

vi.mock("@monaco-editor/react", () => ({
  DiffEditor: (props: unknown) => {
    diffEditorMock(props);
    return null;
  },
}));

// Re-import after mocking so the mocked DiffEditor is captured.
import { EditDiffViewer } from "../components/PiEditDiffViewer";

describe("EditDiffViewer", () => {
  it("configures sticky wheel-capture behavior and prevents scroll beyond the last line", () => {
    render(
      <EditDiffViewer
        filePath="src/example.ts"
        input={{ edits: [{ oldText: "old", newText: "new" }] }}
      />,
    );

    expect(diffEditorMock).toHaveBeenCalled();
    const props = diffEditorMock.mock.calls[0]?.[0] as unknown as {
      options?: { scrollbar?: Record<string, unknown>; scrollBeyondLastLine?: boolean };
    };
    expect(typeof (props as { onMount?: unknown }).onMount).toBe("function");
    expect(props.options?.scrollBeyondLastLine).toBe(false);
    expect(props.options?.scrollbar).toMatchObject({ handleMouseWheel: false });
  });
});
