type RefreshOptions = { allowNetwork: boolean; signal: AbortSignal; providers?: string[] };
type RefreshResult = { aborted: boolean; errors: ReadonlyMap<string, Error> };
type ModelRegistry = {
  refresh(options: RefreshOptions): Promise<RefreshResult>;
  getError(): string | undefined;
  getRegisteredProviderIds(): string[];
};
type PiApi = {
  registerCommand(
    name: string,
    command: {
      handler: (
        args: string,
        context: {
          modelRegistry: ModelRegistry;
          ui: { setStatus(key: string, value: string): void };
        },
      ) => Promise<void>;
    },
  ): void;
};

async function reload(registry: ModelRegistry): Promise<boolean> {
  const signal = AbortSignal.timeout(25_000);
  try {
    const local = await registry.refresh({ allowNetwork: false, signal });
    if (local.aborted || local.errors.size || registry.getError()) return false;
    if (
      process.env.PI_OFFLINE !== undefined ||
      !registry.getRegisteredProviderIds().includes("claude-code")
    ) {
      return true;
    }
    const claude = await registry.refresh({
      providers: ["claude-code"],
      allowNetwork: true,
      signal,
    });
    return !claude.aborted && !claude.errors.size && !registry.getError();
  } catch {
    return false;
  }
}

export default function pivanReloadModels(pi: PiApi) {
  let pending: Promise<boolean> | undefined;
  pi.registerCommand("pivan-reload-models", {
    async handler(id, ctx) {
      if (!/^pivan-reload-models-[a-zA-Z0-9-]{1,80}$/.test(id)) return;
      pending ??= reload(ctx.modelRegistry).finally(() => {
        pending = undefined;
      });
      ctx.ui.setStatus(id, (await pending) ? "ok" : "failed");
    },
  });
}
