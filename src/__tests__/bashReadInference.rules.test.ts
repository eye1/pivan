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

describe("recognizeBashReads", () => {
  it("resolves the T0435 chain under the cd target with each range", async () => {
    const result = await reads(
      "W=/repo/wt; cd $W; sed -n 1,60p src/lib/ai/debug-types.ts; cat src/lib/diagnostics/provider-failure.ts; cat src/lib/ai/provider-errors.ts",
    );
    expect(result).toEqual([
      {
        path: "/repo/wt/src/lib/ai/debug-types.ts",
        command: "sed",
        range: { kind: "lines", ranges: [[1, 60]] },
      },
      {
        path: "/repo/wt/src/lib/diagnostics/provider-failure.ts",
        command: "cat",
        range: { kind: "whole" },
      },
      { path: "/repo/wt/src/lib/ai/provider-errors.ts", command: "cat", range: { kind: "whole" } },
    ]);
  });

  it("tracks cd through && lists and newline-separated commands", async () => {
    expect(await paths("cd /a && cat x && cd b && head -n 5 y")).toEqual(["/a/x", "/a/b/y"]);
    expect(await paths("cd /a\ncat x\ncat ../y")).toEqual(["/a/x"]);
    expect(await paths("cat rel")).toEqual(["/start/rel"]);
  });

  it("recognises every supported command form", async () => {
    const forms: Array<[string, unknown]> = [
      ["cat a b", { kind: "whole" }],
      ["nl -ba a", { kind: "whole" }],
      ["nl a", { kind: "whole" }],
      ["head a", { kind: "lines", ranges: [[1, 10]] }],
      ["head -n 40 a", { kind: "lines", ranges: [[1, 40]] }],
      ["head -40 a", { kind: "lines", ranges: [[1, 40]] }],
      ["tail -n 7 a", { kind: "tail", count: 7 }],
      ["tail -7 a", { kind: "tail", count: 7 }],
      ["sed -n 5p a", { kind: "lines", ranges: [[5, 5]] }],
      [
        "sed -n '1,20p;40,$p' a",
        {
          kind: "lines",
          ranges: [
            [1, 20],
            [40, "$"],
          ],
        },
      ],
      [
        "sed -n -e 1,2p -e 9p a",
        {
          kind: "lines",
          ranges: [
            [1, 2],
            [9, 9],
          ],
        },
      ],
      ["awk 'NR>=3 && NR<=9' a", { kind: "lines", ranges: [[3, 9]] }],
      ["awk 'NR==4' a", { kind: "lines", ranges: [[4, 4]] }],
    ];
    for (const [command, range] of forms) {
      const result = await reads(command);
      expect(result.length, command).toBeGreaterThan(0);
      expect(result[0], command).toMatchObject({ path: "/start/a", range });
    }
    expect(await paths("cat a b")).toEqual(["/start/a", "/start/b"]);
  });

  it("handles quoted paths with spaces and bound literals", async () => {
    expect(await paths("cat 'with space/a.md' \"x y/b.md\"")).toEqual([
      "/start/with space/a.md",
      "/start/x y/b.md",
    ]);
    expect(
      await paths('cat "$PIVAN_TASK_PATH/plan.md" $PIVAN_TASK_PATH/trace.md', {
        literals: { PIVAN_TASK_PATH: "/ws/epics/E1-x/T1-y" },
      }),
    ).toEqual(["/ws/epics/E1-x/T1-y/plan.md", "/ws/epics/E1-x/T1-y/trace.md"]);
    expect(await paths("cat $P/a", { literals: { P: "/with space" } })).toEqual([]);
    expect(await paths('cat "$P/a"', { literals: { P: "/with space" } })).toEqual([
      "/with space/a",
    ]);
  });

  it("applies straight-line assignments and forgets unknown ones", async () => {
    expect(await paths("D=/d; export E=/e; cat $D/x $E/y")).toEqual(["/d/x", "/e/y"]);
    expect(await paths("cat $UNBOUND/x; cat ok")).toEqual(["/start/ok"]);
    expect(await paths("D=/d; unset D; cat $D/x")).toEqual([]);
  });

  it("maps proven physical aliases", async () => {
    expect(
      await paths("cat /alias/dir/a /other/b", { pathAliases: { "/alias": "/physical" } }),
    ).toEqual(["/physical/dir/a", "/other/b"]);
  });

  it("continues past unsupported commands but forgets an unknown cwd", async () => {
    expect(await paths("echo hi; cat a; grep -n x b; cat c")).toEqual(["/start/a", "/start/c"]);
    expect(await paths("cd $UNBOUND; cat a")).toEqual([]);
    expect(await paths("cd -; cat a")).toEqual([]);
    expect(await paths("pushd /x; cat a")).toEqual([]);
    expect(await paths("cd /x; cat /abs")).toEqual(["/abs"]);
  });

  it("rejects unsupported shapes for the whole call", async () => {
    for (const command of [
      "nl -ba f | sed -n 1,80p",
      "cat f > g",
      "cat f 2>/dev/null",
      "cat *.md",
      "cat a{1,2}",
      "echo $(cat f)",
      "cat `echo f`",
      "cat a || cat b",
      "cat a &",
      "(cat a)",
      "{ cat a; }",
      "for f in a; do cat $f; done",
      "if true; then cat a; fi",
      "cat <<EOF\nx\nEOF",
      "cat a; echo x | wc -l",
    ])
      expect(await paths(command), command).toEqual([]);
  });

  it("ignores unsupported options, stdin and shapes of individual commands", async () => {
    for (const command of [
      "cat -n a",
      "head -c 10 a",
      "nl -ba",
      "sed -i 1d a",
      "sed -n 1,5p a b",
      "sed -n '/x/p' a",
      "sed -n 9,2p a",
      "awk '{print}' a",
      "awk 'NR>=1 && NR<=2' a b",
      "cat -",
      "X=1 cat a",
      "cat ../escape",
    ])
      expect(await paths(command, { cwd: "/start" }), command).toEqual([]);
    expect(await paths("cat - a")).toEqual(["/start/a"]);
  });

  it("ignores comments and requires an absolute starting cwd", async () => {
    expect(await paths("# read it\ncat a # trailing")).toEqual(["/start/a"]);
    expect(await paths("cat a", { cwd: "relative" })).toEqual([]);
  });

  it("bounds operands per command", async () => {
    const many = Array.from({ length: 33 }, (_, i) => `f${i}`).join(" ");
    expect(await paths(`cat ${many}`)).toEqual([]);
    const max = Array.from({ length: 32 }, (_, i) => `f${i}`).join(" ");
    expect(await paths(`cat ${max}`)).toHaveLength(32);
  });
});
