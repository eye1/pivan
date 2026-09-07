import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve("scripts/dev_bridge.sh");
let fixture: string;

beforeEach(() => {
  fixture = mkdtempSync(resolve(tmpdir(), "pivan bridge CLI spaces-"));
  writeFileSync(
    resolve(fixture, "curl"),
    `#!/bin/bash
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    --data-binary) printf '%s' "$2" > "$BRIDGE_PAYLOAD"; shift 2 ;;
    *) shift ;;
  esac
done
printf '%s' '{"ok":false,"result":{"error":"test result"}}' > "$out"
printf '%s' "$BRIDGE_STATUS"
`,
    { mode: 0o755 },
  );
});
afterEach(() => rmSync(fixture, { recursive: true, force: true }));

function run(args: string[], status = "200") {
  return spawnSync("/bin/bash", [script, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fixture}:${process.env.PATH}`,
      BRIDGE_PAYLOAD: resolve(fixture, "payload.json"),
      BRIDGE_STATUS: status,
    },
  });
}

describe.each(["focus-selector", "press-escape-selector"])("%s CLI", (type) => {
  it("advertises help and serializes quoted selectors with default/explicit indexes", () => {
    expect(run(["help"]).stdout).toContain(`${type} '<css-selector>' [index]`);
    const selector = '[data-label="Bob\'s \\"quoted\\" button"]';
    expect(run([type, selector]).status).toBe(0);
    expect(JSON.parse(readFileSync(resolve(fixture, "payload.json"), "utf8"))).toEqual({
      type,
      selector,
      index: 0,
    });
    expect(run([type, selector, "1"]).status).toBe(0);
    expect(JSON.parse(readFileSync(resolve(fixture, "payload.json"), "utf8"))).toEqual({
      type,
      selector,
      index: 1,
    });
  });

  it.each([
    [],
    [""],
    ["  "],
    ["button", "-1"],
    ["button", "0.5"],
    ["button", "oops"],
    ["button", ""],
    ["button", "9007199254740992"],
    ["button", "0", "extra"],
  ])("rejects invalid arguments %j before HTTP", (...args) => {
    expect(run([type, ...args]).status).not.toBe(0);
    expect(existsSync(resolve(fixture, "payload.json"))).toBe(false);
  });

  it.each(["409", "504", "403"])(
    "preserves structured HTTP %s failures and nonzero exit",
    (status) => {
      const result = run([type, "button"], status);
      expect(result.status).toBe(22);
      expect(JSON.parse(result.stdout).result.error).toBe("test result");
    },
  );
});
