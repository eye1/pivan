import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleDevBridgeSmoke } from "../app/devBridgeSmoke";
import { getAboutInfo } from "../services/about";
import type { DevBridgeResult } from "../services/devBridgeEvents";
import type { AppDispatch, RootState } from "../store/store";

vi.mock("../services/about", () => ({ getAboutInfo: vi.fn() }));

const workspace = "/scratch/reply-copy-fixture";
const payload = "**Fixture**\n\n```sh\n  echo 'a'\n```\n";
const request = {
  type: "reply-copy-smoke",
  expectedInstance: "reply-copy",
  expectedWorkspace: workspace,
  surface: "session",
  target: "message",
  expectedText: payload,
} as const;
const context = {
  store: { getState: () => ({ workspace: { summary: { root: workspace } } }) as RootState },
  dispatch: vi.fn() as unknown as AppDispatch,
};
const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function fixtureButton(surface: "session" | "ai", label: "Copy message" | "Copy code") {
  const panel = document.createElement("section");
  panel.className = `task-cockpit-tab-panel tab-${surface}`;
  const button = document.createElement("button");
  button.className = "pi-reply-copy-button";
  button.setAttribute("aria-label", label);
  vi.spyOn(button, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  panel.append(button);
  document.querySelector(".task-cockpit-pane")!.append(panel);
  return button;
}

beforeEach(() => {
  vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", "1");
  vi.stubEnv("VITE_PIVAN_DEMO", "0");
  vi.mocked(getAboutInfo).mockResolvedValue({
    buildMode: "development",
    devInstanceId: "reply-copy",
    workspaceRoot: workspace,
  } as Awaited<ReturnType<typeof getAboutInfo>>);
  document.body.innerHTML = '<div class="task-cockpit-pane"></div>';
});

afterEach(() => {
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("fixture reply Copy probe", () => {
  it("checks exact Markdown and code in the named panel, without exposing captured text", async () => {
    Reflect.deleteProperty(navigator, "clipboard");
    const session = fixtureButton("session", "Copy message");
    const debug = fixtureButton("ai", "Copy code");
    const code = "  echo 'a'";
    session.addEventListener("click", () => void navigator.clipboard.writeText(payload));
    debug.addEventListener("click", () => void navigator.clipboard.writeText(code));

    const result = { ok: true, synthetic: true, writeCount: 1 };
    expect(await handleDevBridgeSmoke(request, context)).toEqual(result);
    expect(
      await handleDevBridgeSmoke(
        { ...request, surface: "debug", target: "code", expectedText: code },
        context,
      ),
    ).toEqual(result);
    expect(Object.getOwnPropertyDescriptor(navigator, "clipboard")).toBeUndefined();
  });

  it("restores a preexisting override after a mismatch without calling it", async () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    fixtureButton("session", "Copy message").addEventListener(
      "click",
      () => void navigator.clipboard.writeText(payload.trimEnd()),
    );
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({
      ok: false,
      writeCount: 1,
    });
    expect(Object.getOwnPropertyDescriptor(navigator, "clipboard")).toEqual(descriptor);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("refuses an ordinary launch, a wrong instance or fixture, and a missing target before click", async () => {
    const click = vi.spyOn(fixtureButton("session", "Copy message"), "click");
    vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", "");
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({ ok: false });
    vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", "1");
    for (const override of [
      { expectedInstance: "foreign" },
      { expectedWorkspace: "/scratch/other" },
      { index: 1 },
    ]) {
      expect(await handleDevBridgeSmoke({ ...request, ...override }, context)).toMatchObject({
        ok: false,
      });
    }
    expect(click).not.toHaveBeenCalled();
  });

  it("rejects disabled targets and restores the original descriptor on success", async () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const button = fixtureButton("session", "Copy message");
    button.addEventListener("click", () => void navigator.clipboard.writeText(payload));
    button.disabled = true;
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({ ok: false });
    button.disabled = false;
    button.setAttribute("aria-disabled", "true");
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({ ok: false });
    button.removeAttribute("aria-disabled");
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({ ok: true });
    expect(Object.getOwnPropertyDescriptor(navigator, "clipboard")).toEqual(descriptor);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("refuses a second capture while the first owns the override", async () => {
    const first = fixtureButton("session", "Copy message");
    const second = fixtureButton("session", "Copy message");
    const click = vi.spyOn(second, "click");
    let overlapping: Promise<DevBridgeResult> | undefined;
    first.addEventListener("click", () => {
      overlapping = handleDevBridgeSmoke({ ...request, index: 1 }, context);
      void navigator.clipboard.writeText(payload);
    });
    expect(await handleDevBridgeSmoke(request, context)).toMatchObject({ ok: true });
    expect(await overlapping).toMatchObject({ ok: false });
    expect(click).not.toHaveBeenCalled();
  });
});
