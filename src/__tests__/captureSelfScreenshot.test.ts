import html2canvas from "html2canvas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureSelfScreenshot } from "../lib/captureSelfScreenshot";
import { captureCompatibleColor } from "../lib/captureColor";
import { writeSelfScreenshot } from "../services/devBridgeEvents";

vi.mock("html2canvas", () => ({ default: vi.fn() }));
vi.mock("../services/devBridgeEvents", () => ({ writeSelfScreenshot: vi.fn() }));

describe("capture color compatibility", () => {
  it.each([
    ["color(srgb 0.34 0.34 0.34)", "rgba(86.7, 86.7, 86.7, 1)"],
    ["color(srgb 1 0.5 0 / 0.25)", "rgba(255, 127.5, 0, 0.25)"],
    ["color(srgb 100% 50% 0% / 25%)", "rgba(255, 127.5, 0, 0.25)"],
    ["color(srgb 1e-1 .2 +.3 / 0)", "rgba(25.5, 51, 76.5, 0)"],
  ])("preserves sRGB channels and alpha: %s", (input, expected) => {
    expect(captureCompatibleColor(input)).toBe(expected);
  });

  it.each([
    ["oklab(0.34 0 0)", 55.820959, 1],
    ["oklab(34% -0 +0 / 25%)", 55.820959, 0.25],
    ["oklab(0 0 0)", 0, 1],
    ["oklab(1 0 0 / 0)", 255, 0],
    ["oklab(.1 0 0)", 3.2946, 1],
  ] as const)("preserves neutral WebKit Oklab as sRGB: %s", (input, channel, alpha) => {
    const converted = captureCompatibleColor(input);
    const values = converted.match(/[\d.]+/g)!.map(Number);
    expect(converted.startsWith("rgba(")).toBe(true);
    for (const value of values.slice(0, 3)) expect(value).toBeCloseTo(channel, 2);
    expect(values[3]).toBe(alpha);
  });

  it.each([
    "oklab(.34 .1 0)",
    "oklab(.34 0 -.1)",
    "oklab(1.1 0 0)",
    "oklab(-.1 0 0)",
    "oklab(.34 0 0 / 2)",
    "oklab(none 0 0)",
    "rgb(12, 34, 56)",
    "rgba(12, 34, 56, 0.5)",
    "transparent",
    "#ffffff",
    "color(display-p3 1 0 0)",
    "color(srgb-linear 0.3 0.3 0.3)",
    "color(srgb 1.2 0 0)",
    "color(srgb -0.1 0 0)",
    "color(srgb 0 0 0 / 2)",
    "color(srgb 1e999 0 0)",
    "color(srgb none 0 0)",
    "color(srgb 1, 0, 0)",
    "linear-gradient(color(srgb 1 0 0), blue)",
  ])("leaves ordinary or unsupported values unchanged: %s", (value) => {
    expect(captureCompatibleColor(value)).toBe(value);
  });
});

describe("capture-self rendering boundary", () => {
  const png = "data:image/png;base64,dGVzdA==";
  const result = { ok: true, pngSignatureOk: true };
  let frame: HTMLIFrameElement;
  let clonedTarget: HTMLElement;
  let renderError: Error | undefined;
  const toDataURL = vi.fn(() => png);

  beforeEach(() => {
    vi.clearAllMocks();
    renderError = undefined;
    document.body.innerHTML = `<section id="footer"><input disabled style="color:color(srgb 0.34 0.34 0.34);border-top-color:color(srgb 0.34 0.34 0.34)"><button id="focus">Cancel</button><span style="background-color:color(srgb 1 0.5 0 / 0.25)">Alpha</span><b style="color:rgb(12, 34, 56)">RGB</b></section><iframe id="other-capture"></iframe>`;
    document.getElementById("focus")!.focus();
    vi.mocked(writeSelfScreenshot).mockResolvedValue(result);
    vi.mocked(html2canvas).mockImplementation(async (target, options) => {
      frame = document.createElement("iframe");
      document.body.append(frame);
      const clone = frame.contentDocument!;
      clonedTarget = target.cloneNode(true) as HTMLElement;
      clone.body.append(clonedTarget);
      await options?.onclone?.(clone, clonedTarget);
      if (renderError) throw renderError;
      return { toDataURL } as unknown as HTMLCanvasElement;
    });
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("normalizes only the capture clone and preserves target, focus, disabled state and transport", async () => {
    const before = document.body.innerHTML;
    const focus = document.activeElement;
    expect(await captureSelfScreenshot("/task/out.png", "#footer")).toBe(result);
    const input = clonedTarget.querySelector("input")!;
    expect(input.disabled).toBe(true);
    expect(input.style.color).toBe("rgb(87, 87, 87)");
    expect(input.style.borderTopColor).toBe("rgb(87, 87, 87)");
    expect(clonedTarget.querySelector("span")!.style.backgroundColor).toBe(
      "rgba(255, 128, 0, 0.25)",
    );
    expect(clonedTarget.querySelector("b")!.getAttribute("style")).toBe("color:rgb(12, 34, 56)");
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(focus);
    expect(frame.isConnected).toBe(false);
    expect(document.getElementById("other-capture")).not.toBeNull();
    expect(toDataURL).toHaveBeenCalledWith("image/png");
    expect(writeSelfScreenshot).toHaveBeenCalledExactlyOnceWith("/task/out.png", png);
    expect(html2canvas).toHaveBeenCalledWith(
      document.getElementById("footer"),
      expect.objectContaining({
        logging: false,
        useCORS: true,
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
      }),
    );
  });

  it("normalizes disabled Oklab controls only in the clone without changing live semantics", async () => {
    const input = document.querySelector("input")!;
    input.style.color = "oklab(0.34 0 0)";
    input.style.borderTopColor = "oklab(0.34 0 0)";
    const before = document.body.innerHTML;
    await captureSelfScreenshot("out.png", "#footer");
    expect(clonedTarget.querySelector("input")!.disabled).toBe(true);
    expect(clonedTarget.querySelector("input")!.style.color).toBe("rgb(56, 56, 56)");
    expect(clonedTarget.querySelector("input")!.style.borderTopColor).toBe("rgb(56, 56, 56)");
    expect(document.body.innerHTML).toBe(before);
  });

  it("captures the body by default and normalizes its background override", async () => {
    document.body.style.backgroundColor = "color(srgb 0.2 0.4 0.6 / 0.5)";
    await captureSelfScreenshot("out.png");
    expect(html2canvas).toHaveBeenCalledWith(
      document.body,
      expect.objectContaining({
        backgroundColor: "rgba(51, 102, 153, 0.5)",
      }),
    );
    document.body.removeAttribute("style");
  });

  it("leaves the scale to the display for ordinary capture and sets it only when asked (T1897)", async () => {
    await captureSelfScreenshot("out.png", "#footer");
    expect(vi.mocked(html2canvas).mock.calls[0][1]).not.toHaveProperty("scale");
    await captureSelfScreenshot("out.png", "#footer", {});
    expect(vi.mocked(html2canvas).mock.calls[1][1]).not.toHaveProperty("scale");
    await captureSelfScreenshot("out.png", "#footer", { scale: 2 });
    expect(vi.mocked(html2canvas).mock.calls[2][1]).toEqual(expect.objectContaining({ scale: 2 }));
  });

  it("propagates genuine rendering errors without writing PNG and cleans only its clone", async () => {
    renderError = new Error('unsupported color function "lab"');
    const before = document.body.innerHTML;
    const focus = document.activeElement;
    await expect(captureSelfScreenshot("out.png", "#footer")).rejects.toBe(renderError);
    expect(writeSelfScreenshot).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(focus);
    expect(frame.isConnected).toBe(false);
  });

  it("preserves writer rejection and still removes the capture frame", async () => {
    const error = new Error("invalid output path or PNG");
    vi.mocked(writeSelfScreenshot).mockRejectedValueOnce(error);
    await expect(captureSelfScreenshot("invalid", "#footer")).rejects.toBe(error);
    expect(writeSelfScreenshot).toHaveBeenCalledTimes(1);
    expect(frame.isConnected).toBe(false);
  });

  it.each(["#missing", "["])(
    "rejects missing/invalid selectors before rendering: %s",
    async (selector) => {
      await expect(captureSelfScreenshot("out.png", selector)).rejects.toThrow();
      expect(html2canvas).not.toHaveBeenCalled();
      expect(writeSelfScreenshot).not.toHaveBeenCalled();
    },
  );
});
