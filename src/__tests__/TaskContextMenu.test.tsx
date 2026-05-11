import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { TaskContextMenu } from "../components/TaskContextMenu";

// ---------------------------------------------------------------------------
// TaskContextMenu
// ---------------------------------------------------------------------------

describe("TaskContextMenu", () => {
  it("renders at given coordinates", () => {
    const { container } = render(
      <TaskContextMenu
        x={100}
        y={200}
        command="/rh-task 48 in epic 7"
        onCopy={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const menu = container.querySelector(".task-context-menu") as HTMLElement;
    expect(menu).toBeDefined();
    expect(menu.style.position).toBe("fixed");
    expect(menu.style.left).toBe("100px");
    expect(menu.style.top).toBe("200px");
  });

  it("shows command text", () => {
    const { container } = render(
      <TaskContextMenu
        x={0}
        y={0}
        command="/rh-task 48 in epic 7"
        onCopy={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector(".task-context-menu-cmd")?.textContent).toBe("/rh-task 48 in epic 7");
  });

  it("calls onCopy then onClose on button click", () => {
    const onCopy = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <TaskContextMenu
        x={0}
        y={0}
        command="/rh-task 48 in epic 7"
        onCopy={onCopy}
        onClose={onClose}
      />,
    );
    const btn = container.querySelector(".task-context-menu-item");
    (btn as HTMLElement)!.click();
    expect(onCopy).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on outside mousedown", () => {
    const onClose = vi.fn();
    render(
      <TaskContextMenu
        x={0}
        y={0}
        command="test"
        onCopy={vi.fn()}
        onClose={onClose}
      />,
    );
    // Click outside the menu
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onClose).toHaveBeenCalled();
  });
});
