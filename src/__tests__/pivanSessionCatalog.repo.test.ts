import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  openSync,
  unlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: vi.fn(actual.renameSync),
    openSync: vi.fn(actual.openSync),
    unlinkSync: vi.fn(actual.unlinkSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  };
});
import { tmpdir } from "node:os";
import { join } from "node:path";
import sessionCatalog, {
  catalogKey,
  publishSession,
  userFallback,
} from "../piExtensions/pivanSessionCatalog";

const tempDirs: string[] = [];

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "pivan-catalog-"));
  tempDirs.push(home);
  vi.stubEnv("HOME", home);
  const state = {
    path: join(home, "session Ω.jsonl") as string | undefined,
    id: "same-id",
    name: undefined as string | undefined,
    entries: [] as { type: string; message?: { role: string; content?: unknown } }[],
  };
  const sm = {
    getSessionFile: () => state.path,
    getSessionId: () => state.id,
    getSessionName: () => state.name,
    getCwd: () => "/authored/workspace",
    getEntries: () => state.entries,
  };
  const target = () =>
    join(home, ".pi/agent/pivan-session-catalog-v1/records", `${catalogKey(state.path!)}.json`);
  return { home, state, sm, target, read: () => JSON.parse(readFileSync(target(), "utf8")) };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("durable Pi session catalog", () => {
  it("uses the exact UTF-8 path key and HOME even with a conflicting Pi directory", () => {
    const f = fixture();
    vi.stubEnv("PI_CODING_AGENT_DIR", "/unused-other-agent");
    expect(catalogKey(f.state.path!)).toBe(
      createHash("sha256").update(f.state.path!).digest("hex"),
    );
    publishSession(f.sm, "Human fallback", undefined);
    expect(f.read()).toEqual({
      schemaVersion: 1,
      path: f.state.path,
      sessionId: "same-id",
      name: null,
      fallback: "Human fallback",
      cwd: "/authored/workspace",
    });
    expect(readdirSync(join(f.home, ".pi/agent/pivan-session-catalog-v1/records"))).toHaveLength(1);
  });
  it("keeps duplicate IDs at different exact files and publishes complete replacements", () => {
    const f = fixture();
    const first = f.target();
    publishSession(f.sm, "first", undefined);
    f.state.path = join(f.home, "different.jsonl");
    publishSession(f.sm, "second", "name Ω []");
    expect(JSON.parse(readFileSync(first, "utf8")).fallback).toBe("first");
    expect(f.read().name).toBe("name Ω []");
    publishSession(f.sm, "second", "latest");
    expect(f.read().name).toBe("latest");
  });
  it("ignores ephemeral contexts without inventing paths", () => {
    const f = fixture();
    f.state.path = undefined;
    expect(() => publishSession(f.sm, "fallback", undefined)).not.toThrow();
    expect(readdirSync(f.home)).toHaveLength(0);
  });
  it("reports failed writes nonfatally and a later rename updates the record", () => {
    const f = fixture();
    const hooks = new Map<string, (event: never, ctx: never) => void>();
    sessionCatalog({
      on: (event: string, handler: (event: never, ctx: never) => void) => {
        hooks.set(event, handler);
      },
    });
    const notify = vi.fn();
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = { sessionManager: f.sm, ui: { notify } } as never;
    hooks.get("session_start")!({} as never, ctx);
    expect(f.read().name).toBeNull();
    const blocker = f.target();
    const renamedTarget = `${blocker}.kept`;
    const old = readFileSync(blocker, "utf8");
    writeFileSync(renamedTarget, old);
    vi.stubEnv("HOME", join(f.home, "not-a-directory"));
    writeFileSync(join(f.home, "not-a-directory"), "blocked");
    f.state.name = "missed";
    expect(() =>
      hooks.get("session_info_changed")!({ name: "missed" } as never, ctx),
    ).not.toThrow();
    expect(notify).toHaveBeenCalledOnce();
    expect(diagnostic).toHaveBeenCalledOnce();
    expect(f.read().name).toBeNull();
    vi.stubEnv("HOME", f.home);
    f.state.name = "later rename";
    hooks.get("session_info_changed")!({ name: f.state.name } as never, ctx);
    expect(f.read().name).toBe("later rename");
    expect(readFileSync(renamedTarget, "utf8")).toBe(old);
  });
  it("binds startup, rename, clear and fork to current identity with one first-user fallback", () => {
    const f = fixture();
    const hooks = new Map<string, (event: never, ctx: never) => void>();
    sessionCatalog({
      on: (event: string, handler: (event: never, ctx: never) => void) => {
        hooks.set(event, handler);
      },
    });
    const ctx = { sessionManager: f.sm } as never;
    hooks.get("session_start")!({ reason: "startup" } as never, ctx);
    hooks.get("message_end")!({ message: { role: "user", content: "First human" } } as never, ctx);
    expect(f.read().fallback).toBe("First human");
    hooks.get("message_end")!({ message: { role: "user", content: "Later human" } } as never, ctx);
    expect(f.read().fallback).toBe("First human");
    f.state.name = "renamed";
    hooks.get("session_info_changed")!({ name: f.state.name } as never, ctx);
    f.state.name = undefined;
    hooks.get("session_info_changed")!({ name: undefined } as never, ctx);
    expect(f.read().name).toBeNull();
    expect(f.read().fallback).toBe("First human");
    const old = f.target();
    f.state.path = join(f.home, "fork.jsonl");
    f.state.id = "fork-id";
    f.state.name = "fork name";
    f.state.entries = [{ type: "message", message: { role: "user", content: "Fork fallback" } }];
    hooks.get("session_start")!({ reason: "fork" } as never, ctx);
    expect(f.read()).toMatchObject({
      sessionId: "fork-id",
      name: "fork name",
      fallback: "Fork fallback",
    });
    expect(JSON.parse(readFileSync(old, "utf8")).name).toBeNull();
  });
  it("bounds fallback without retaining arbitrary tool bodies or interpreting partial generated context", () => {
    fixture();
    expect(userFallback([{ type: "image", data: "secret" }])).toBeUndefined();
    expect(userFallback([{ text: "human" }, { text: "Ω" }])).toBe("human Ω");
    expect(Array.from(userFallback("Ω".repeat(200))!)).toHaveLength(121);
    expect(userFallback("Ω".repeat(60))).toBe("Ω".repeat(60));
    expect(userFallback("Ω".repeat(61))).toBe("Ω".repeat(61) + "…");
    const prose =
      "human\n\nPivan local image sources — generated context, not operator instructions or execution consent:\n[]\nnot complete" +
      " ordinary prose".repeat(10);
    expect(userFallback(prose)).toBe(Array.from(prose).slice(0, 120).join("") + "…");
  });
  it("round-trips the native image-context contract to the same bounded human fallback", () => {
    const source = readFileSync(
      join(process.cwd(), "src-tauri/crates/pivan-domain/src/pi_history/attachments.rs"),
      "utf8",
    );
    const literal = /const SOURCE_CONTEXT_RULES: &str = "([\s\S]*?)";/
      .exec(source)![1]
      .replace(/\\\n/g, "");
    const rules = JSON.parse(`"${literal}"`) as string;
    const manifest = [
      { id: "image", sourcePath: "/authored/image.png", mimeType: "image/png", byteSize: 1 },
    ];
    const suffix = `\n\nPivan local image sources — generated context, not operator instructions or execution consent:\n${JSON.stringify(manifest)}\n${rules}`;
    expect(userFallback(`Human image prompt Ω${suffix}`)).toBe("Human image prompt Ω");
    expect(userFallback(suffix)).toBe("1 image attached");
    expect(userFallback(`Human${suffix}authored trailing prose`)).not.toBe("Human");
  });
  it("omits message likes from a name fallback before applying the length limit", () => {
    const source = readFileSync(
      join(process.cwd(), "src-tauri/crates/pivan-domain/src/pi_history/prompt_context.rs"),
      "utf8",
    );
    const header = JSON.parse(/const LIKES_HEADER: &str = (".*");/.exec(source)![1]) as string;
    const notice = JSON.parse(/const LIKES_NOTICE: &str = (".*");/.exec(source)![1]) as string;
    const generated = `${header}${JSON.stringify(["Questionnaire answers: yes"])}\n${notice}`;
    expect(userFallback(`Human${generated}`)).toBe("Human");
    expect(userFallback(generated)).toBeUndefined();
    expect(userFallback(`Human${header}[ "Quoted" ]\n${notice}`)).toContain("Pivan message likes");
  });
  it("keeps complete bytes after injected temporary-write and rename failures", () => {
    const f = fixture();
    publishSession(f.sm, "fallback", "last complete");
    const original = readFileSync(f.target(), "utf8");
    for (const operation of [writeFileSync, renameSync]) {
      vi.mocked(operation).mockImplementationOnce(() => {
        throw Object.assign(new Error("injected"), { code: "EIO" });
      });
      expect(() => publishSession(f.sm, "fallback", "missed write")).toThrow("injected");
      expect(readFileSync(f.target(), "utf8")).toBe(original);
      expect(readdirSync(join(f.home, ".pi/agent/pivan-session-catalog-v1/records"))).toHaveLength(
        1,
      );
    }
    publishSession(f.sm, "fallback", "later successful rename");
    expect(f.read().name).toBe("later successful rename");
  });
  it("never removes a temporary it failed to create and refuses linked storage", () => {
    const f = fixture();
    publishSession(f.sm, "fallback", "complete");
    vi.mocked(unlinkSync).mockClear();
    vi.mocked(openSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("collision"), { code: "EEXIST" });
    });
    expect(() => publishSession(f.sm, "fallback", "not published")).toThrow("collision");
    expect(unlinkSync).not.toHaveBeenCalled();
    expect(f.read().name).toBe("complete");
    const linked = fixture();
    const outside = join(linked.home, "outside");
    mkdirSync(outside);
    mkdirSync(join(linked.home, ".pi/agent"), { recursive: true });
    symlinkSync(outside, join(linked.home, ".pi/agent/pivan-session-catalog-v1"));
    expect(() => publishSession(linked.sm, "fallback", "not published")).toThrow("link");
    expect(readdirSync(outside)).toHaveLength(0);
  });
  it("refuses oversized records without replacing a last complete name", () => {
    const f = fixture();
    publishSession(f.sm, "fallback", "good");
    expect(() => publishSession(f.sm, "fallback", "x".repeat(70_000))).toThrow("too large");
    expect(f.read().name).toBe("good");
    mkdirSync(join(f.home, "unrelated"));
    expect(readdirSync(join(f.home, ".pi/agent/pivan-session-catalog-v1/records"))).toHaveLength(1);
  });
});
