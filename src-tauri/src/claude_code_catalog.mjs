import { pathToFileURL } from "node:url";
const [cliPath, extensionPath] = process.argv.slice(1);
const cancellation = new AbortController();
process.once("SIGTERM", () => cancellation.abort());
try {
  const core = new URL("../core/", pathToFileURL(cliPath));
  const { loadExtensions } = await import(new URL("extensions/loader.js", core));
  const { ModelRuntime } = await import(new URL("model-runtime.js", core));
  const general = extensionPath === "--general";
  const signal = AbortSignal.any([
    cancellation.signal,
    AbortSignal.timeout(general ? 7_000 : 25_000),
  ]);
  const runtime = await ModelRuntime.create({
    allowModelNetwork: false,
    refreshOnCreate: false,
    signal,
  });
  if (!general) {
    const loaded = await loadExtensions([extensionPath], process.cwd());
    if (loaded.errors.length) throw new Error("Bundled Claude Code extension failed to load");
    const registrations = loaded.runtime.pendingNativeProviderRegistrations;
    if (registrations.length !== 1 || registrations[0].provider.id !== "claude-code") {
      throw new Error("Unexpected bundled provider registration");
    }
    runtime.registerNativeProvider(registrations[0].provider);
    const result = await runtime.refresh({
      providers: ["claude-code"],
      allowNetwork: process.env.PI_OFFLINE === undefined,
      signal,
    });
    if (result.aborted || result.errors.size) throw new Error("Claude Code catalog unavailable");
  }
  const available = await runtime.getAvailable(general ? undefined : "claude-code", { signal });
  const models = available
    .filter((model) =>
      general ? model.provider !== "claude-code" : model.provider === "claude-code",
    )
    .map((model) => ({
      provider: model.provider,
      id: model.id,
      reasoning: model.reasoning,
      thinkingLevels: model.thinkingLevels,
      availableThinkingLevels: model.availableThinkingLevels,
      authMethod: !general
        ? "subscription"
        : runtime.isUsingOAuth(model.provider)
          ? "oauth"
          : "unknown",
    }));
  console.log(
    JSON.stringify({
      models,
      error:
        general || models.length
          ? null
          : "Claude Code is unavailable. Check CLI login and subscription access with claude auth status.",
    }),
  );
} catch {
  console.log(
    JSON.stringify({
      models: [],
      error:
        extensionPath === "--general"
          ? "Pi model choices could not be verified; saved defaults remain unchanged."
          : "Claude Code catalog could not be verified. Check the CLI, login, privacy settings and connection; no fallback provider was selected.",
    }),
  );
}
