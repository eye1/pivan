import { describe, expect, it } from "vitest";

describe("Vitest canvas test environment", () => {
  it("provides a quiet no-op 2d context for jsdom canvas probes", () => {
    const canvas = document.createElement("canvas");

    expect(() => canvas.getContext("2d")).not.toThrow();

    const context = canvas.getContext("2d");
    expect(context).not.toBeNull();
    expect(context?.canvas).toBe(canvas);
    expect(context?.measureText("Pivan").width).toBe(5);
  });

  it("does not pretend unsupported canvas context types exist", () => {
    const canvas = document.createElement("canvas");

    expect(canvas.getContext("webgl")).toBeNull();
    expect(canvas.getContext("bitmaprenderer")).toBeNull();
  });
});
