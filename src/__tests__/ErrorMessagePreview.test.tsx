import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorMessagePreview } from "../components/ErrorMessagePreview";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("rendered error overflow", () => {
  it("remeasures width changes and message replacement, then disconnects its observer", () => {
    let height = 28;
    let resize: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(28);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    const open = vi.fn();
    const { rerender, unmount } = render(
      <ErrorMessagePreview message="one or two lines" className="message" onViewDetails={open} />,
    );
    expect(screen.queryByRole("button", { name: "View details" })).toBeNull();
    height = 70;
    act(() => resize());
    const trigger = screen.getByRole("button", { name: "View details" });
    fireEvent.click(trigger);
    expect(open).toHaveBeenCalledWith("one or two lines", trigger);
    height = 28;
    act(() => resize());
    expect(screen.queryByRole("button")).toBeNull();
    height = 100;
    rerender(
      <ErrorMessagePreview message="new diagnostic" className="message" onViewDetails={open} />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(open).toHaveBeenLastCalledWith("new diagnostic", expect.any(HTMLButtonElement));
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it.each(["", "short", "one\ntwo", " \n Ω🙂 <script> & \n\t", "/" + "path".repeat(100)])(
    "preserves exact source content: %s",
    (message) => {
      const { container } = render(
        <ErrorMessagePreview message={message} className="message" onViewDetails={vi.fn()} />,
      );
      expect(container.querySelector(".message")?.textContent).toBe(message);
      expect(container.querySelector("script")).toBeNull();
    },
  );

  it("uses window resize when ResizeObserver is unavailable and releases the listener", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    let height = 28;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(28);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(
      <ErrorMessagePreview message="diagnostic" className="message" onViewDetails={vi.fn()} />,
    );
    height = 80;
    fireEvent(window, new Event("resize"));
    expect(screen.getByRole("button", { name: "View details" })).toBeTruthy();
    unmount();
    expect(remove).toHaveBeenCalledWith("resize", expect.any(Function));
  });
});
