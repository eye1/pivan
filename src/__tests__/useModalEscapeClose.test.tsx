import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";

function Harness({ onClose, enabled = true }: { onClose: () => void; enabled?: boolean }) {
  useModalEscapeClose(onClose, enabled);
  return <input aria-label="Focused input" />;
}

describe("useModalEscapeClose", () => {
  it("closes on Escape even when focus is inside a form control", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);

    const input = document.querySelector("input")!;
    input.focus();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores non-Escape keys and disabled listeners", () => {
    const onClose = vi.fn();
    const { rerender } = render(<Harness onClose={onClose} enabled={false} />);

    fireEvent.keyDown(window, { key: "Escape" });
    rerender(<Harness onClose={onClose} enabled />);
    fireEvent.keyDown(window, { key: "Enter" });

    expect(onClose).not.toHaveBeenCalled();
  });
});
