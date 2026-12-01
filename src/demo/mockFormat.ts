// Demo mock and overlay format (T1896). Pure and dependency-free so the
// frontend demo transport and the Node demo launcher validate the same way.
//
// A mock maps native command names to canned responses, declares the event
// channels the app may subscribe to, and names event scripts. Overlays are
// applied in order: an entry replaces the same-named entry, `null` removes it,
// and `"base": null` starts from an empty mock instead of what came before.

const DEMO_MOCK_SCHEMA = "pivan.demo-mock.v1";
const DEMO_OVERLAY_SCHEMA = "pivan.demo-overlay.v1";
/** Script run once when the demo transport installs. */
export const DEMO_LOAD_SCRIPT = "load";
/** @public Used by scripts/demo_mock_compose.mjs (Node) before launch. */
export const DEMO_OVERLAY_MAX_BYTES = 2 * 1024 * 1024;

export type DemoResponse =
  | { value: unknown; delayMs?: number }
  | { sequence: unknown[]; delayMs?: number }
  | { error: string; delayMs?: number };

/** First case whose `match` fields all equal the call's arguments wins. */
export type DemoCommandMock =
  | DemoResponse
  | { cases: Array<{ match: Record<string, unknown> } & DemoResponse>; default?: DemoResponse };

/** @public Event-script step type used by committed mocks. */
export interface DemoEventStep {
  channel: string;
  payload: unknown;
  delayMs?: number;
}

export interface DemoMock {
  schema: typeof DEMO_MOCK_SCHEMA;
  commands: Record<string, DemoCommandMock>;
  channels: string[];
  scripts: Record<string, DemoEventStep[]>;
}

interface DemoOverlay {
  schema: typeof DEMO_OVERLAY_SCHEMA;
  base?: null;
  commands?: Record<string, DemoCommandMock | null>;
  channels?: { add?: string[]; remove?: string[] };
  scripts?: Record<string, DemoEventStep[] | null>;
}

export interface DemoSource {
  /** Display name used in errors and status, e.g. a file name. */
  name: string;
  sha256?: string;
}

/** @public Used by scripts/demo_mock_compose.mjs (Node) before launch. */
export class DemoMockError extends Error {
  readonly source: string;
  readonly path: string;
  constructor(source: string, path: string, message: string) {
    super(`${source}: ${path}: ${message}`);
    this.name = "DemoMockError";
    this.source = source;
    this.path = path;
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keyPath(path: string, key: string): string {
  return /^[A-Za-z_$][\w$-]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

const NAME = /^[a-z][a-z0-9_:|-]{0,127}$/;

class Checker {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
  fail(path: string, message: string): never {
    throw new DemoMockError(this.source, path, message);
  }
  object(value: unknown, path: string, allowed: string[]): Json {
    if (!isObject(value)) this.fail(path, "must be an object");
    for (const key of Object.keys(value))
      if (!allowed.includes(key)) this.fail(keyPath(path, key), "unknown field");
    return value;
  }
  /** An object whose keys are names, not a fixed field list. */
  map(value: unknown, path: string): Json {
    if (!isObject(value)) this.fail(path, "must be an object");
    return value;
  }
  name(value: string, path: string, what: string) {
    if (!NAME.test(value)) this.fail(path, `invalid ${what} name ${JSON.stringify(value)}`);
  }
  delay(value: unknown, path: string) {
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 600_000)
      this.fail(path, "delayMs must be an integer from 0 to 600000");
  }
  response(value: unknown, path: string, extra: string[] = []): DemoResponse {
    const entry = this.object(value, path, ["value", "sequence", "error", "delayMs", ...extra]);
    const kinds = ["value", "sequence", "error"].filter((kind) => kind in entry);
    if (kinds.length !== 1) this.fail(path, "needs exactly one of value, sequence or error");
    if ("sequence" in entry && (!Array.isArray(entry.sequence) || entry.sequence.length === 0))
      this.fail(`${path}.sequence`, "must be a non-empty array");
    if ("error" in entry && (typeof entry.error !== "string" || !entry.error))
      this.fail(`${path}.error`, "must be a non-empty string");
    this.delay(entry.delayMs, `${path}.delayMs`);
    return entry as DemoResponse;
  }
  command(value: unknown, path: string): DemoCommandMock {
    if (!isObject(value) || !("cases" in value)) return this.response(value, path);
    const entry = this.object(value, path, ["cases", "default"]);
    if (!Array.isArray(entry.cases) || entry.cases.length === 0)
      this.fail(`${path}.cases`, "must be a non-empty array");
    entry.cases.forEach((item, index) => {
      const casePath = `${path}.cases[${index}]`;
      this.response(item, casePath, ["match"]);
      if (!isObject((item as Json).match)) this.fail(`${casePath}.match`, "must be an object");
    });
    if (entry.default !== undefined) this.response(entry.default, `${path}.default`);
    return entry as DemoCommandMock;
  }
  steps(value: unknown, path: string, channels: Set<string> | null): DemoEventStep[] {
    if (!Array.isArray(value)) this.fail(path, "must be an array of event steps");
    return value.map((item, index) => {
      const stepPath = `${path}[${index}]`;
      const step = this.object(item, stepPath, ["channel", "payload", "delayMs"]);
      if (typeof step.channel !== "string") this.fail(`${stepPath}.channel`, "must be a string");
      this.name(step.channel, `${stepPath}.channel`, "channel");
      if (channels && !channels.has(step.channel))
        this.fail(`${stepPath}.channel`, `channel ${step.channel} is not declared in channels`);
      if (!("payload" in step)) this.fail(`${stepPath}.payload`, "required");
      this.delay(step.delayMs, `${stepPath}.delayMs`);
      return step as unknown as DemoEventStep;
    });
  }
  names(value: unknown, path: string): string[] {
    if (!Array.isArray(value)) this.fail(path, "must be an array of channel names");
    return value.map((item, index) => {
      if (typeof item !== "string") this.fail(`${path}[${index}]`, "must be a string");
      this.name(item, `${path}[${index}]`, "channel");
      return item;
    });
  }
}

/** Validate a complete mock; throws DemoMockError naming the source and JSON path. */
export function validateDemoMock(value: unknown, source: string): DemoMock {
  const check = new Checker(source);
  const mock = check.object(value, "$", ["schema", "commands", "channels", "scripts"]);
  if (mock.schema !== DEMO_MOCK_SCHEMA) check.fail("$.schema", `must be "${DEMO_MOCK_SCHEMA}"`);
  const commands = check.map(mock.commands, "$.commands");
  for (const [name, entry] of Object.entries(commands)) {
    check.name(name, keyPath("$.commands", name), "command");
    check.command(entry, keyPath("$.commands", name));
  }
  const channels = new Set(check.names(mock.channels, "$.channels"));
  const scripts = check.map(mock.scripts, "$.scripts");
  for (const [name, steps] of Object.entries(scripts)) {
    check.name(name, keyPath("$.scripts", name), "script");
    check.steps(steps, keyPath("$.scripts", name), channels);
  }
  return value as DemoMock;
}

/** Validate one overlay's own shape; cross-references are checked after merging. */
/** @public Overlay shape check; also exercised directly by its unit tests. */
export function validateDemoOverlay(value: unknown, source: string): DemoOverlay {
  const check = new Checker(source);
  const overlay = check.object(value, "$", ["schema", "base", "commands", "channels", "scripts"]);
  if (overlay.schema !== DEMO_OVERLAY_SCHEMA)
    check.fail("$.schema", `must be "${DEMO_OVERLAY_SCHEMA}"`);
  if ("base" in overlay && overlay.base !== null)
    check.fail("$.base", "may only be null (start from an empty mock)");
  if (overlay.commands !== undefined) {
    const commands = check.map(overlay.commands, "$.commands");
    for (const [name, entry] of Object.entries(commands)) {
      check.name(name, keyPath("$.commands", name), "command");
      if (entry !== null) check.command(entry, keyPath("$.commands", name));
    }
  }
  if (overlay.channels !== undefined) {
    const channels = check.object(overlay.channels, "$.channels", ["add", "remove"]);
    if (channels.add !== undefined) check.names(channels.add, "$.channels.add");
    if (channels.remove !== undefined) check.names(channels.remove, "$.channels.remove");
  }
  if (overlay.scripts !== undefined) {
    const scripts = check.map(overlay.scripts, "$.scripts");
    for (const [name, steps] of Object.entries(scripts)) {
      check.name(name, keyPath("$.scripts", name), "script");
      if (steps !== null) check.steps(steps, keyPath("$.scripts", name), null);
    }
  }
  return value as DemoOverlay;
}

/** @public Used by scripts/demo_mock_compose.mjs (Node) before launch. */
export function emptyDemoMock(): DemoMock {
  return { schema: DEMO_MOCK_SCHEMA, commands: {}, channels: [], scripts: {} };
}

function applyOverlay(mock: DemoMock, overlay: DemoOverlay): DemoMock {
  const next: DemoMock = overlay.base === null ? emptyDemoMock() : structuredClone(mock);
  for (const [name, entry] of Object.entries(overlay.commands ?? {})) {
    if (entry === null) delete next.commands[name];
    else next.commands[name] = structuredClone(entry);
  }
  const channels = new Set(next.channels);
  overlay.channels?.remove?.forEach((channel) => channels.delete(channel));
  overlay.channels?.add?.forEach((channel) => channels.add(channel));
  next.channels = [...channels];
  for (const [name, steps] of Object.entries(overlay.scripts ?? {})) {
    if (steps === null) delete next.scripts[name];
    else next.scripts[name] = structuredClone(steps);
  }
  return next;
}

/**
 * Validate and compose a base mock with ordered overlays. The result is
 * validated again so a script never targets a channel an overlay removed;
 * that error names the overlay that produced the inconsistency.
 */
/** @public Used by scripts/demo_mock_compose.mjs (Node) before launch. */
export function composeDemoMock(
  base: { source: DemoSource; value: unknown },
  overlays: Array<{ source: DemoSource; value: unknown }>,
): DemoMock {
  let mock = validateDemoMock(base.value, base.source.name);
  for (const overlay of overlays) {
    const parsed = validateDemoOverlay(overlay.value, overlay.source.name);
    mock = validateDemoMock(applyOverlay(mock, parsed), overlay.source.name);
  }
  return mock;
}

function matches(expected: Record<string, unknown>, args: unknown): boolean {
  if (!isObject(args)) return Object.keys(expected).length === 0;
  return Object.entries(expected).every(
    ([key, value]) => JSON.stringify(args[key]) === JSON.stringify(value),
  );
}

/** Select the response for one call; null means the call has no mock. */
export function selectDemoResponse(
  entry: DemoCommandMock | undefined,
  args: unknown,
): DemoResponse | null {
  if (!entry) return null;
  if (!("cases" in entry)) return entry;
  const hit = entry.cases.find((item) => matches(item.match, args));
  return hit ?? entry.default ?? null;
}
