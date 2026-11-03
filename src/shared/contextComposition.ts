import { isReadEquivalentTool } from "./pi";

const CONTEXT_CATEGORIES = [
  "instructions",
  "tools",
  "conversation",
  "toolActivity",
  "readMaterial",
  "injected",
  "summaries",
  "images",
] as const;
type ContextCategory = (typeof CONTEXT_CATEGORIES)[number];
type ContextWeights = Record<ContextCategory, number>;
export interface ContextEstimate {
  weights: ContextWeights;
  partial: boolean;
  reasons: string[];
}
export interface ContextComposition {
  state: "known" | "updating" | "stale" | "unavailable";
  /** Last validated aggregate; transient state/reason changes never resample it. */
  estimate?: ContextEstimate;
  capacity?: number;
  occupied?: number;
  sampledAt?: number;
  /** Compact observation provenance, never message content. */
  identity?: {
    logicalSessionId: string;
    sessionPath: string | null;
    model: string;
    requestGeneration: number;
  };
  reason?: string;
}

export function contextRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
export function finiteNonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// Length-based heuristic avoids copying large Unicode text or serializing image data.
const text = (value: unknown) => (typeof value === "string" ? value.length / 4 : 0);

function bashWeight(message: Record<string, unknown>): number {
  if (message.excludeFromContext) return 0;
  let size =
    text(message.command) +
    text(message.output) +
    text("Ran ``\n") +
    text(message.output ? "```\n\n```" : "(no output)");
  if (message.cancelled) size += text("\n\n(command cancelled)");
  else if (message.exitCode != null && message.exitCode !== 0)
    size += text(`\n\nCommand exited with code ${message.exitCode}`);
  if (message.truncated && message.fullOutputPath)
    size += text(`\n\n[Output truncated. Full output: ${message.fullOutputPath}]`);
  return size;
}

/** Current Pi message projection only. Never pass raw history/entries or filesystem inventories. */
export function estimateContext(messages: unknown): ContextEstimate {
  const weights = Object.fromEntries(CONTEXT_CATEGORIES.map((id) => [id, 0])) as ContextWeights;
  const reasons = new Set<string>();
  const sections = new Map<string, number>();
  const tools = new Map<string, number>();
  let systemSeen = false;
  let declarationsSeen = false;
  let nodes = 0;
  const budget = () => {
    if (++nodes <= 50_000) return true;
    reasons.add("processing-limit");
    return false;
  };
  const json = (value: unknown, depth = 0): number => {
    if (!budget() || depth > 32) {
      reasons.add("processing-limit");
      return 0;
    }
    if (typeof value === "string") return text(value) + 0.5;
    if (value === null || typeof value !== "object") return text(String(value));
    let size = 0.5;
    for (const [key, child] of Object.entries(value)) {
      if (nodes > 50_000) break;
      size += (Array.isArray(value) ? 0 : text(key) + 0.75) + json(child, depth + 1) + 0.25;
    }
    return size;
  };
  const content = (value: unknown, category: ContextCategory): number => {
    if (typeof value === "string") return text(value);
    if (!Array.isArray(value)) {
      if (value != null) reasons.add("unknown-content");
      return 0;
    }
    let size = 0;
    for (const item of value) {
      if (!budget()) break;
      const block = contextRecord(item);
      if (block?.type === "image") {
        weights.images += 1200;
        reasons.add("image-heuristic");
      } else if (block?.type === "text") size += text(block.text);
      else if (block?.type === "thinking" && category === "conversation") {
        size += text(block.thinking);
        if (block.redacted || block.thinkingSignature) reasons.add("opaque-thinking");
      } else if (block?.type === "toolCall" && category === "conversation") {
        weights.toolActivity += text(block.name) + json(block.arguments);
      } else reasons.add("unknown-content");
    }
    return size;
  };
  if (!Array.isArray(messages)) reasons.add("missing-messages");
  for (const item of Array.isArray(messages) ? messages : []) {
    if (!budget()) break;
    const m = contextRecord(item);
    if (!m) {
      reasons.add("unknown-role");
      continue;
    }
    switch (m.role) {
      case "system": {
        systemSeen = true;
        // Verified 0.87.1/1.5.0 replay has no reset contract. Do not guess a reset.
        if ("replace" in m || "reset" in m) {
          reasons.add("unsupported-system-reset");
          weights.instructions = 0;
          sections.clear();
          tools.clear();
          break;
        }
        weights.instructions += content(m.content, "instructions");
        for (const [name, value] of Object.entries(contextRecord(m.sections) ?? {})) {
          if (!budget()) break;
          if (value === null) sections.delete(name);
          else if (typeof value === "string") sections.set(name, text(value));
          else reasons.add("unknown-system-section");
        }
        if (Array.isArray(m.toolsAdded) || Array.isArray(m.toolsRemoved)) declarationsSeen = true;
        for (const removed of Array.isArray(m.toolsRemoved) ? m.toolsRemoved : []) {
          if (!budget()) break;
          const tool = contextRecord(removed);
          if (typeof tool?.name === "string") tools.delete(tool.name);
        }
        for (const added of Array.isArray(m.toolsAdded) ? m.toolsAdded : []) {
          if (!budget()) break;
          const tool = contextRecord(added);
          if (typeof tool?.name === "string")
            tools.set(tool.name, text(tool.name) + text(tool.description) + json(tool.parameters));
          else reasons.add("unknown-tool-declaration");
        }
        break;
      }
      case "user":
      case "assistant":
        weights.conversation += content(m.content, "conversation");
        break;
      case "toolResult": {
        const category = isReadEquivalentTool(typeof m.toolName === "string" ? m.toolName : null)
          ? "readMaterial"
          : "toolActivity";
        weights[category] += content(m.content, category);
        break;
      }
      case "custom":
        weights.injected += content(m.content, "injected");
        break;
      case "bashExecution":
        weights.injected += bashWeight(m);
        break;
      case "compactionSummary":
      case "branchSummary":
        weights.summaries +=
          text(m.summary) +
          text(
            m.role === "compactionSummary"
              ? "The conversation history before this point was compacted into the following summary:\n\n<summary>\n\n</summary>"
              : "The following is a summary of a branch that this conversation came back from:\n\n<summary>\n</summary>",
          );
        break;
      default:
        reasons.add("unknown-role");
    }
  }
  weights.instructions += [...sections.values()].reduce((a, b) => a + b, 0);
  weights.tools = [...tools.values()].reduce((a, b) => a + b, 0);
  if (!systemSeen) reasons.add("missing-system");
  if (!declarationsSeen) reasons.add("missing-tool-declarations");
  // A reset makes all effective loadout attribution uncertain, including later patches.
  if (reasons.has("unsupported-system-reset")) {
    weights.instructions = 0;
    weights.tools = 0;
  }
  return { weights, partial: reasons.size > 0, reasons: [...reasons] };
}

export type ContextSegmentId = ContextCategory | "unattributed" | "empty";
export interface ContextProjection {
  segments: { id: ContextSegmentId; percent: number }[];
  usedPercent: number;
  scaled: boolean;
  overflow: boolean;
}
/** Tenths, largest remainder, stable category ties. The chart is capacity-based, never used-total-based. */
export function projectContext(
  sample: ContextComposition | null | undefined,
): ContextProjection | null {
  if (
    !sample?.estimate ||
    !finiteNonnegative(sample.capacity) ||
    sample.capacity === 0 ||
    !finiteNonnegative(sample.occupied)
  )
    return null;
  const { capacity, occupied, estimate } = sample;
  const weights = CONTEXT_CATEGORIES.map((id) => estimate.weights[id]);
  if (!weights.every(finiteNonnegative)) return null;
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || (occupied === 0 && sum > 0)) return null;
  if (!Number.isFinite((occupied / capacity) * 100)) return null;
  const scaled = sum > occupied;
  const overflow = occupied > capacity;
  const scale = sum > occupied ? occupied / sum : 1;
  const denominator = Math.max(capacity, occupied); // overflow chart explicitly clamped; true usage retained below
  const values = [
    ...weights.map((weight) => weight * scale),
    Math.max(0, occupied - sum),
    Math.max(0, capacity - occupied),
  ];
  const exact = values.map((weight) => (weight / denominator) * 1000);
  const rounded = exact.map(Math.floor);
  const order = exact
    .map((value, index) => ({ index, fraction: value - rounded[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0, remaining = 1000 - rounded.reduce((a, b) => a + b, 0); i < remaining; i++)
    rounded[order[i % order.length].index]++;
  const ids: ContextSegmentId[] = [...CONTEXT_CATEGORIES, "unattributed", "empty"];
  return {
    segments: ids.map((id, index) => ({ id, percent: rounded[index] / 10 })),
    usedPercent: (occupied / capacity) * 100,
    scaled,
    overflow,
  };
}
