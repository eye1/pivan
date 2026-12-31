// @vitest-environment node
import { beforeEach, expect, it } from "vitest";
import { resolve } from "node:path";
import { decideBaselineBash, decideBaselineTool } from "../piExtensions/toolBoundaryBaseline";
import { observeProtectedPath, scanProtectedLiterals } from "../piExtensions/toolBoundaryProtected";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const parser = resolve("node_modules");
const ctx = { home: "/Users/synthetic", cwd: "/work", observeFilesystem: false };

it.each([
  "cat ~/{Documents,work}/x",
  "cat ~/{work,Documents}/x",
  "cat ~/{a,{b,Documents}}/x",
  "cat ~/{Documents,}/x",
  "cat ~/{'Documents',work}/x",
  "cat {~/work,~/Documents}",
  "cat ~/D{n..p}cuments/x",
  'cat ~/Library/{"Group Containers",Logs}/x',
  "cp ~/{Documents/a,work/b} /work",
  "unknown --file={~/Documents/x,b}",
  "git -C ~/{Documents,} status",
  "echo safe > ~/{Documents,}/x",
  "cd ~ && cat {Documents,work}/x",
  "~/{Documents,work}/tool",
  "bash -c 'cat ~/{Documents,work}/x'",
  "ls -R {~,/work}",
  "cat ~/{Documents,{1..9999}}/x",
  "ls ~/{1..9999}",
  "cat $'/Users/synthetic/Documents/x'",
  "cat ~/$'Documents'/x",
  "cat ~/$'\\x44ocuments'/x",
  "cat ~/$'\\104ocuments'/x",
  "cat ~/$'\\u0044ocuments'/x",
  "cat ~/$'Documents\\0junk'/x",
  "cat < $'/Users/synthetic/Documents/x'",
  "cd $'/Users/synthetic/Documents'",
  "unknown --file $'/Users/synthetic/Documents/x'",
  "X=$'/Users/synthetic/Documents'; cat \"$X/x\"",
  "git -C $'/Users/synthetic/Documents' status",
  "bash -c $'cat ~/Documents/x'",
  "ls ~/documents",
  "ls /users/synthetic/DOCUMENTS",
  "cat /Users/SYNTHETIC/Documents/x",
  "ls ~/library/mail",
  "cat ~/library/group\\ containers/x",
  "ls -R ~/LIBRARY",
  "rg x /users/synthetic",
  'for d in ~/Documents ~/Downloads; do ls "$d"; done',
  "for d in work Documents; do ls ~/$d; done",
  'for d in $(pwd) Documents; do ls ~/"$d"/x; done',
  "for d in {work,Documents}; do cat ~/$d/x; done",
  'for a in ~; do for b in Documents; do cat "$a/$b/x"; done; done',
  "cat ~synthetic/Documents/x",
  "cat ~other/x",
  "cd ~; cat $PWD/Documents/x",
  "cd ~; cat ~+/Documents/x",
  "cat ${HOME}/Documents/x",
  'cat "${HOME:-x}/Documents/x"',
  "cat ${UNSET:-$HOME}/Documents/x",
  "cat ~/work/*/../../Documents/x",
])("blocks other spellings of protected paths: %s", async (command) => {
  expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "block" });
});

it.each([
  "cat src/{a,b}.ts",
  "mkdir -p x/{a,b}/{c,d}",
  "echo {1..3}",
  "touch x/{1..9999}",
  "cd ~; for i in {1..60}; do cat {work,src,lib,tmp,etc}/$i; done",
  "cat ${constructor}/file",
  "find /work -name x -exec cat {} +",
  "xargs -I{} cp {} /work",
  "git show HEAD@{1}",
  "awk '{a[$1]++} END {for (k in a) print k}' f",
  'curl -d \'{"a":["b","c"]}\' https://example.test/x',
  "gh api x --jq '.[] | {a,b}'",
  "git log --format='%H{a,b}'",
  "grep $'\\t' f",
  "IFS=$'\\n'; echo x",
  "printf $'a\\tb\\n'",
  'cat ~/"{Documents,work}"/x',
  "cat ~/\\{Documents,work\\}/x",
  "cat '~/{Documents,work}'",
  "cat ~/{work,src}/x",
  "cat ~/{work}/Documents",
  "cat ~/Library/{Logs,LaunchAgents}/x",
  "echo ~/{Documents,work}",
  "printf '%s' $'~/Documents'",
  "rg $'~/Documents' f",
  'for d in work src; do ls ~/$d; cat "$d/x"; done',
  'for f in ~/Documents; do echo "$f"; done',
  'for i in {1..999}; do echo "$i"; done',
  "gh api /users/octocat",
  "cat /users/synthetic/work/x",
  "cat ~/$X/file",
  "cd $X; cat $PWD/Documents/x",
  "cat ~/work/*/../x",
  "cat > file <<'EOF'\nsee ~/Documents/x\nEOF",
])("still allows ordinary commands: %s", async (command) => {
  expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "allow" });
});

const emptyLists = "{,,,,}".repeat(12);
const longRange = `${"a".repeat(50_000)}{1..1000}`;
const values = Array.from({ length: 64 }, (_, i) => i).join(" ");
const largeLoop = `for i in ${values}; do python3 -c '${"Path.home() ".repeat(5000)}'; done`;

it.each([
  ["empty brace lists", `cat ${emptyLists}`, `cat ~/Documents/x${emptyLists}`],
  ["a long word with a range", `cat x/${longRange}`, `cat ~/Documents/${longRange}`],
  ["a loop over a large body", largeLoop, `${largeLoop}; cat ~/Documents/x`],
])("bounds the work for %s", async (_, harmless, reaching) => {
  const started = Date.now();
  expect(await decideBaselineBash(harmless, ctx, parser)).toMatchObject({ action: "allow" });
  expect(await decideBaselineBash(reaching, ctx, parser)).toMatchObject({ action: "block" });
  expect(Date.now() - started).toBeLessThan(2000);
});

it("shares the limit with nested shells", async () => {
  const command = `touch x/{1..2000}; bash -c 'ls ~/{1..2000}'`;
  expect(await decideBaselineBash("bash -c 'ls ~/{1..2000}'", ctx, parser)).toMatchObject({
    action: "allow",
  });
  expect(await decideBaselineBash(command, ctx, parser)).toMatchObject({ action: "block" });
});

it("file tools match protected folders in any letter case", async () => {
  for (const tool of ["read", "write", "edit", "ls", "grep", "find"])
    expect(await decideBaselineTool(tool, { path: "~/documents/x" }, ctx)).toMatchObject({
      action: "block",
      matchedRoot: "home/Documents",
    });
});

it("folds letter case for this home only, also in literal scans", () => {
  for (const text of [
    "open('~/documents/x')",
    "open('$HOME/LIBRARY/mail')",
    "open('/users/synthetic/library/application support/addressbook')",
    "Path.home() / 'library' / 'messages'",
  ])
    expect(scanProtectedLiterals(text, ctx).action).toBe("block");
  for (const path of ["/users/octocat", "/volumes/disk", "/Users/Synthetic/work"])
    expect(observeProtectedPath(path, ctx).action).toBe("allow");
});
