// @vitest-environment node
import { beforeEach, expect, it } from "vitest";
import { resolve } from "node:path";
import { decideBaselineBash, decideBaselineTool } from "../piExtensions/toolBoundaryBaseline";
import { protectedHomeSuffixes } from "./factories/toolBoundaryLocations";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const parser = resolve("node_modules");
const ctx = {
  home: "/Users/synthetic",
  cwd: "/work",
  observeFilesystem: false,
  literals: {
    PIVAN_BUILTIN_SKILLS_ROOT:
      "/Users/synthetic/Library/Application Support/com.pivan.app/harness-skills/g/.agents/skills",
    PIVAN_TASK_PATH: "/work/epics/E0005/T1873",
    PIVAN_RECEIPT:
      "/Users/synthetic/Library/Application Support/com.pivan.app/task-created-receipts/a.json",
  },
};
it.each([
  "git diff HEAD~1",
  "git show X^",
  "awk '$2 ~ /re/' file",
  "node bridge.mjs --selector 'a ~ b'",
  "pivan-harness trace append trace.md --bullet '~11 MB ~/Library/Mail' --note '/Users/other/Documents'",
  "pivan-harness trace append trace.md --stdin <<'BODY'\n~11 MB ~/Library/Mail /Users/other/Documents\nBODY",
  "printf '%s' \"${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}\"",
  'cat "$PIVAN_RECEIPT"',
  "pgrep -fl '^/Users/synthetic/Library/Application Support/com.pivan.app'",
  'pgrep -f "$HOME/Documents"',
  "python3 <<'PY'\nfrom pathlib import Path\nPath.home()/'Library/Application Support/com.example'\nPY",
  'cd "$HOME" && ls Library/Logs',
  "ls ~/Library/Logs",
  'cd "$HOME" && pwd',
  "echo ~/Documents",
  "printf '%s' '~/Library/Mail'",
  "grep '~/Library/Mail' file",
  "rg -e '~/Documents' file",
  "find /work -name '~/Library/Mail'",
  "rg --max-depth 1 x ~",
  "ls ~",
  'cat <<< "~/Documents"',
  "python3 --version && cat <<'BODY'\n~/Documents\nBODY",
  "A=~/Documents; printf safe",
  "bash -c 'echo ~/Documents'",
  "cat 'x~y/z'",
  'ls "${PIVAN_REPOSITORIES_ROOT:-${HOME}/safe}"',
  'PIVAN_LITERAL=/work; cat "${PIVAN_LITERAL:-${HOME}/Documents}/x"',
  'cd "$HOME/Library" | cat Messages/x',
  "cat /work/.tools/README.md",
  "rg -n venv /work/.tools",
])("allows structural data/targeted access: %s", async (command) => {
  expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "allow" });
});
it.each(["rg", "grep", "sed", "awk", "wc", "cat"])(
  "allows bundled skill reads by %s",
  async (family) => {
    const command = `${family} ${["rg", "grep", "sed", "awk"].includes(family) ? "'^#' " : ""}'${ctx.literals.PIVAN_BUILTIN_SKILLS_ROOT}/task/SKILL.md'`;
    expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "allow" });
  },
);
it.each(protectedHomeSuffixes)("blocks all expansions of protected %s", async (suffix) => {
  for (const p of [
    `'/Users/synthetic/${suffix}/x'`,
    `~/${suffix.replace(/ /g, "\\ ")}/x`,
    `"$HOME/${suffix}/x"`,
    `"\${HOME}/${suffix}/x"`,
  ])
    expect(await decideBaselineBash(`cat ${p}`, ctx, parser)).toMatchObject({
      action: "block",
      reasonCode: "protected-location",
    });
});
it.each([
  "cat ~/safe/../Documents/x",
  'cd "$HOME/Library" && cat Messages/x',
  'X="$HOME/Library/Mail"; cat "$X/x"',
  'X="$HOME/Library"; cd "$X"; cat Messages/x',
  "cat < ~/Library/Messages/x",
  "echo safe > ~/Documents/x",
  "git -C ~/Documents status",
  'git -C "$HOME" show HEAD -- Documents/x',
  'unknown --file="$HOME/Documents/x"',
  'echo "$(cat ~/Library/Mail/x)"',
  "(cat ~/Documents/x)",
  "f() { cat ~/Documents/x; }; f",
  "bash -c 'cat ~/Documents/x'",
  "sh -c 'bash -c \"cat ~/Documents/x\"'",
  "python3 -c 'open(\"/Users/synthetic/Documents/x\")'",
  'node -e \'require("fs").readFileSync("~/Documents/x")\'',
  "python3 <<'PY'\nPath.home() / 'Library' / 'Messages'\nPY",
  "printf fixture | python3 <<'PY'\nPath.home() / 'Library' / 'Messages'\nPY",
  "node <<< 'process.env.HOME + \"/Documents/x\"'",
  "ls ~/Library/M*",
  "cat ~/Docu*/x",
  'cat "${PIVAN_MISSING:-${HOME}/Documents}/x"',
  'PIVAN_LITERAL=; cat "${PIVAN_LITERAL:-${HOME}/Documents}/x"',
  "python3 -c 'open(\"~/safe/../Documents/x\")'",
  "find / -name x",
  "rg x ~",
  'grep -r x "$HOME/Library"',
  "du -sh ~/Library/*",
  "ls -R ~",
  "ls ~/Library/*/x",
  "cat /Users/other/file",
  "find /work -exec cat ~/Documents/x \\;",
  "echo safe | cat ~/Documents/x",
  "cat <(cat ~/Documents/x)",
  "cp -R ~ /work/copy",
  "rsync ~ /work/copy",
  'cd "$HOME"; rg x',
  "cd; cat Documents/x",
  'cd "$HOME"; grep -r x',
  'cd "$HOME"; fd x',
  "rg --files ~",
  "grep -f /work/patterns ~ -r",
  "mdfind x",
  'node --eval=\'require("fs").readFileSync("~/Documents/x")\'',
  'unknown --config="$HOME/Documents/x"',
  'unknown --note "$HOME/Documents/x"',
  'find "$HOME/Library/Application Support"',
])("blocks actual protected/broad access: %s", async (command) => {
  expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "block" });
});
it("fallback is narrow, notified via result, and never drops protected literals", async () => {
  for (const p of [undefined, "/missing/parser"])
    expect(await decideBaselineBash("cat ~/Documents/x", ctx, p)).toMatchObject({
      action: "block",
      reasonCode: "fallback-protected-literal",
      fallback: "parser-unavailable",
    });
  expect(await decideBaselineBash("'unterminated ~/Documents/x", ctx, parser)).toMatchObject({
    action: "block",
    reasonCode: "fallback-protected-literal",
    fallback: "parse-error",
  });
  expect(await decideBaselineBash("git diff HEAD~1", ctx)).toMatchObject({
    action: "allow",
    fallback: "parser-unavailable",
  });
  for (const command of ["find / -name x", 'find "${HOME}" -name x'])
    expect(await decideBaselineBash(command, ctx)).toMatchObject({
      action: "block",
      reasonCode: "broad-scan",
    });
});
it("structured fields, not content/patterns, are paths", async () => {
  expect(
    await decideBaselineTool("write", { path: "safe", content: "~/Documents" }, ctx),
  ).toMatchObject({ action: "allow" });
  for (const tool of ["read", "write", "edit", "ls", "grep", "find"])
    expect(await decideBaselineTool(tool, { path: "~/Documents/x" }, ctx)).toMatchObject({
      action: "block",
    });
  for (const tool of ["grep", "find"])
    expect(await decideBaselineTool(tool, { path: "~", pattern: "safe" }, ctx)).toMatchObject({
      action: "block",
      reasonCode: "broad-scan",
    });
  expect(await decideBaselineTool("ls", { path: "~" }, ctx)).toMatchObject({ action: "allow" });
  expect(await decideBaselineTool("read", { path: "/work/.tools/README.md" }, ctx)).toMatchObject({
    action: "allow",
  });
});
