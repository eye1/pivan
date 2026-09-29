import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve("scripts/local_ci_import_inputs.mjs");
let root: string;

beforeEach(() => {
  root = mkdtempSync(resolve(tmpdir(), "pivan-input-audit-"));
  mkdirSync(resolve(root, "src"));
  writeFileSync(
    resolve(root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { noLib: true }, include: ["src"] }),
  );
  writeFileSync(resolve(root, "src/main.ts"), "export const value = 1;");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function supported() {
  return JSON.parse(
    execFileSync(process.execPath, [script, root], { encoding: "utf8", timeout: 10000 }),
  ).supported;
}

describe("local CI frontend input closure", () => {
  it("accepts a bounded graph and does not interpret source-string fixtures as imports", () => {
    writeFileSync(
      resolve(root, "src/main.ts"),
      'export const example = `import("../../external.js")`;',
    );
    expect(supported()).toBe(true);
  });

  it("rejects external raw imports, including escaped string spellings", () => {
    writeFileSync(
      resolve(root, "src/main.ts"),
      'import source from "../../outside.rs?raw"; export { source };',
    );
    expect(supported()).toBe(false);
    writeFileSync(
      resolve(root, "src/main.ts"),
      'import source from "\\u002e\\u002e/\\u002e\\u002e/outside.rs?raw"; export { source };',
    );
    expect(supported()).toBe(false);
  });

  it("rejects computed/glob imports rather than assuming their expansion", () => {
    writeFileSync(
      resolve(root, "src/main.ts"),
      "declare const input: string; export const result = import(input);",
    );
    expect(supported()).toBe(false);
    writeFileSync(
      resolve(root, "src/main.ts"),
      'export const result = import.meta.glob("../../**/*");',
    );
    expect(supported()).toBe(false);
  });

  it("bounds CSS URLs and quoted/unquoted HTML asset attributes", () => {
    writeFileSync(resolve(root, "src/style.css"), "body { background: url(../../outside.svg); }");
    expect(supported()).toBe(false);
    rmSync(resolve(root, "src/style.css"));
    writeFileSync(resolve(root, "index.html"), '<script type="module" src=../outside.js></script>');
    expect(supported()).toBe(false);
    writeFileSync(
      resolve(root, "index.html"),
      '<script type="module" src="/src/main.ts"></script>',
    );
    expect(supported()).toBe(true);
  });

  it("rejects generated assets excluded from source and dependency identity", () => {
    writeFileSync(
      resolve(root, "src/main.ts"),
      'import source from "../dist/previous.js?raw"; export { source };',
    );
    expect(supported()).toBe(false);
  });

  it("allows Rust assets inside the complete build/knip source identity", () => {
    writeFileSync(
      resolve(root, "src/main.ts"),
      'import source from "../src-tauri/src/helper.rs?raw"; export { source };',
    );
    expect(supported()).toBe(true);
  });
});
