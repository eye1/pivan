import { act, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { expect, it, vi } from "vitest";
import { GlobalErrorBanners } from "../components/GlobalErrorBanners";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";

const native = vi.hoisted(() => ({
  isFullscreen: vi.fn<() => Promise<boolean>>(),
  onResized: vi.fn<(handler: () => void) => Promise<() => void>>(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));

it("updates the populated stack for fullscreen and windowed resize events", async () => {
  const unlisten = vi.fn();
  const resize = () => native.onResized.mock.calls[0][0]();
  native.isFullscreen.mockResolvedValue(true);
  native.onResized.mockResolvedValue(unlisten);
  const store = createTestStore();
  store.dispatch(workspaceErrorSet("Read the warning"));
  const { container, unmount } = render(
    <Provider store={store}>
      <GlobalErrorBanners />
    </Provider>,
  );
  const stack = container.querySelector(".global-error-banners");
  await waitFor(() => expect(stack?.getAttribute("data-fullscreen")).toBe("true"));
  native.isFullscreen.mockResolvedValue(false);
  await act(async () => resize());
  expect(stack?.getAttribute("data-fullscreen")).toBe("false");
  native.isFullscreen.mockResolvedValue(true);
  await act(async () => resize());
  expect(stack?.getAttribute("data-fullscreen")).toBe("true");
  unmount();
  expect(unlisten).toHaveBeenCalledOnce();
});
