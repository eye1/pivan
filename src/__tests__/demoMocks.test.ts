// Committed demo mocks (T1896): every mock validates, and none contains real
// people, accounts, home paths, repositories or workspace names.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeDemoMock, selectDemoResponse } from "../demo/mockFormat";

const folder = join(__dirname, "../../demo/mocks");
const files = readdirSync(folder).filter((name) => /\.(json|ts)$/.test(name));

async function load(name: string): Promise<unknown> {
  if (name.endsWith(".json")) return JSON.parse(readFileSync(join(folder, name), "utf8"));
  const module = (await import(/* @vite-ignore */ join(folder, name))) as {
    default: unknown | ((now: number) => unknown);
  };
  return typeof module.default === "function"
    ? module.default(Date.UTC(2030, 0, 15))
    : module.default;
}

/** Real identities and paths that must never appear in committed demo data. */
const DENYLIST: Array<[string, RegExp]> = [
  ["home path", /\/Users\/|\/home\/[a-z]/i],
  ["application support path", /Library\/Application Support/i],
  ["operator account", /\beye1\b/i],
  ["real repository owner", /codexa|github\.com/i],
  ["real product workspace", /pivan-workspace|repohub/i],
  ["real epic slug", /harness-improvements|garmin|not-another-bible|pitch-deck/i],
  ["e-mail address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ["access token", /\b(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})\b/],
];

describe("committed demo mocks", () => {
  it("has a base mock", () => {
    expect(files).toContain("base.ts");
  });

  it.each(files)("%s validates as a complete demo mock", async (name) => {
    const value = await load(name);
    expect(() => composeDemoMock({ source: { name }, value }, [])).not.toThrow();
  });

  it.each(files)("%s contains only fictional identities and paths", async (name) => {
    const text = readFileSync(join(folder, name), "utf8") + JSON.stringify(await load(name));
    const hits = DENYLIST.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
    expect(hits).toEqual([]);
  });

  it("base accepts the app's raw session commands, so a running demo session shows no liveness error", async () => {
    const base = (await load("base.ts")) as { commands: Record<string, unknown> };
    expect(base.commands.pi_rpc_send_raw).toEqual({ value: null });
  });

  it("base serves a diff for every changed file of the demo worktree, in the shape the app sends", async () => {
    type Entry = { path: string; oldPath: null; status: string; scope: string };
    const base = (await load("base.ts")) as {
      commands: Record<string, { value?: { branchEntries: Entry[]; localEntries: Entry[] } }>;
    };
    const { branchEntries, localEntries } = base.commands.observe_git_comparison.value!;
    const entries = [...branchEntries, ...localEntries];
    expect(entries.length).toBeGreaterThan(0);
    const mock = composeDemoMock({ source: { name: "base.ts" }, value: base }, []);
    for (const entry of entries) {
      // The app passes the whole comparison and the exact entry it listed.
      const response = selectDemoResponse(mock.commands.read_git_comparison_file, {
        comparison: {},
        entry,
      });
      expect(response, entry.path).toHaveProperty("value.modified");
      expect(response, entry.path).not.toHaveProperty("error");
    }
    const modified = entries.map(
      (entry) =>
        (
          selectDemoResponse(mock.commands.read_git_comparison_file, { entry }) as {
            value: { modified: string };
          }
        ).value.modified,
    );
    expect(new Set(modified).size, "each file shows its own content").toBe(entries.length);
  });

  it("the denylist catches each category it names", () => {
    const samples = [
      "/Users/someone/x",
      "~/Library/Application Support/app",
      "owner eye1",
      "github.com/acme/x",
      "my pivan-workspace",
      "E0007-ai-garmin-connect-trainer",
      "ada@example.org",
      "ghp_abcdefghijklmnopqrstuvwxyz0123",
    ];
    DENYLIST.forEach(([label, pattern], index) =>
      expect(pattern.test(samples[index]), label).toBe(true),
    );
  });
});
