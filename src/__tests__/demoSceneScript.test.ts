import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const script = join(repoRoot, "scripts/demo_scene.mjs");
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function workspace() {
  const folder = mkdtempSync(join(tmpdir(), "pivan demo scene "));
  folders.push(folder);
  return folder;
}

function run(args: string[], env: Record<string, string> = {}) {
  const clean = { ...process.env, ...env };
  delete clean.PIVAN_TASK_PATH;
  return spawnSync("node", [script, ...args], { encoding: "utf8", env: clean, timeout: 60_000 });
}

function write(folder: string, name: string, value: unknown) {
  const file = join(folder, name);
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

const scene = { schemaVersion: 1, steps: [{ capture: "shot" }] };

describe("demo scene CLI", () => {
  it("checks every committed scene against the base mock without launching anything", () => {
    const result = run(["--check", ...scenes()]);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("demo scenes valid: 10");
    expect(result.status).toBe(0);
  });

  it("refuses an invalid scene naming the file and the field", () => {
    const file = write(workspace(), "bad-bridge.json", {
      schemaVersion: 1,
      steps: [{ bridge: "dispatch", selector: "x" }, { capture: "a" }],
    });
    const result = run(["--check", file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${file}: $.steps[0].bridge:`);
  });

  it("refuses malformed JSON and a bad scene file name", () => {
    const folder = workspace();
    const malformed = run(["--check", write(folder, "broken.json", "{")]);
    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toMatch(/broken\.json: \$: invalid JSON/);
    const named = run(["--check", write(folder, "Bad Name.json", scene)]);
    expect(named.status).toBe(1);
    expect(named.stderr).toContain("(file name)");
  });

  it("refuses overlay files that are missing, symlinked or oversized", () => {
    const folder = workspace();
    const withOverlay = (overlay: string) =>
      write(folder, "variant.json", { ...scene, mock: { overlays: [overlay] } });
    const missing = run(["--check", withOverlay("absent.json")]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/\$\.mock\.overlays\[0\]: .*absent\.json: cannot read/);

    const real = write(folder, "real.json", { schema: "pivan.demo-overlay.v1" });
    symlinkSync(real, join(folder, "link.json"));
    const linked = run(["--check", withOverlay("link.json")]);
    expect(linked.status).toBe(1);
    expect(linked.stderr).toContain("symlinks are not accepted");

    write(folder, "big.json", " ".repeat(2 * 1024 * 1024 + 1));
    const big = run(["--check", withOverlay("big.json")]);
    expect(big.status).toBe(1);
    expect(big.stderr).toContain("exceeds the 2097152-byte limit");
  });

  it("refuses an overlay that fails mock composition, naming the overlay", () => {
    const folder = workspace();
    write(folder, "wrong.json", {
      schema: "pivan.demo-overlay.v1",
      commands: { Bad: { value: 1 } },
    });
    const file = write(folder, "composed.json", { ...scene, mock: { overlays: ["wrong.json"] } });
    const result = run(["--check", file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("mock composition refused");
    expect(result.stderr).toContain("wrong.json");
  });

  it("refuses to overwrite an existing still before launching, and needs a destination", () => {
    const folder = workspace();
    const file = write(folder, "taken.json", scene);
    const out = join(folder, "out");
    mkdirSync(out);
    writeFileSync(join(out, "taken-shot.png"), "existing");
    const clash = run([file, "--scratch", folder, "--out", out]);
    expect(clash.status).toBe(1);
    expect(clash.stderr).toContain(`refusing to overwrite ${join(out, "taken-shot.png")}`);
    const noOut = run([file, "--scratch", folder]);
    expect(noOut.status).toBe(2);
    expect(noOut.stderr).toContain("--scratch requires --out");
    const noTask = run([file]);
    expect(noTask.status).toBe(2);
    expect(noTask.stderr).toContain("--task-path");
  });

  it("stages managed runs in the registered disposable category and stops before launch when it cannot be allocated", () => {
    const folder = workspace();
    const file = write(folder, "managed.json", scene);
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    const bin = join(folder, "bin");
    mkdirSync(bin);
    const log = join(folder, "harness.log");
    // Fake pivan-harness: records each call and answers task-scratch with the fixture scratch.
    writeFileSync(
      join(bin, "pivan-harness"),
      [
        "#!/bin/sh",
        'echo "$*" >> "$HARNESS_LOG"',
        'case "$*" in',
        '  *"--category disposable"*)',
        '    if [ -n "$FAIL_DISPOSABLE" ]; then echo "refused" >&2; exit 3; fi',
        '    if [ -n "$EMPTY_DISPOSABLE" ]; then exit 0; fi',
        '    printf "%s\\n" "$SCRATCH" ;;',
        '  *) printf "%s\\n" "$SCRATCH" ;;',
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const env = { PATH: `${bin}:${process.env.PATH}`, HARNESS_LOG: log, SCRATCH: scratch };
    const taskPath = join(folder, "task");

    const empty = run([file, "--task-path", taskPath], { ...env, EMPTY_DISPOSABLE: "1" });
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("could not allocate the registered disposable scratch category");
    expect(readFileSync(log, "utf8")).toContain(
      `task-scratch path ${taskPath} --category disposable --create`,
    );
    expect(readdirSync(scratch)).toEqual([]);

    const failed = run([file, "--task-path", taskPath], { ...env, FAIL_DISPOSABLE: "1" });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("refused");
    expect(readdirSync(scratch)).toEqual([]);
  });

  it("rejects bad usage with exit 2", () => {
    expect(run([]).status).toBe(2);
    expect(run(["--bogus", "x.json"]).stderr).toContain("unknown option --bogus");
    expect(run(["x.json", "--timeout", "0"]).stderr).toContain("--timeout");
  });
});

function scenes(): string[] {
  const result = spawnSync("ls", [join(repoRoot, "demo/scenes")], { encoding: "utf8" });
  return result.stdout
    .split("\n")
    .filter((name) => name.endsWith(".json"))
    .map((name) => join(repoRoot, "demo/scenes", name));
}
