// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeProtectedPath, scanProtectedLiterals } from "../piExtensions/toolBoundaryProtected";
import { protectedHomeSuffixes } from "./factories/toolBoundaryLocations";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "boundary-protected-"));
  roots.push(root);
  const home = join(root, "home");
  mkdirSync(join(home, "Library/Messages"), { recursive: true });
  mkdirSync(join(root, "workspace"));
  symlinkSync(join(home, "Library"), join(root, "workspace/link"));
  return { home, cwd: join(root, "workspace") };
}
it.each(protectedHomeSuffixes)(
  "protects %s by components, without sibling-prefix false positives",
  (suffix) => {
    const ctx = fixture();
    expect(observeProtectedPath(`${ctx.home}/${suffix}/x`, ctx).action).toBe("block");
    expect(observeProtectedPath(`${ctx.home}/${suffix}-unprotected/x`, ctx).action).toBe("allow");
  },
);
it("follows physical symlink/parent semantics and missing suffixes", () => {
  const ctx = fixture();
  expect(observeProtectedPath("link/Messages/x", ctx).action).toBe("block");
  expect(observeProtectedPath("link/../Library/Messages/x", ctx).action).toBe("block");
  expect(observeProtectedPath("link/../safe/missing", ctx).action).toBe("allow");
  symlinkSync(join(ctx.home, "Documents/not-created"), join(ctx.cwd, "broken"));
  expect(observeProtectedPath("broken", ctx).action).toBe("block");
});
it("separates targeted broad parents from traversal, volumes and other users", () => {
  const ctx = { home: "/Users/synthetic", cwd: "/work", observeFilesystem: false };
  for (const path of [
    "/",
    "/Users",
    ctx.home,
    `${ctx.home}/Library`,
    `${ctx.home}/Library/Application Support`,
  ]) {
    expect(observeProtectedPath(path, ctx).action).toBe("allow");
    expect(observeProtectedPath(path, ctx, true).action).toBe("block");
  }
  expect(observeProtectedPath("/Users/other/file", ctx).action).toBe("block");
  expect(observeProtectedPath("/Volumes/disk/file", ctx).action).toBe("block");
  expect(observeProtectedPath("/Users/synthetic/Library/Logs", ctx).action).toBe("allow");
});
it("home APIs alone are benign; literal protected suffixes are not", () => {
  const ctx = { home: "/Users/synthetic", cwd: "/work", observeFilesystem: false };
  for (const s of [
    "Path.home()",
    "Path.home()/'Library/Application Support/com.example'",
    "process.env.HOME + '/safe'",
  ])
    expect(scanProtectedLiterals(s, ctx).action).toBe("allow");
  for (const s of [
    "Path.home() / 'Library' / 'Messages'",
    "process.env.HOME + '/Documents'",
    "'~/Library/Mail/x'",
    "'${HOME}/Downloads/x'",
  ])
    expect(scanProtectedLiterals(s, ctx).action).toBe("block");
});
