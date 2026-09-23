import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useFileSearchAutoFocus } from "../features/workspace/hooks/useFileSearchAutoFocus";

describe("useFileSearchAutoFocus", () => {
  it("focuses the search input only when the file search panel becomes visible", () => {
    const focus = vi.fn();
    const ref = { current: { focus } as unknown as HTMLInputElement };

    const { rerender } = renderHook(({ visible }) => useFileSearchAutoFocus(visible, ref), {
      initialProps: { visible: false },
    });

    expect(focus).not.toHaveBeenCalled();

    rerender({ visible: true });
    expect(focus).toHaveBeenCalledOnce();

    rerender({ visible: false });
    expect(focus).toHaveBeenCalledOnce();
  });

  it("is a no-op when visible without an input ref", () => {
    expect(() => renderHook(() => useFileSearchAutoFocus(true, { current: null }))).not.toThrow();
  });
});
