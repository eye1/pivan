// Pure Node suites need neither React DOM cleanup/matchers nor canvas stubs.
// Existing per-file node annotations still work in the default DOM project.
if (typeof document !== "undefined") {
  await import("./setup-dom");
}

// Fail in BOTH environments on Redux selector stability warnings. These indicate
// selectors creating new references and causing unnecessary re-renders.
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const msg = args.length > 0 ? String(args[0]) : "";
  if (
    /^Selector .+ returned a different result when called with the same parameters\./.test(msg) ||
    msg.includes("An input selector returned a different result")
  ) {
    throw new Error(`Redux selector stability warning in test:\n${msg}`);
  }
  originalWarn.apply(console, args);
};

export {};
