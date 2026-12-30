// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inferBashReads } from "../piExtensions/bashReadEstimate";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pivan-bash-reads-")));
  roots.push(root);
  writeFileSync(join(root, "ten.txt"), text(1, 10));
  writeFileSync(join(root, "no-newline.txt"), "a\nbb\nccc");
  writeFileSync(join(root, "empty.txt"), "");
  mkdirSync(join(root, "dir"));
  writeFileSync(join(root, "dir/b.md"), "bee\n");
  writeFileSync(join(root, "dir/a.md"), "ay\n");
  writeFileSync(join(root, "dir/.hidden.md"), "hidden\n");
  symlinkSync(join(root, "ten.txt"), join(root, "link.txt"));
  return root;
}
function text(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => `L${from + i}\n`).join("");
}
type Output = { text: string; truncated?: boolean; failed?: boolean };
async function reads(root: string, command: string, output: Output) {
  const details = await inferBashReads(command, { cwd: root }, parserRoot, {
    truncated: false,
    failed: false,
    ...output,
  });
  return details?.reads ?? [];
}
async function run(root: string, command: string) {
  let output: string;
  let failed = false;
  try {
    output = execFileSync("/bin/bash", ["-c", command], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (error) {
    output = (error as { stdout: string }).stdout;
    failed = true;
  }
  return reads(root, command, { text: output, failed });
}
const sizes = async (root: string, command: string) =>
  (await run(root, command)).map((read) => [
    read.path.slice(root.length + 1),
    read.bytes,
    read.startLine,
    read.endLine,
  ]);

describe("inferBashReads estimation", () => {
  it("measures whole files, ranges, heads and tails against the output", async () => {
    const root = fixture();
    expect(
      await sizes(
        root,
        "cat ten.txt; sed -n 2,3p ten.txt; sed -n '1p;9,$p' ten.txt; head -n 50 ten.txt; tail -n 2 ten.txt; head -c 4 ten.txt; tail -c +28 ten.txt",
      ),
    ).toEqual([
      ["ten.txt", 31, null, null],
      ["ten.txt", 6, 2, 3],
      ["ten.txt", 10, null, null],
      ["ten.txt", 31, 1, 10],
      ["ten.txt", 7, 9, 10],
      ["ten.txt", 4, 1, 2],
      ["ten.txt", 4, 10, 10],
    ]);
    expect(await sizes(root, "sed -n 3p no-newline.txt; cat empty.txt; echo ok")).toEqual([
      ["no-newline.txt", 3, 3, 3],
      ["empty.txt", 0, null, null],
    ]);
  });

  it("applies the filters that follow a read", async () => {
    const root = fixture();
    expect(await sizes(root, "cat ten.txt | head -3")).toEqual([["ten.txt", 9, 1, 3]]);
    expect(await sizes(root, "nl -ba ten.txt | sed -n 4,5p")).toEqual([["ten.txt", 20, 4, 5]]);
    expect(await sizes(root, "cat -n ten.txt | tail -n 1")).toEqual([["ten.txt", 11, 10, 10]]);
    expect(await sizes(root, "cat ten.txt no-newline.txt | head -12")).toEqual([
      ["ten.txt", 31, 1, 10],
      ["no-newline.txt", 5, 1, 2],
    ]);
    expect(await sizes(root, "{ cat ten.txt; cat no-newline.txt; } | head -2")).toEqual([
      ["ten.txt", 6, 1, 2],
    ]);
  });

  it("cuts by characters or by bytes, whichever the output shows", async () => {
    const root = fixture();
    writeFileSync(join(root, "wide.txt"), "éééé\n");
    for (const [output, bytes] of [
      ["éé\n", 5],
      ["é\n", 3],
    ] as const)
      expect(await reads(root, "cut -c1-2 wide.txt", { text: output })).toMatchObject([{ bytes }]);
    expect(await sizes(root, "cut -c2 ten.txt | head -2")).toEqual([["ten.txt", 4, 1, 2]]);
  });

  it("keeps the part that survived a clipped front", async () => {
    const root = fixture();
    const output = { text: `${text(8, 10)}\n[Showing lines 8-10 of 10.]`, truncated: true };
    expect(await reads(root, "cat ten.txt", output)).toMatchObject([
      { bytes: 10, startLine: null, endLine: null, lines: 3 },
    ]);
    expect(await reads(root, "sed -n 1,10p ten.txt", output)).toMatchObject([
      { bytes: 10, startLine: 8, endLine: 10, lines: 3 },
    ]);
    expect(await reads(root, "cat ten.txt", { text: output.text })).toEqual([]);
  });

  it("gives no row for a branch that did not run or a read that failed", async () => {
    const root = fixture();
    expect(await sizes(root, "cat ten.txt || cat no-newline.txt")).toEqual([
      ["ten.txt", 31, null, null],
    ]);
    expect(await sizes(root, "if false; then cat ten.txt; fi; echo done")).toEqual([]);
    expect(await sizes(root, "cat ten.txt; grep -q nothing ten.txt")).toEqual([
      ["ten.txt", 31, null, null],
    ]);
    expect(await sizes(root, "cat missing.txt dir link.txt; cat dir/a.md")).toEqual([
      ["dir/a.md", 3, null, null],
    ]);
    expect(await reads(root, "cat ten.txt", { text: "denied", failed: true })).toEqual([]);
  });

  it("never counts the same output twice", async () => {
    const root = fixture();
    expect(await reads(root, "cat ten.txt; cat ten.txt", { text: text(1, 10) })).toHaveLength(1);
    expect(await sizes(root, "cat ten.txt; cat ten.txt")).toHaveLength(2);
  });

  it("leaves the size unknown only for a read that surely ran", async () => {
    const root = fixture();
    const big = join(root, "big.txt");
    execFileSync("/usr/bin/truncate", ["-s", String(4 * 1024 * 1024 + 1), big]);
    const command = "cat big.txt; sed -n 1,5p big.txt; sed -n '/L2/,/L3/p' ten.txt";
    expect(await reads(root, command, { text: "" })).toEqual([
      { path: big, command: "cat", startLine: null, endLine: null, bytes: null, lines: null },
      { path: big, command: "sed", startLine: 1, endLine: 5, bytes: null, lines: null },
      {
        path: join(root, "ten.txt"),
        command: "sed",
        startLine: null,
        endLine: null,
        bytes: null,
        lines: null,
      },
    ]);
    expect(await reads(root, command, { text: "", failed: true })).toEqual([]);
    expect(await reads(root, "true || cat big.txt", { text: "" })).toEqual([]);
  });

  it("expands globs in shell order, skipping hidden files", async () => {
    const root = fixture();
    expect(await sizes(root, "cat dir/*.md")).toEqual([
      ["dir/a.md", 3, null, null],
      ["dir/b.md", 4, null, null],
    ]);
    expect(await sizes(root, "cat dir/{b,a}.md")).toEqual([
      ["dir/b.md", 4, null, null],
      ["dir/a.md", 3, null, null],
    ]);
    expect(await sizes(root, 'for f in d*/?.md; do echo "$f"; head -1 "$f"; done')).toEqual([
      ["dir/a.md", 3, 1, 1],
      ["dir/b.md", 4, 1, 1],
    ]);
  });

  it("reads files shown from a git revision", async () => {
    const root = fixture();
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
    git("init", "-q");
    git("add", "ten.txt", "dir/a.md");
    git("commit", "-qm", "fixture");
    writeFileSync(join(root, "ten.txt"), "changed\n");
    expect(await sizes(root, "git show HEAD:ten.txt | head -2")).toEqual([["ten.txt", 6, 1, 2]]);
    expect(await sizes(root, "cd dir; git show HEAD:./a.md; git -C .. show HEAD:ten.txt")).toEqual([
      ["dir/a.md", 3, null, null],
      ["ten.txt", 31, null, null],
    ]);
    expect(await sizes(root, "git show HEAD:dir; git show HEAD:absent; echo")).toEqual([]);
  });

  it("resolves against the origin cwd and bound values", async () => {
    const root = fixture();
    const details = await inferBashReads(
      'cd "$PIVAN_SOURCE_WORKTREE"; sed -n 1,2p ten.txt; cat missing.txt',
      { cwd: "/", values: { PIVAN_SOURCE_WORKTREE: root } },
      parserRoot,
      { text: text(1, 2), truncated: false, failed: true },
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
    const output = { text: text(1, 10), truncated: false, failed: false };
    const infer = (command: string, cwd: string | undefined, parser = parserRoot) =>
      inferBashReads(command, cwd ? { cwd } : undefined, parser, output);
    expect(await infer("cat ten.txt", undefined)).toBeUndefined();
    expect(await infer("cat ten.txt", root, join(root, "none"))).toBeUndefined();
    expect(await infer("ls", root)).toBeUndefined();
    expect(await infer("cat ten.txt | wc", root)).toBeUndefined();
  });
});
