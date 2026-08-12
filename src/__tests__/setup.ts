import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

type NoopCanvasTextMetrics = Pick<TextMetrics, "width">;

type NoopCanvasGradient = Pick<CanvasGradient, "addColorStop">;

const noop = () => {};

function makeImageData(width: number, height: number): ImageData {
  if (typeof ImageData !== "undefined") {
    return new ImageData(width, height);
  }

  return {
    data: new Uint8ClampedArray(width * height * 4),
    colorSpace: "srgb",
    height,
    width,
  } as ImageData;
}

function createNoop2dContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = {
    canvas,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    drawImage: noop,
    fillText: noop,
    strokeText: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    putImageData: noop,
    getImageData: (_sx: number, _sy: number, sw = 1, sh = 1) => makeImageData(sw, sh),
    createImageData: (sw = 1, sh = 1) => makeImageData(sw, sh),
    measureText: (text: string): NoopCanvasTextMetrics => ({ width: text.length }),
    createLinearGradient: (): NoopCanvasGradient => ({ addColorStop: noop }),
    createRadialGradient: (): NoopCanvasGradient => ({ addColorStop: noop }),
    createPattern: () => null,
    isPointInPath: () => false,
    isPointInStroke: () => false,
  };

  return context as unknown as CanvasRenderingContext2D;
}

if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(contextId: string) {
      return contextId === "2d" ? createNoop2dContext(this) : null;
    },
    writable: true,
  });
}

afterEach(() => {
  cleanup();
});

// ── Fail tests on Redux selector stability warnings ──
// These indicate selectors that create new references, causing unnecessary re-renders.
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const msg = args.length > 0 ? String(args[0]) : "";
  if (
    msg.includes("Selector unknown returned a different result") ||
    msg.includes("An input selector returned a different result")
  ) {
    throw new Error(`Redux selector stability warning in test:\n${msg}`);
  }
  originalWarn.apply(console, args);
};
