// Native-only bounded metadata helper. Never imports into the browser, loads
// discovered extensions, refreshes unrelated providers, or sends a generation.
import { pathToFileURL } from "node:url";
const [cliPath, extensionPath] = process.argv.slice(1);
try {
  const core = new URL("../core/", pathToFileURL(cliPath));
  const { loadExtensions } = await import(new URL("extensions/loader.js", core));
  const { ModelRuntime } = await import(new URL("model-runtime.js", core));
  const loaded = await loadExtensions([extensionPath], process.cwd());
  if (loaded.errors.length) throw new Error("Bundled Claude Code extension failed to load");
  const registrations = loaded.runtime.pendingNativeProviderRegistrations;
  if (registrations.length !== 1 || registrations[0].provider.id !== "claude-code") {
    throw new Error("Unexpected bundled provider registration");
  }
  const signal = AbortSignal.timeout(25_000);
  const runtime = await ModelRuntime.create({
    allowModelNetwork: false,
    refreshOnCreate: false,
    signal,
  });
  runtime.registerNativeProvider(registrations[0].provider);
  // Explicit narrow exception: only this enabled provider may discover its
  // catalog. General pre-launch models/auth remain offline/non-refreshing.
  const result = await runtime.refresh({
    providers: ["claude-code"],
    allowNetwork: process.env.PI_OFFLINE === undefined,
    signal,
  });
  if (result.aborted || result.errors.size) throw new Error("Claude Code catalog unavailable");
  const models = runtime.getAvailableSnapshot().filter((model) => model.provider === "claude-code");
  console.log(
    JSON.stringify({
      models,
      error: models.length
        ? null
        : "Claude Code is unavailable. Check CLI login and subscription access with claude auth status.",
    }),
  );
} catch {
  // Never serialize CLI output, credential metadata or provider payloads.
  console.log(
    JSON.stringify({
      models: [],
      error:
        "Claude Code catalog could not be verified. Check the CLI, login, privacy settings and connection; no fallback provider was selected.",
    }),
  );
}
