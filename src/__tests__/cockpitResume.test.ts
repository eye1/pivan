import { describe, expect, it } from "vitest";
import { deriveResumedCockpitStateFromPiActivity } from "../lib/cockpitResume";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

const entries: PiRpcActivityEntry[] = [
  { type: "user-input", text: "please edit", ts: 1000 },
  {
    type: "tool-use",
    id: "edit-1",
    name: "edit",
    input: {
      path: "src/App.tsx",
      edits: [{ oldText: "old", newText: "new" }],
    },
    ts: 1001,
  },
  {
    type: "tool-result",
    toolUseId: "edit-1",
    toolName: "edit",
    content: "ok",
    isError: false,
    ts: 1002,
  },
  { type: "user-input", text: "please write", ts: 2000 },
  {
    type: "tool-use",
    id: "write-1",
    name: "write",
    input: { path: "/workspace/notes.md", content: "# Note\n\nhello" },
    ts: 2001,
  },
  {
    type: "tool-result",
    toolUseId: "write-1",
    toolName: "write",
    content: "ok",
    isError: false,
    ts: 2002,
  },
];

describe("deriveResumedCockpitStateFromPiActivity", () => {
  it("rehydrates cockpit turns and lightweight diff records from resumed edit/write activity", () => {
    const result = deriveResumedCockpitStateFromPiActivity({
      entries,
      sessionId: 77,
      rpcSessionId: "rpc-77",
      workspaceRoot: "/workspace",
    });

    expect(result.activity.currentTurnId).toBeNull();
    expect(result.activity.editingNowPath).toBeNull();
    expect(result.activity.turns).toHaveLength(2);
    expect(result.activity.turns[0].promptPreview).toBe("please write");
    expect(result.activity.turns[0].files["/workspace/notes.md"].edits).toHaveLength(1);
    expect(result.activity.turns[1].promptPreview).toBe("please edit");
    expect(result.activity.turns[1].files["/workspace/src/App.tsx"].edits).toHaveLength(1);

    expect(result.diffRecords).toHaveLength(2);
    expect(result.diffRecords[0]).toMatchObject({
      source: "pi-rpc-input-preview",
      path: "/workspace/src/App.tsx",
      sessionId: 77,
      rpcSessionId: "rpc-77",
      toolCallId: "edit-1",
      toolName: "edit",
      before: "old",
      after: "new",
      meta: { notice: expect.stringContaining("Loaded from resumed session") },
    });
    expect(result.diffRecords[1]).toMatchObject({
      source: "pi-rpc-input-preview",
      path: "/workspace/notes.md",
      before: "",
      after: "# Note\n\nhello",
    });
  });

  it("prefers durable result diff payloads over input-preview reconstruction", () => {
    const result = deriveResumedCockpitStateFromPiActivity({
      entries: [
        { type: "user-input", text: "edit", ts: 1000 },
        {
          type: "tool-use",
          id: "edit-1",
          name: "edit",
          input: { path: "src/App.tsx", edits: [{ oldText: "input-old", newText: "input-new" }] },
          ts: 1001,
        },
        {
          type: "tool-result",
          toolUseId: "edit-1",
          toolName: "edit",
          filePath: "/workspace/src/App.tsx",
          content: "ok",
          isError: false,
          ts: 1002,
          diffPayload: {
            before: "line before",
            after: "line after",
            source: "pi-rpc-tool-result-diff",
            toolCallId: "edit-1",
            toolName: "edit",
            hunks: [
              {
                toolCallId: "edit-1",
                toolName: "edit",
                path: "/workspace/src/App.tsx",
                beforeStartLine: 41,
                beforeEndLine: 41,
                afterStartLine: 41,
                afterEndLine: 41,
                oldText: "line before",
                newText: "line after",
                matchStatus: "pi-tool-diff",
              },
            ],
          },
        },
      ],
      sessionId: 77,
      workspaceRoot: "/workspace",
    });

    expect(result.diffRecords).toHaveLength(1);
    expect(result.diffRecords[0]).toMatchObject({
      source: "pi-rpc-tool-result-diff",
      before: "line before",
      after: "line after",
      meta: { notice: null },
      hunks: [expect.objectContaining({ beforeStartLine: 41, afterStartLine: 41 })],
    });
  });

  it("keeps touched-file placeholders when exact diff input is unavailable", () => {
    const result = deriveResumedCockpitStateFromPiActivity({
      entries: [
        { type: "user-input", text: "edit", ts: 1000 },
        { type: "tool-use", id: "edit-1", name: "edit", input: { path: "src/App.tsx" }, ts: 1001 },
        {
          type: "tool-result",
          toolUseId: "edit-1",
          toolName: "edit",
          content: "ok",
          isError: false,
          ts: 1002,
        },
      ],
      sessionId: 77,
      workspaceRoot: "/workspace",
    });

    expect(result.diffRecords).toHaveLength(0);
    expect(result.activity.turns[0].files["/workspace/src/App.tsx"].edits).toHaveLength(0);
  });
});
