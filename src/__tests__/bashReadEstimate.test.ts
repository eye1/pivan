// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inferBashReads } from "../piExtensions/bashReadEstimate";

const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pivan-bash-reads-")));
  roots.push(root);
  writeFileSync(
    join(root, "ten.txt"),
    Array.from({ length: 10 }, (_, i) => `L${i + 1}`).join("\n") + "\n",
  );
  writeFileSync(join(root, "no-newline.txt"), "a\nbb\nccc");
  writeFileSync(join(root, "empty.txt"), "");
  mkdirSync(join(root, "dir"));
  symlinkSync(join(root, "ten.txt"), join(root, "link.txt"));
  return root;
}
async function reads(root: string, command: string) {
  return (await inferBashReads(command, { cwd: root }, parserRoot))?.reads ?? [];
}

describe("inferBashReads estimation", () => {
  it("measures whole files, line ranges, heads and tails", async ({ onTestFinished }) => {
    const parserClock = vi.spyOn(performance, "now").mockReturnValue(0);
    onTestFinished(() => {
      parserClock.mockRestore();
    });
    const root = fixture();
    const path = join(root, "ten.txt");
    const result = await reads(
      root,
      "cat ten.txt; sed -n 2,3p ten.txt; sed -n '1p;9,$p' ten.txt; head -n 50 ten.txt; tail -n 2 ten.txt; awk 'NR>=20 && NR<=30' ten.txt",
    );
    expect(result).toEqual([
      { path, command: "cat", startLine: null, endLine: null, bytes: 31, lines: 10 },
      { path, command: "sed", startLine: 2, endLine: 3, bytes: 6, lines: 2 },
      { path, command: "sed", startLine: 1, endLine: 10, bytes: 10, lines: 3 },
      { path, command: "head", startLine: 1, endLine: 50, bytes: 31, lines: 10 },
      { path, command: "tail", startLine: 9, endLine: 10, bytes: 7, lines: 2 },
      { path, command: "awk", startLine: 20, endLine: 30, bytes: 0, lines: 0 },
    ]);
  });

  it("counts a final line without a newline and empty files", async () => {
    const root = fixture();
    const result = await reads(root, "sed -n 3p no-newline.txt; cat empty.txt");
    expect(result.map((read) => [read.bytes, read.lines])).toEqual([
      [3, 1],
      [0, 0],
    ]);
  });

  it("drops missing, directory and symlinked operands but keeps the rest", async () => {
    const root = fixture();
    const result = await reads(root, "cat missing.txt dir link.txt; cat ten.txt");
    expect(result.map((read) => read.path)).toEqual([join(root, "ten.txt")]);
    expect(await reads(root, "cat missing.txt dir link.txt")).toEqual([]);
  });

  it("keeps whole-file sizes but reports unknown ranges above the read cap", async () => {
    const root = fixture();
    const big = join(root, "big.txt");
    execFileSync("/usr/bin/truncate", ["-s", String(4 * 1024 * 1024 + 1), big]);
    expect(await reads(root, "cat big.txt; sed -n 1,5p big.txt")).toEqual([
      {
        path: big,
        command: "cat",
        startLine: null,
        endLine: null,
        bytes: 4 * 1024 * 1024 + 1,
        lines: null,
      },
      { path: big, command: "sed", startLine: 1, endLine: 5, bytes: null, lines: null },
    ]);
  });

  it("resolves against the origin cwd and bound values", async () => {
    const root = fixture();
    const details = await inferBashReads(
      'cd "$PIVAN_SOURCE_WORKTREE"; sed -n 1,2p ten.txt; cat missing.txt',
      { cwd: "/", values: { PIVAN_SOURCE_WORKTREE: root } },
      parserRoot,
    );
    expect(details).toEqual({
      schemaVersion: 1,
      reads: [
        {
          path: join(root, "ten.txt"),
          command: "sed",
          startLine: 1,
          endLine: 2,
          bytes: 6,
          lines: 2,
        },
      ],
    });
  });

  it("yields nothing without origin, parser or recognised reads", async () => {
    const root = fixture();
    expect(await inferBashReads("cat ten.txt", undefined, parserRoot)).toBeUndefined();
    expect(await inferBashReads("cat ten.txt", { cwd: root }, join(root, "none"))).toBeUndefined();
    expect(await inferBashReads("ls", { cwd: root }, parserRoot)).toBeUndefined();
    expect(await inferBashReads("cat ten.txt | wc", { cwd: root }, parserRoot)).toBeUndefined();
  });
});
