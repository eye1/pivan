import html2canvas from "html2canvas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureScreenshot } from "../lib/captureSelfScreenshot";
import { captureCompatibleColor } from "../lib/captureColor";
import { captureNativeScreenshot, writeSelfScreenshot } from "../services/devBridgeEvents";

vi.mock("html2canvas", () => ({ default: vi.fn() }));
vi.mock("../services/devBridgeEvents", () => ({
  writeSelfScreenshot: vi.fn(),
  captureNativeScreenshot: vi.fn(),
}));

const captureSelfScreenshot = (
  outputPath: string,
  selector?: string,
  options?: { scale?: number },
) => captureScreenshot(outputPath, selector, { defaultMethod: "self-dom", ...options });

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

describe("native capture selection", () => {
  const native = vi.mocked(captureNativeScreenshot);
  const result = { captureMethod: "native-webkit", width: 40, height: 60 };
  const options = { defaultMethod: "self-dom", method: "native" } as const;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DEV", true);
    native.mockResolvedValue(result);
    document.body.innerHTML = '<div id="card"></div>';
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    document.body.innerHTML = "";
  });

  it("uses the displayed viewport scale and passes a selector rect for an opt-in crop", async () => {
    vi.spyOn(document.querySelector("#card")!, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10.5, 15, 20, 30),
    );
    await expect(captureScreenshot("out.png", "#card", options)).resolves.toBe(result);
    expect(native).toHaveBeenCalledExactlyOnceWith("out.png", {
      scale: window.devicePixelRatio,
      rect: { x: 10.5, y: 15, width: 20, height: 30 },
    });
    expect(html2canvas).not.toHaveBeenCalled();
  });

  it.each([
    [new DOMRect(-1, 0, 20, 30), "outside the viewport"],
    [new DOMRect(window.innerWidth - 10, 0, 20, 30), "outside the viewport"],
    [new DOMRect(0, window.innerHeight - 10, 20, 30), "outside the viewport"],
    [new DOMRect(0, 0, 0, 20), "zero area"],
  ])("refuses an invalid rect before native dispatch: %o", async (rect, reason) => {
    vi.spyOn(document.querySelector("#card")!, "getBoundingClientRect").mockReturnValue(rect);
    await expect(captureScreenshot("out.png", "#card", options)).rejects.toThrow(reason);
    expect(native).not.toHaveBeenCalled();
    expect(html2canvas).not.toHaveBeenCalled();
  });

  it("refuses missing selectors and unknown methods without invoking either method", async () => {
    await expect(captureScreenshot("out.png", "#missing", options)).rejects.toThrow(
      "selector not found",
    );
    await expect(
      captureScreenshot("out.png", undefined, { ...options, method: "window" }),
    ).rejects.toThrow("capture method");
    expect(native).not.toHaveBeenCalled();
    expect(html2canvas).not.toHaveBeenCalled();
  });

  it("does not fall back when a native request fails", async () => {
    const error = new Error("native-snapshot: timed out waiting for WebKit");
    native.mockRejectedValueOnce(error);
    await expect(captureScreenshot("out.png", undefined, options)).rejects.toBe(error);
    expect(native).toHaveBeenCalledTimes(1);
    expect(html2canvas).not.toHaveBeenCalled();
    expect(writeSelfScreenshot).not.toHaveBeenCalled();
  });

  it("refuses native capture in the release frontend without dispatching", async () => {
    vi.stubEnv("DEV", false);
    await expect(captureScreenshot("out.png", undefined, options)).rejects.toThrow(
      "development builds",
    );
    expect(native).not.toHaveBeenCalled();
    expect(html2canvas).not.toHaveBeenCalled();
  });
});

describe("capture-self rendering boundary", () => {
  const png = "data:image/png;base64,dGVzdA==";
  const result = { ok: true, pngSignatureOk: true };
  let frame: HTMLIFrameElement;
  let clonedTarget: HTMLElement;
  let renderError: Error | undefined;
  let prepareClone: ((clone: Document) => void) | undefined;
  const toDataURL = vi.fn(() => png);

  beforeEach(() => {
    vi.clearAllMocks();
    renderError = undefined;
    prepareClone = undefined;
    document.body.innerHTML = `<section id="footer"><input disabled style="color:color(srgb 0.34 0.34 0.34);border-top-color:color(srgb 0.34 0.34 0.34)"><button id="focus">Cancel</button><span style="background-color:color(srgb 1 0.5 0 / 0.25)">Alpha</span><b style="color:rgb(12, 34, 56)">RGB</b></section><iframe id="other-capture"></iframe>`;
    document.getElementById("focus")!.focus();
    vi.mocked(writeSelfScreenshot).mockResolvedValue(result);
    vi.mocked(html2canvas).mockImplementation(async (target, options) => {
      frame = document.createElement("iframe");
      document.body.append(frame);
      const clone = frame.contentDocument!;
      clonedTarget = target.cloneNode(true) as HTMLElement;
      clone.body.append(clonedTarget);
      prepareClone?.(clone);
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

  it("paints the current value and muted placeholders without editing live fields, focus or layout styles", async () => {
    document.body.innerHTML = `<section id="scene">
      <input id="value" value="Initial" placeholder="Not painted" style="width:180px;height:36px;padding:4px 8px;box-sizing:border-box;margin:3px;flex:0 0 auto;color:rgb(10,20,30)">
      <input id="filter" type="search" placeholder="Filter models..." style="padding:3px 4px">
      <textarea id="composer" placeholder="Type a message for pi..." style="padding:6px 8px"></textarea>
      <input id="password" type="password">
      <input id="checkbox" type="checkbox" checked>
    </section>`;
    const value = document.querySelector<HTMLInputElement>("#value")!;
    const password = document.querySelector<HTMLInputElement>("#password")!;
    const composer = document.querySelector<HTMLTextAreaElement>("#composer")!;
    value.value = "Draft <b>text</b>";
    password.value = "fake secret";
    value.focus();
    const before = document.body.innerHTML;
    const readPlaceholder = vi.fn();
    prepareClone = (clone) => {
      const view = clone.defaultView!;
      const getStyle = view.getComputedStyle.bind(view);
      vi.spyOn(view, "getComputedStyle").mockImplementation((element, pseudo) => {
        if (pseudo === "::placeholder") {
          readPlaceholder(element.id);
          return {
            color: element.id === "filter" ? "color(srgb .4 .4 .4)" : "rgb(91, 94, 103)",
            opacity: "1",
          } as CSSStyleDeclaration;
        }
        return getStyle(element, pseudo);
      });
    };

    await captureSelfScreenshot("out.png", "#scene");

    const rendered = (id: string) => clonedTarget.querySelector<HTMLElement>(id)!;
    expect(clonedTarget.querySelectorAll("input, textarea")).toHaveLength(1);
    expect(clonedTarget.querySelector<HTMLInputElement>("#checkbox")!.checked).toBe(true);
    expect(rendered("#value").textContent).toBe(value.value);
    expect(rendered("#value").style).toMatchObject({
      width: "180px",
      height: "36px",
      padding: "4px 8px",
      boxSizing: "border-box",
      margin: "3px",
      flex: "0 0 auto",
      color: "rgb(10, 20, 30)",
    });
    const paintedBox = (id: string) => rendered(id).querySelector<HTMLElement>(":scope > div")!;
    expect(paintedBox("#value").style).toMatchObject({
      alignItems: "center",
      whiteSpace: "pre",
      overflow: "hidden",
    });
    expect(rendered("#filter").textContent).toBe("Filter models...");
    const paintedText = (id: string) => paintedBox(id).querySelector<HTMLElement>(":scope > div")!;
    expect(paintedText("#filter").style.color).toBe("rgb(102, 102, 102)");
    expect(rendered("#composer").textContent).toBe("Type a message for pi...");
    expect(paintedText("#composer").style.color).toBe("rgb(91, 94, 103)");
    expect(paintedBox("#composer").style.whiteSpace).toBe("pre-wrap");
    expect(readPlaceholder.mock.calls).toEqual([["filter"], ["composer"]]);
    expect(rendered("#password").textContent).toBe("•".repeat(password.value.length));
    expect(clonedTarget.outerHTML).not.toContain(password.value);
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(value);
    expect(document.querySelector("#value")).toBe(value);
    expect(value.value).toBe("Draft <b>text</b>");
    expect(password.value).toBe("fake secret");
    expect(composer.value).toBe("");
  });

  it("crops a directly selected control even when its live focus selector cannot match the clone", async () => {
    document.body.innerHTML =
      '<section><input data-html2canvas-ignore><textarea id="field">Line one\nLine two</textarea><span>Neighbour</span></section>';
    const root = document.querySelector("section")!;
    const field = document.querySelector("textarea")!;
    field.focus();
    prepareClone = () => {
      const cloneField = clonedTarget.querySelector("textarea")!;
      expect(cloneField.matches(":focus")).toBe(false);
      clonedTarget.querySelector("input")!.remove();
      cloneField.scrollTop = 12;
      vi.spyOn(clonedTarget, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 12, 300, 90));
      vi.spyOn(cloneField, "getBoundingClientRect").mockReturnValue(new DOMRect(15, 20, 140, 32));
    };

    await captureSelfScreenshot("out.png", "#field:focus");

    expect(html2canvas).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ x: 5, y: 8, width: 140, height: 32 }),
    );
    const replacement = clonedTarget.querySelector("#field")!;
    expect(replacement.textContent).toBe("Line one\nLine two");
    expect(replacement.querySelector<HTMLElement>("div > div > div")!.style.top).toBe("-12px");
    expect(document.activeElement).toBe(field);
    expect(field.scrollTop).toBe(0);
  });

  it("hides only closed disclosure bodies in the clone and leaves the live disclosures alone", async () => {
    document.body.innerHTML = `<section id="scene">
      <details id="closed">Hidden before<summary><b>Closed label</b></summary>Hidden after
        <p style="display:block!important">Hidden paragraph</p><summary>Hidden second summary</summary>
      </details>
      <details id="open" open><summary>Open label</summary>Visible direct text
        <details id="nested-closed"><summary>Nested closed label</summary>Hidden nested text<span>Hidden nested element</span></details>
        <details id="nested-open" open><summary>Nested open label</summary><button>Visible nested content</button></details>
      </details>
      <p>Following content</p>
    </section>`;
    const focus = document.querySelector("button")!;
    focus.focus();
    const before = document.body.innerHTML;
    const openStates = () => Array.from(document.querySelectorAll("details"), ({ open }) => open);
    expect(openStates()).toEqual([false, true, false, true]);

    await captureSelfScreenshot("out.png", "#scene");

    const closed = clonedTarget.querySelector("#closed")!;
    expect(closed.querySelector("summary b")!.textContent).toBe("Closed label");
    expect(closed.querySelector("summary")!.style.display).toBe("");
    expect(closed.textContent).not.toMatch(/Hidden before|Hidden after/);
    const hiddenParagraph = closed.querySelector("p")!;
    expect(hiddenParagraph.style.display).toBe("none");
    expect(hiddenParagraph.style.getPropertyPriority("display")).toBe("important");
    expect(closed.querySelectorAll("summary")[1].style.display).toBe("none");

    const nestedClosed = clonedTarget.querySelector("#nested-closed")!;
    expect(nestedClosed.querySelector("summary")!.style.display).toBe("");
    expect(nestedClosed.textContent).not.toContain("Hidden nested text");
    expect(nestedClosed.querySelector("span")!.style.display).toBe("none");
    const open = clonedTarget.querySelector<HTMLDetailsElement>("#open")!;
    expect(open.open).toBe(true);
    expect(open.textContent).toContain("Visible direct text");
    const nestedOpen = open.querySelector<HTMLDetailsElement>("#nested-open")!;
    expect(nestedOpen.open).toBe(true);
    expect(nestedOpen.style.display).toBe("");
    expect(nestedOpen.querySelector("button")!.style.display).toBe("");
    expect(nestedOpen.querySelector("button")!.textContent).toBe("Visible nested content");
    expect(clonedTarget.querySelector<HTMLParagraphElement>(":scope > p")!.style.display).toBe("");

    expect(document.body.innerHTML).toBe(before);
    expect(openStates()).toEqual([false, true, false, true]);
    expect(document.activeElement).toBe(focus);
  });

  it("normalizes a closed disclosure selected as the capture root", async () => {
    document.body.innerHTML = '<details id="root"><summary>Label</summary>Hidden text</details>';

    await captureSelfScreenshot("out.png", "#root");

    expect(clonedTarget.textContent).toBe("Label");
    expect(document.querySelector("#root")!.textContent).toBe("LabelHidden text");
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

  it("keeps ordinary capture-self on the existing DOM writer by default", async () => {
    await expect(
      captureScreenshot("out.png", undefined, { defaultMethod: "self-dom" }),
    ).resolves.toBe(result);
    expect(html2canvas).toHaveBeenCalledWith(
      document.body,
      expect.not.objectContaining({ scale: expect.anything() }),
    );
    expect(captureNativeScreenshot).not.toHaveBeenCalled();
  });

  it("refuses an over-budget whole window before rendering but still captures a selector", async () => {
    const existing = document.querySelectorAll("*").length;
    document.body.insertAdjacentHTML("beforeend", "<i></i>".repeat(8_000 - existing));
    vi.mocked(html2canvas).mockResolvedValueOnce({ toDataURL } as unknown as HTMLCanvasElement);
    await expect(captureSelfScreenshot("at-limit.png")).resolves.toBe(result);

    document.body.append(document.createElement("i"));
    vi.clearAllMocks();
    for (const selector of [undefined, ""]) {
      await expect(captureSelfScreenshot("too-large.png", selector)).rejects.toThrow(
        /8000-element limit.*CSS selector.*native/,
      );
    }
    expect(html2canvas).not.toHaveBeenCalled();
    expect(writeSelfScreenshot).not.toHaveBeenCalled();
    expect(captureNativeScreenshot).not.toHaveBeenCalled();

    await expect(captureSelfScreenshot("targeted.png", "#footer")).resolves.toBe(result);
    expect(writeSelfScreenshot).toHaveBeenCalledExactlyOnceWith("targeted.png", png);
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
