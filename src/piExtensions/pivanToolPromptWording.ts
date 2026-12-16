const overrides = [
  { tool: "read", original: "Use read to examine files instead of cat or sed." },
  {
    tool: "edit",
    original: "Use edit for targeted changes. Batch changes to one file in a single call.",
    replacement: "When using edit, batch changes to one file in a single call.",
  },
  {
    tool: "write",
    original: "Use write only for new files or complete rewrites.",
    replacement: "write creates or overwrites a whole file.",
  },
] as const;

type PromptOptions = { toolGuidelines?: Record<string, string[]> };
type Target = (typeof overrides)[number]["tool"];
type Message = { role: string; sections?: Record<string, string | null> };
type PiApi = {
  on(event: "session_start", handler: (event: { reason: string }) => void): void;
  on(event: "session_shutdown", handler: () => void): void;
  on(
    event: "context_with_system",
    handler: (event: { messages: Message[] }) => { messages: Message[] } | undefined,
  ): void;
  on(
    event: "before_agent_start",
    handler: (event: { systemPromptOptions?: PromptOptions }) => void,
  ): void;
};

export function overrideToolPromptWording<T extends PromptOptions>(options: T) {
  const guidelines = { ...options.toolGuidelines };
  const matched: Target[] = [];
  const missing: Target[] = [];
  for (const target of overrides) {
    const { tool, original } = target;
    const rules = guidelines[tool];
    if (!rules?.includes(original)) {
      missing.push(tool);
      continue;
    }
    matched.push(tool);
    guidelines[tool] = rules.flatMap((rule) => {
      if (rule !== original) return [rule];
      return "replacement" in target ? [target.replacement] : [];
    });
  }
  return {
    options: matched.length ? { ...options, toolGuidelines: guidelines } : options,
    matched,
    missing,
  };
}

export default function pivanToolPromptWording(pi: PiApi) {
  const orientation = process.env.PIVAN_STARTUP_CLI_ORIENTATION;
  const guidance = process.env.PIVAN_STARTUP_TASK_GUIDANCE;
  delete process.env.PIVAN_STARTUP_CLI_ORIENTATION;
  delete process.env.PIVAN_STARTUP_TASK_GUIDANCE;
  if (orientation || guidance) {
    let pending: Record<string, string> | undefined = {
      ...(orientation ? { pivan_cli_orientation: orientation } : {}),
      ...(guidance ? { pivan_task_guidance: guidance } : {}),
    };
    let active: Record<string, string> | undefined;
    pi.on("session_start", ({ reason }) => {
      active = reason === "startup" ? pending : undefined;
      pending = undefined;
    });
    pi.on("session_shutdown", () => {
      active = pending = undefined;
    });
    pi.on("context_with_system", ({ messages }) => {
      const [head, ...rest] = messages;
      if (!active || head?.role !== "system") return;
      return { messages: [{ ...head, sections: { ...head.sections, ...active } }, ...rest] };
    });
  }
  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (!systemPromptOptions) return;
    const result = overrideToolPromptWording(systemPromptOptions);
    if (result.matched.length) systemPromptOptions.toolGuidelines = result.options.toolGuidelines;
  });
}
