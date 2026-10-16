import { describe, expect, it } from "vitest";
import { serializeActionLogPayload as serialize } from "../shared/diagnostics/actionLogPayload";

const secret = "T0913_SENTINEL";
const workspacePrefixes = [
  "workspace/workspaceLoaded",
  "workspace/summaryRefreshed",
  "workspace/refreshSummary/fulfilled",
];
const repoPrefixes = ["git/allReposGitStatusLoaded", "git/allReposGitStatusRefreshed"];
const tab = { id: "t", path: "/a", content: secret, savedContent: secret, dirty: true };
const strippedTab = { id: "t", path: "/a", dirty: true, contentLen: 14, savedContentLen: 14 };

type Case = { type: string; payload: unknown; expected: Record<string, unknown> };
const cases: Case[] = [
  {
    type: "workspace/directoryLoaded",
    payload: { path: "/ws", entries: [secret] },
    expected: { path: "/ws", entryCount: 1 },
  },
  {
    type: "git/gitDiffLoaded",
    payload: { path: "/a", original: secret, modified: secret },
    expected: { path: "/a", originalLen: 14, modifiedLen: 14 },
  },
  { type: "tabs/tabOpened", payload: tab, expected: strippedTab },
  ...["tabs/tabContentSaved", "tabs/tabContentLoaded"].map((type) => ({
    type,
    payload: { tabId: "t", content: secret },
    expected: { tabId: "t", contentLen: 14 },
  })),
  {
    type: "tabs/tabEditorSnapshotCaptured",
    payload: { tabId: "t", content: secret, viewState: { private: secret } },
    expected: { tabId: "t", contentLen: 14, hasViewState: true },
  },
  {
    type: "tabs/tabsRefreshedFromDisk",
    payload: [tab],
    expected: { tabCount: 1, tabs: [strippedTab] },
  },
  ...workspacePrefixes.map((type) => ({
    type,
    payload: { root: "/ws", epics: [secret], repos: [secret, secret] },
    expected: { root: "/ws", epicCount: 1, repoCount: 2 },
  })),
  {
    type: "sessions/cockpitContentLoaded",
    payload: {
      sessionId: 7,
      checklistPath: "/checklist",
      checklistContent: secret,
      tracePath: "/trace",
      traceContent: secret,
    },
    expected: {
      sessionId: 7,
      checklistPath: "/checklist",
      checklistLen: 14,
      tracePath: "/trace",
      traceLen: 14,
    },
  },
  {
    type: "harness/fileEdited",
    payload: {
      sessionId: 7,
      filePaths: ["/a"],
      now: 123,
      diffPayload: { before: secret, after: secret },
    },
    expected: {
      sessionId: 7,
      fileCount: 1,
      filePaths: ["/a"],
      hasDiff: true,
      beforeLen: 14,
      afterLen: 14,
    },
  },
  ...["piRpc/textReceived", "piRpc/thinkingReceived"].map((type) => ({
    type,
    payload: { sessionId: "s", delta: secret },
    expected: { sessionId: "s", deltaLen: 14 },
  })),
  {
    type: "piRpc/toolCallUpdate",
    payload: { sessionId: "s", id: "i", name: "write", input: secret },
    expected: { sessionId: "s", id: "i", name: "write", inputLen: 14 },
  },
  {
    type: "piRpc/toolUseStarted",
    payload: {
      sessionId: "s",
      id: "i",
      name: "write",
      input: { path: "/a", command: secret, content: secret, edits: [{ oldText: secret }] },
    },
    expected: {
      sessionId: "s",
      id: "i",
      name: "write",
      input: { path: "/a", commandLen: 14, contentLen: 14, editCount: 1 },
    },
  },
  {
    type: "piRpc/toolUseEnded",
    payload: {
      sessionId: "s",
      toolUseId: "i",
      toolName: "edit",
      filePath: "/a",
      isError: true,
      content: secret,
      diffPayload: { before: secret, after: secret, hunks: [secret] },
    },
    expected: {
      sessionId: "s",
      toolUseId: "i",
      toolName: "edit",
      filePath: "/a",
      isError: true,
      contentLen: 14,
      hasDiff: true,
      beforeLen: 14,
      afterLen: 14,
      hunkCount: 1,
    },
  },
  ...repoPrefixes.map((type) => ({
    type,
    payload: [{ repoRoot: "/repo", branch: "main", files: [secret] }, {}],
    expected: {
      repoCount: 2,
      repos: [
        { repoRoot: "/repo", branch: "main", fileCount: 1 },
        { repoRoot: "?", branch: "?", fileCount: 0 },
      ],
    },
  })),
];

const defaults: Case[] = [
  { type: "workspace/directoryLoaded", payload: undefined, expected: { path: "?", entryCount: 0 } },
  {
    type: "git/gitDiffLoaded",
    payload: {},
    expected: { path: "?", originalLen: 0, modifiedLen: 0 },
  },
  { type: "tabs/tabOpened", payload: {}, expected: { contentLen: 0, savedContentLen: 0 } },
  ...["tabs/tabContentSaved", "tabs/tabContentLoaded"].map((type) => ({
    type,
    payload: {},
    expected: { tabId: "?", contentLen: 0 },
  })),
  {
    type: "tabs/tabEditorSnapshotCaptured",
    payload: {},
    expected: { tabId: "?", contentLen: 0, hasViewState: false },
  },
  { type: "tabs/tabsRefreshedFromDisk", payload: [], expected: { tabCount: 0, tabs: [] } },
  ...workspacePrefixes.map((type) => ({
    type,
    payload: {},
    expected: { root: "?", epicCount: 0, repoCount: 0 },
  })),
  {
    type: "sessions/cockpitContentLoaded",
    payload: {},
    expected: {
      sessionId: "?",
      checklistPath: null,
      checklistLen: 0,
      tracePath: null,
      traceLen: 0,
    },
  },
  {
    type: "harness/fileEdited",
    payload: {},
    expected: {
      sessionId: "?",
      fileCount: 0,
      filePaths: [],
      hasDiff: false,
      beforeLen: 0,
      afterLen: 0,
    },
  },
  ...["piRpc/textReceived", "piRpc/thinkingReceived"].map((type) => ({
    type,
    payload: {},
    expected: { sessionId: "?", deltaLen: 0 },
  })),
  {
    type: "piRpc/toolCallUpdate",
    payload: {},
    expected: { sessionId: "?", id: "?", name: "?", inputLen: 0 },
  },
  {
    type: "piRpc/toolUseStarted",
    payload: {},
    expected: {
      sessionId: "?",
      id: "?",
      name: "?",
      input: { path: null, commandLen: 0, contentLen: 0, editCount: 0 },
    },
  },
  {
    type: "piRpc/toolUseEnded",
    payload: {},
    expected: {
      sessionId: "?",
      toolUseId: "?",
      toolName: null,
      filePath: null,
      isError: false,
      contentLen: 0,
      hasDiff: false,
      beforeLen: 0,
      afterLen: 0,
      hunkCount: 0,
    },
  },
  ...repoPrefixes.map((type) => ({
    type,
    payload: undefined,
    expected: { repoCount: 0, repos: [] },
  })),
];

describe("action-log payload characterization", () => {
  it.each(workspacePrefixes)(
    "handles null and absent summaries for %s without leaking content",
    (type) => {
      for (const payload of [null, undefined]) {
        expect(serialize(type, payload)).toStrictEqual({ root: "?", epicCount: 0, repoCount: 0 });
      }
    },
  );

  it.each(cases)(
    "preserves $type projection, key order, omissions, and input",
    ({ type, payload, expected }) => {
      const before = JSON.stringify(payload);
      const result = serialize(type, payload);
      expect(result).toStrictEqual(expected);
      expect(JSON.stringify(result)).toBe(JSON.stringify(expected));
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(payload)).toBe(before);
    },
  );

  it.each(defaults)("preserves $type defaults", ({ type, payload, expected }) => {
    expect(serialize(type, payload)).toStrictEqual(expected);
  });

  it.each(cases)(
    "matches $type as a prefix, not an exact action name",
    ({ type, payload, expected }) => {
      expect(serialize(`${type}/suffix`, payload)).toStrictEqual(expected);
    },
  );

  it.each(["tabs/tabContentSave", "prefix/tabs/tabContentSaved", "Tabs/tabContentSaved"])(
    "does not match %s",
    (type) => {
      expect(serialize(type, secret)).toStrictEqual({ payloadType: "string", sizeEstimate: 14 });
    },
  );

  it.each([
    { input: { file_path: "/alias", old_text: secret }, path: "/alias", editCount: 1 },
    {
      input: { path: "/first", file_path: "/second", oldText: secret },
      path: "/first",
      editCount: 1,
    },
    { input: { path: "", file_path: "/second", oldText: "" }, path: "", editCount: 0 },
    { input: { edits: [], oldText: secret }, path: null, editCount: 0 },
    { input: { edits: [secret, secret] }, path: null, editCount: 2 },
    { input: null, path: null, editCount: 0 },
  ])("preserves tool-input aliases and precedence: $input", ({ input, path, editCount }) => {
    expect(serialize("piRpc/toolUseStarted", { input }).input).toStrictEqual({
      path,
      commandLen: 0,
      contentLen: 0,
      editCount,
    });
  });

  it("preserves empty strings, null content, and retained tab metadata", () => {
    expect(
      serialize("tabs/tabOpened", { content: null, savedContent: "", extra: "retained" }),
    ).toStrictEqual({ extra: "retained", contentLen: 0, savedContentLen: 0 });
    expect(serialize("tabs/tabContentSaved", { tabId: "", content: "" })).toStrictEqual({
      tabId: "",
      contentLen: 0,
    });
    expect(serialize("workspace/directoryLoaded", { entries: "not-an-array" })).toStrictEqual({
      path: "?",
      entryCount: 0,
    });
  });

  it.each(
    cases.filter(
      ({ type }) =>
        type !== "workspace/directoryLoaded" &&
        !repoPrefixes.includes(type) &&
        !workspacePrefixes.includes(type),
    ),
  )("retains malformed known-input failure for $type", ({ type }) => {
    expect(() => serialize(type, null)).toThrow(TypeError);
  });

  it("retains malformed array-member failures rather than falling back", () => {
    expect(() => serialize("tabs/tabsRefreshedFromDisk", [null])).toThrow(TypeError);
    expect(() => serialize(repoPrefixes[0], [null])).toThrow(TypeError);
  });
});

describe("unknown action payloads", () => {
  it.each([
    { payload: null, expected: {} },
    { payload: undefined, expected: {} },
    { payload: secret, expected: { payloadType: "string", sizeEstimate: 14 } },
    { payload: "😀", expected: { payloadType: "string", sizeEstimate: 2 } },
    { payload: 42, expected: { payloadType: "number", sizeEstimate: 2 } },
    { payload: true, expected: { payloadType: "boolean", sizeEstimate: 4 } },
    { payload: NaN, expected: { payloadType: "number", sizeEstimate: 4 } },
    { payload: BigInt(1), expected: { payloadType: "bigint", sizeEstimate: 0 } },
    { payload: Symbol("sentinel"), expected: { payloadType: "symbol", sizeEstimate: 0 } },
    { payload: () => secret, expected: { payloadType: "function", sizeEstimate: 0 } },
    { payload: [], expected: { payloadType: "array", itemCount: 0, sizeEstimate: 2 } },
    { payload: [secret], expected: { payloadType: "array", itemCount: 1, sizeEstimate: 18 } },
    {
      payload: { content: secret },
      expected: { payloadType: "object", keys: ["content"], keyCount: 1, sizeEstimate: 28 },
    },
  ])("summarizes $payload without values", ({ payload, expected }) => {
    expect(serialize("unknown/action", payload)).toStrictEqual(expected);
    expect(JSON.stringify(serialize("unknown/action", payload))).not.toContain(secret);
  });

  it("caps keys at 20 while retaining full key count and JSON size estimation", () => {
    const payload = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`k${i}`, secret]));
    expect(serialize("unknown/action", payload)).toStrictEqual({
      payloadType: "object",
      keys: Array.from({ length: 20 }, (_, i) => `k${i}`),
      keyCount: 22,
      sizeEstimate: 497,
    });
  });

  it("reports zero size for circular objects, arrays, and failing toJSON", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const array: unknown[] = [];
    array.push(array);
    expect(serialize("unknown/action", circular)).toStrictEqual({
      payloadType: "object",
      keys: ["self"],
      keyCount: 1,
      sizeEstimate: 0,
    });
    expect(serialize("unknown/action", array)).toStrictEqual({
      payloadType: "array",
      itemCount: 1,
      sizeEstimate: 0,
    });
    const payload = {
      toJSON() {
        throw new Error("unsupported");
      },
    };
    expect(serialize("unknown/action", payload)).toStrictEqual({
      payloadType: "object",
      keys: ["toJSON"],
      keyCount: 1,
      sizeEstimate: 0,
    });
  });

  it("retains the JSON serialization attempt for size estimation", () => {
    let calls = 0;
    const payload = {
      toJSON() {
        calls += 1;
        return secret;
      },
    };
    expect(serialize("unknown/action", payload)).toStrictEqual({
      payloadType: "object",
      keys: ["toJSON"],
      keyCount: 1,
      sizeEstimate: 16,
    });
    expect(calls).toBe(1);
  });
});
