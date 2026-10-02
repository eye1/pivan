import { describe, expect, it } from "vitest";
import { liveLogReferences } from "../features/session-interaction/domain/liveLogReferences";

const workspace = "/selected workspace";
const paths = (text: string, cwd?: string) =>
  liveLogReferences(text, workspace, cwd).map((r) => r.path);
describe("literal tmp log references", () => {
  it("links literal assignments, but does not substitute their variables or guess partial words", () => {
    expect(paths(`LOG='${workspace}/tmp/a.log'; tee "$LOG"`)).toEqual([`${workspace}/tmp/a.log`]);
    expect(liveLogReferences("/fixture/tmp/a.log", "/fixture", undefined, false)).toEqual([]);
    expect(liveLogReferences("'/fixture/tmp/a.log'", "/fixture", undefined, false)).toEqual([]);
    expect(liveLogReferences("'/fixture/tmp/a.log' ", "/fixture", undefined, false)).toHaveLength(
      1,
    );
  });
  it("preserves exact spans for quoted spaces, redirects, tee and multiple commands", () => {
    const text = `build > '${workspace}/tmp/a log.log' 2>&1; test | tee "${workspace}/tmp/b.log"`;
    const refs = liveLogReferences(text, workspace);
    expect(refs.map((r) => text.slice(r.start, r.end))).toEqual([
      `${workspace}/tmp/a log.log`,
      `${workspace}/tmp/b.log`,
    ]);
    expect(refs.map((r) => r.path)).toEqual([
      `${workspace}/tmp/a log.log`,
      `${workspace}/tmp/b.log`,
    ]);
  });
  it("anchors relative references only to proven cwd, never current task", () => {
    expect(paths("tee tmp/a.log")).toEqual([]);
    expect(paths("tee tmp/a.log", workspace)).toEqual([`${workspace}/tmp/a.log`]);
    expect(paths("cd elsewhere; tee tmp/a.log", workspace)).toEqual([]);
    expect(paths("tmp/a.log", "/unknown")).toEqual([]);
  });
  it("leaves unsafe, incomplete, variable and non-log tokens inert", () => {
    for (const text of [
      "'/selected workspace/tmp/a.log",
      "/selected/tmp-other/a.log",
      "/outside/tmp/a.log",
      "${ROOT}/tmp/a.log",
      "tmp/../secret.log",
      "tmp/a.log.more",
      "tmp/a.jsonl",
      "tmp/$(whoami).log",
      "tmp/*.log",
      "tmp/a.log\\",
      "tmp/a.log${suffix}",
    ]) {
      expect(paths(text, workspace), text).toEqual([]);
    }
  });
  it("normalizes equivalent literal references without evaluating text", () => {
    expect(paths(`'${workspace}/tmp/./a.log'`)).toEqual([`${workspace}/tmp/a.log`]);
    expect(paths(`done: '${workspace}/tmp/a.log'\n`)).toEqual([`${workspace}/tmp/a.log`]);
  });
});
