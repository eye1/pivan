if (typeof document !== "undefined") {
  await import("./setup-dom");
}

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
