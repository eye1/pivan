// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseShell } from "../piExtensions/toolBoundaryParser";
import { recognizeBashReads, type BashReadContext } from "../piExtensions/bashReadInference";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");

async function reads(command: string, context: Partial<BashReadContext> = {}) {
  const parsed = await parseShell(command, parserRoot);
  if (parsed.outcome !== "parsed") throw new Error(parsed.reasonCode);
  return recognizeBashReads(parsed.root, { cwd: "/start", literals: {}, ...context });
}
const paths = async (command: string, context?: Partial<BashReadContext>) =>
  (await reads(command, context)).map((read) => read.path);
const steps = async (command: string) =>
  (await reads(command)).map((read) => [
    ...read.steps,
    ...read.filters.flatMap((filter) => filter.steps),
  ]);
const lines = (...ranges: Array<[number, number | "$"]>) => ({ kind: "lines", ranges });

describe("recognizeBashReads", () => {
  it("tracks cd, assignments and aliases across chains and newlines", async () => {
    expect(await paths("W=/repo/wt; cd $W; sed -n 1,60p src/a.ts; cat src/b.ts")).toEqual([
      "/repo/wt/src/a.ts",
      "/repo/wt/src/b.ts",
    ]);
    expect(await paths("cd /a && cat x && cd b && head -n 5 y")).toEqual(["/a/x", "/a/b/y"]);
    expect(await paths("cd /a\ncat x\ncat ../y ./z/../w")).toEqual(["/a/x", "/y", "/a/w"]);
    expect(await paths("D=/d; export E=/e; cat $D/x $E/y")).toEqual(["/d/x", "/e/y"]);
    expect(
      await paths("cat /alias/dir/a /other/b", { pathAliases: { "/alias": "/real" } }),
    ).toEqual(["/real/dir/a", "/other/b"]);
    expect(await paths("# read it\ncat a # trailing")).toEqual(["/start/a"]);
    expect(await paths("cat a", { cwd: "relative" })).toEqual([]);
  });

  it("states the steps of every supported command form", async () => {
    const forms: Array<[string, unknown[]]> = [
      ["cat a", []],
      ["cat -n a", [{ kind: "number", blanks: true }]],
      ["nl -ba a", [{ kind: "number", blanks: true }]],
      ["nl a", [{ kind: "number", blanks: false }]],
      ["head a", [lines([1, 10])]],
      ["head -n 40 a", [lines([1, 40])]],
      ["head -n40 a", [lines([1, 40])]],
      ["head -40 a", [lines([1, 40])]],
      ["head -c 100 a", [{ kind: "headBytes", count: 100 }]],
      ["tail -n 7 a", [{ kind: "tail", count: 7 }]],
      ["tail -7 a", [{ kind: "tail", count: 7 }]],
      ["tail -n +7 a", [lines([7, "$"])]],
      ["tail -c 100 a", [{ kind: "tailBytes", count: 100 }]],
      ["tail -c +100 a", [{ kind: "fromByte", byte: 100 }]],
      ["cut -c1-80 a", [{ kind: "cut", from: 1, to: 80 }]],
      ["cut -c 5- a", [{ kind: "cut", from: 5, to: "$" }]],
      ["sed -n 5p a", [lines([5, 5])]],
      ["sed -n '1,20p;40,$p' a", [lines([1, 20], [40, "$"])]],
      ["sed -n -e 1,2p -e 9p a", [lines([1, 2], [9, 9])]],
      ["sed -n '/^## Usage/,/^## /p' a", [{ kind: "section" }]],
      ["sed -n '/start/,+30p' a", [{ kind: "section" }]],
      ["awk 'NR>=3 && NR<=9' a", [lines([3, 9])]],
      ["awk 'NR==4' a", [lines([4, 4])]],
      ["awk 'NR>5 && NR<8 {print}' a", [lines([6, 7])]],
    ];
    for (const [command, expected] of forms) {
      expect(await paths(command), command).toEqual(["/start/a"]);
      expect(await steps(command), command).toEqual([expected]);
    }
  });

  it("takes the read from the first stage and filters from the later ones", async () => {
    expect(await steps("nl -ba a | sed -n 10,20p | head -3")).toEqual([
      [{ kind: "number", blanks: true }, lines([10, 20]), lines([1, 3])],
    ]);
    expect(await steps("cat a 2>&1 | tee copy | cut -c1-20")).toEqual([
      [{ kind: "cut", from: 1, to: 20 }],
    ]);
    const [first, second] = await reads("{ cat a; cat b; } | head -50");
    expect(first.filters).toEqual(second.filters);
    expect(await paths("cat a | head; cat b 2>/dev/null")).toEqual(["/start/a", "/start/b"]);
    expect(await paths("echo x | cat b")).toEqual(["/start/b"]);
    for (const command of [
      "cat a | grep x",
      "cat a | rg x | head",
      "head -50 a | wc -l",
      "cat a | sed s/x/y/",
      "cat a | python3 -c 1",
      "cat a | head > copy",
      "grep x a",
      "rg x a | head",
      "wc -l a",
    ])
      expect(await paths(command), command).toEqual([]);
  });

  it("pipes and redirects only the last command of a chain", async () => {
    expect(await steps("cat a && cat b 2>/dev/null | head -3")).toEqual([[], [lines([1, 3])]]);
    expect(await paths("cd /x && cat b 2>&1 | head; cat c")).toEqual(["/x/b", "/x/c"]);
    expect(await paths("cat a && cat b 2>&1 | grep x")).toEqual(["/start/a"]);
  });

  it("ignores writes, edits and captured text", async () => {
    for (const command of [
      "cat a > copy",
      "cat a >> copy",
      "cat a &> log",
      "{ cat a; cat b; } > all",
      "for f in a b; do cat $f; done > all",
      "cat > new <<'EOF'\nx\nEOF",
      "cat <<EOF\nx\nEOF",
      "sed -i 1d a",
      "sed -n '/x/p' a",
      "sed 's/x/y/' a",
      "awk '{print $1}' a",
      "x=$(cat a)",
      "echo $(cat a)",
      "cat `echo a`",
      "cat -",
      "cat -A a",
      "head -n -3 a",
      "python3 -c 'open(\"a\").read()'",
      "f() { cat a; }",
    ])
      expect(await paths(command), command).toEqual([]);
    expect(await paths("cat a > copy && cat b")).toEqual(["/start/b"]);
    expect(await paths("cd /x && cat a > copy; cat b")).toEqual(["/x/b"]);
    expect(await paths("cat <<EOF > new && cat b\nx\nEOF")).toEqual(["/start/b"]);
    expect(await paths("cat a 2>/dev/null; cat b >&2; cat c >/dev/stdout")).toEqual([
      "/start/a",
      "/start/b",
      "/start/c",
    ]);
    expect(await paths("head -5 < a; cat < b")).toEqual(["/start/a", "/start/b"]);
  });

  it("follows groups, branches and loops, marking what may not have run", async () => {
    const view = async (command: string) =>
      (await reads(command)).map((read) => [read.path, read.conditional]);
    expect(await view("cat a || cat b")).toEqual([
      ["/start/a", false],
      ["/start/b", true],
    ]);
    expect(await view("if [ -f a ]; then cat a; else cat b; fi; cat c")).toEqual([
      ["/start/a", true],
      ["/start/b", true],
      ["/start/c", false],
    ]);
    expect(await view("case $x in a) cat a;; *) cat b;; esac")).toEqual([
      ["/start/a", true],
      ["/start/b", true],
    ]);
    expect(await view("[ -f a ] && cat a; ! cat b; { cat c; }")).toEqual([
      ["/start/a", false],
      ["/start/b", false],
      ["/start/c", false],
    ]);
    expect(await paths("(cd /x && X=/y && cat a); cat b $X/c")).toEqual(["/x/a", "/start/b"]);
    expect(await paths('for f in a b; do echo $f; cat "d/$f.md"; done')).toEqual([
      "/start/d/a.md",
      "/start/d/b.md",
    ]);
    expect(await paths('ls | while read -r f; do cat "$f"; cat fixed; done')).toEqual([
      "/start/fixed",
    ]);
    expect(await paths("for f in $(ls); do cat $f; cat fixed; done")).toEqual(["/start/fixed"]);
  });

  it("drops only the reads that depend on an unknown cwd or variable", async () => {
    expect(await paths("cat $UNBOUND/x; cat ok")).toEqual(["/start/ok"]);
    expect(await paths("cat a $UNBOUND b")).toEqual(["/start/a", "/start/b"]);
    expect(await paths("D=/d; unset D; cat $D/x")).toEqual([]);
    expect(await paths("cd $UNBOUND; cat a /abs")).toEqual(["/abs"]);
    expect(await paths("cd -; cat a")).toEqual([]);
    expect(await paths("pushd /x; cat a")).toEqual([]);
    expect(await paths("cd /x || cd /y; cat a; cat /abs")).toEqual(["/abs"]);
    expect(await paths("if t; then D=/d; fi; cat $D/x; cat ok")).toEqual(["/start/ok"]);
    expect(await paths("cd /x || exit 1; cat a")).toEqual(["/x/a"]);
  });

  it("expands the values it is given or can work out", async () => {
    const literals = {
      HOME: "/home/u",
      PIVAN_TASK_PATH: "/ws/task",
      PIVAN_TASK_SCRATCH: "/ws/scratch",
    };
    const found = (command: string) => paths(command, { literals });
    expect(await found('cat ${PIVAN_TASK_PATH}/a "${PIVAN_TASK_PATH:?}/b" ~/c')).toEqual([
      "/ws/task/a",
      "/ws/task/b",
      "/home/u/c",
    ]);
    expect(await found("R=${UNSET:-/fallback}; cat $R/a; cat ${HOME:-/other}/b")).toEqual([
      "/home/u/b",
    ]);
    expect(await found("cat $PWD/a $(pwd)/b")).toEqual(["/start/a", "/start/b"]);
    expect(
      await found(
        'S=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create); cat $S/log; ' +
          'cat "$(pivan-harness task-scratch path $PIVAN_TASK_PATH --category evidence)/x"',
      ),
    ).toEqual(["/ws/scratch/log", "/ws/scratch/evidence/x"]);
    expect(await found("cat $(pivan-harness task-scratch path /other/task)/x")).toEqual([]);
    expect(await found("a=docs; b=guide; cat $a/$b.md")).toEqual(["/start/docs/guide.md"]);
    expect(await paths("cat $P/a", { literals: { P: "/with space" } })).toEqual([]);
    expect(await paths('cat "$P/a"', { literals: { P: "/with space" } })).toEqual([
      "/with space/a",
    ]);
  });

  it("returns glob patterns for matched names and keeps quoted characters literal", async () => {
    const view = async (command: string) =>
      (await reads(command)).map((read) => [read.path, read.glob]);
    expect(await view("cat *.md docs/{a,b}.txt 'x*y'")).toEqual([
      ["/start/*.md", true],
      ["/start/docs/{a,b}.txt", true],
      ["/start/x*y", false],
    ]);
    expect(await view('cat "app/[id]"/*.tsx')).toEqual([["/start/app/\\[id\\]/*.tsx", true]]);
    expect(await view("cd epics/T1-*; cat plan.md")).toEqual([["/start/epics/T1-*/plan.md", true]]);
    expect(await view('d=$(ls -d T2-*); cat "$d/plan.md"')).toEqual([
      ["/start/T2-*/plan.md", true],
    ]);
    expect(await view('cat "$(ls notes/*.md | tail -1)"')).toEqual([["/start/notes/*.md", true]]);
    expect(await view('for f in src/*.ts; do head -5 "$f"; done')).toEqual([
      ["/start/src/*.ts", true],
    ]);
    expect(await view('p=*.md; cat "$p"; cat $p')).toEqual([
      ["/start/*.md", false],
      ["/start/*.md", true],
    ]);
  });

  it("reads files shown from git revisions", async () => {
    const view = async (command: string) =>
      (await reads(command)).map((read) => [read.command, read.git]);
    expect(await view("git -C /repo show origin/main:src/a.ts | sed -n 1,9p")).toEqual([
      ["git show", { directory: "/repo", object: "origin/main:src/a.ts" }],
    ]);
    expect(await view("R=HEAD; cd sub; git --no-pager show $R:./b")).toEqual([
      ["git show", { directory: "/start/sub", object: "HEAD:./b" }],
    ]);
    for (const command of [
      "git show HEAD",
      "git show --stat HEAD~1 -- src/a.ts",
      "git log --format=%h:%s",
      "git cat-file -s HEAD:a",
      "git show $UNBOUND:a",
      "git show HEAD:a | grep x",
      "GIT_DIR=/x git show HEAD:a",
    ])
      expect(await view(command), command).toEqual([]);
  });

  it("bounds operands and loop items", async () => {
    const names = (count: number) => Array.from({ length: count }, (_, i) => `f${i}`).join(" ");
    expect(await paths(`cat ${names(33)}`)).toEqual([]);
    expect(await paths(`cat ${names(32)}`)).toHaveLength(32);
    expect(await paths(`for f in ${names(65)}; do cat $f; done`)).toEqual([]);
  });
});
