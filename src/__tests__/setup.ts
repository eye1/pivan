import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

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
