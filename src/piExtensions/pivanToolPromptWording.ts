// Exact Pi guidelines; the bundle guard requires review when they change.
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
type PiApi = {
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
  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (!systemPromptOptions) return;
    const result = overrideToolPromptWording(systemPromptOptions);
    if (result.matched.length) systemPromptOptions.toolGuidelines = result.options.toolGuidelines;
  });
}
