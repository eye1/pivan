import { beforeEach, describe, expect, it, vi } from "vitest";
import { createdTaskSessionName, validCreatorSlug } from "../lib/piSessionName";
import {
  rememberAutomaticSessionName,
  renameCreatedTaskSession,
  renameOperatorSession,
} from "../features/session-launch/adapters/sessionNaming";
import { invalidatePiSessionMutation, serializeSessionMutation } from "../services/piRpcMutations";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../services/piRpc", () => ({ piRpcSendRawAndWaitForResponsePayload: rpc }));
let name: string;
let file: string;
let sid: string;
const project = vi.fn();
const initial = "Create task · general task";
const target = createdTaskSessionName("T0871", "task-created-event-session-naming");
beforeEach(() => {
  vi.clearAllMocks();
  sid = crypto.randomUUID();
  name = initial;
  file = "/sessions/origin.jsonl";
  rpc.mockImplementation(async (_sid: string, json: string) => {
    const command = JSON.parse(json);
    if (command.type === "set_session_name") name = command.name;
    return { success: true, data: { sessionName: name, sessionFile: file } };
  });
});
const rename = (current = () => true) => renameCreatedTaskSession(sid, target, current, project);
function writes() {
  return rpc.mock.calls
    .map((call) => JSON.parse(call[1]))
    .filter((command) => command.type === "set_session_name");
}

describe("creator slug", () => {
  it.each(["a", "billing-r2", "9".repeat(64)])("accepts %s", (slug) => {
    expect(validCreatorSlug(slug)).toBe(true);
  });
  it.each([
    "",
    "UPPER",
    "-edge",
    "edge-",
    "double--hyphen",
    "private_value",
    "å",
    "word\n",
    "x".repeat(65),
    42,
  ])("rejects %s", (slug) => {
    expect(validCreatorSlug(slug)).toBe(false);
  });
});

describe("created-task naming transaction", () => {
  it("formats canonical long/unicode slugs without slicing ticket identity", () => {
    const slug = "é🧭".repeat(100);
    expect(createdTaskSessionName("T0999", slug)).toBe(`Create task · T0999 · ${slug}`);
  });
  it("persists, confirms and projects; identical target is write-idempotent and later publication replaces it", async () => {
    await rememberAutomaticSessionName(sid, initial);
    await rename();
    expect(name).toBe(target);
    expect(project).toHaveBeenLastCalledWith(target);
    await rename();
    expect(writes()).toHaveLength(1);
    const later = createdTaskSessionName("T0872", "later");
    await renameCreatedTaskSession(sid, later, () => true, project);
    expect(name).toBe(later);
    expect(writes()).toHaveLength(2);
    expect(rpc.mock.calls.every((call) => JSON.parse(call[1]).id.startsWith("pivan-name-"))).toBe(
      true,
    );
  });
  it("preserves unknown/resumed ownership and a custom name resembling the default", async () => {
    await rename();
    expect(rpc).not.toHaveBeenCalled();
    await rememberAutomaticSessionName(sid, initial);
    name = "Create task · My custom title";
    await rename();
    expect(writes()).toHaveLength(0);
    expect(project).not.toHaveBeenCalled();
    await renameOperatorSession(sid, initial, project);
    await rename();
    expect(name).toBe(initial);
    expect(writes()).toHaveLength(1);
  });
  it.each(["mapping", "workspace", "task", "event"])(
    "rejects a changed %s guard during the read",
    async () => {
      await rememberAutomaticSessionName(sid, initial);
      let current = true;
      rpc.mockImplementationOnce(async () => {
        current = false;
        return { success: true, data: { sessionName: name, sessionFile: file } };
      });
      await rename(() => current);
      expect(writes()).toHaveLength(0);
      expect(project).not.toHaveBeenCalled();
    },
  );
  it("rejects an underlying session file change", async () => {
    await rememberAutomaticSessionName(sid, initial);
    file = "/sessions/other.jsonl";
    await rename();
    expect(writes()).toHaveLength(0);
  });
  it("operator intent during get_state cancels automatic persistence", async () => {
    await rememberAutomaticSessionName(sid, initial);
    let release!: (value: unknown) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const automatic = rename();
    await vi.waitFor(() => expect(release).toBeDefined());
    const manual = renameOperatorSession(sid, "Custom", project);
    release({ success: true, data: { sessionName: initial, sessionFile: file } });
    await Promise.all([automatic, manual]);
    expect(writes().map((command) => command.name)).toEqual(["Custom"]);
    expect(project.mock.calls).toEqual([["Custom"]]);
  });
  it("remembers an issued draft write superseded during confirmation without projecting it", async () => {
    await rememberAutomaticSessionName(sid, initial);
    const draft = "Create · temporary";
    const normal = rpc.getMockImplementation()!;
    let unpublished = true;
    rpc.mockImplementation(async (...args) => {
      const command = JSON.parse(args[1]);
      if (command.type === "set_session_name" && command.name === draft) unpublished = false;
      return normal(...args);
    });
    await renameCreatedTaskSession(sid, draft, () => unpublished, project);
    expect(name).toBe(draft);
    expect(project).not.toHaveBeenCalled();
    await rename();
    expect(name).toBe(target);
    expect(project.mock.calls).toEqual([[target]]);
  });
  it("operator write follows an already-issued automatic write and owns the final projection", async () => {
    await rememberAutomaticSessionName(sid, initial);
    const normal = rpc.getMockImplementation()!;
    let release!: () => void;
    rpc.mockImplementation(async (...args) => {
      if (JSON.parse(args[1]).type === "set_session_name" && JSON.parse(args[1]).name === target) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return normal(...args);
    });
    const automatic = rename();
    await vi.waitFor(() => expect(release).toBeDefined());
    const manual = renameOperatorSession(sid, "Custom", project);
    release();
    await Promise.all([automatic, manual]);
    expect(name).toBe("Custom");
    expect(project.mock.calls).toEqual([["Custom"]]);
  });
  it("queues identity mutation after issued naming, invalidating stale completion immediately", async () => {
    await rememberAutomaticSessionName(sid, initial);
    let release!: (value: unknown) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const automatic = rename();
    await vi.waitFor(() => expect(release).toBeDefined());
    invalidatePiSessionMutation(sid);
    const switchSession = serializeSessionMutation(sid, async () => {
      file = "/new.jsonl";
    });
    release({ success: true, data: { sessionName: initial, sessionFile: file } });
    await Promise.all([automatic, switchSession]);
    expect(writes()).toHaveLength(0);
    expect(project).not.toHaveBeenCalled();
  });
  function failConfirmationOnce() {
    const normal = rpc.getMockImplementation()!;
    let failed = false;
    rpc.mockImplementation(async (...args) => {
      const result = await normal(...args);
      if (!failed && JSON.parse(args[1]).type === "set_session_name") {
        failed = true;
        rpc.mockImplementationOnce(async () => {
          throw new Error("Pi RPC response timed out");
        });
      }
      return result;
    });
  }
  it("a later publication still renames after an applied write whose confirmation failed", async () => {
    await rememberAutomaticSessionName(sid, initial);
    failConfirmationOnce();
    await expect(rename()).rejects.toThrow("timed out");
    expect(name).toBe(target);
    const second = createdTaskSessionName("T0872", "second");
    await renameCreatedTaskSession(sid, second, () => true, project);
    expect(name).toBe(second);
    const third = createdTaskSessionName("T0873", "third");
    await renameCreatedTaskSession(sid, third, () => true, project);
    expect(name).toBe(third);
    expect(project.mock.calls).toEqual([[second], [third]]);
  });
  it("an operator name set after an unconfirmed automatic write stays", async () => {
    await rememberAutomaticSessionName(sid, initial);
    failConfirmationOnce();
    await expect(rename()).rejects.toThrow("timed out");
    await renameOperatorSession(sid, "Operator title", project);
    await renameCreatedTaskSession(sid, createdTaskSessionName("T0872", "x"), () => true, project);
    expect(name).toBe("Operator title");
  });
  it("an unconfirmed automatic write grants no ownership over a different later name", async () => {
    await rememberAutomaticSessionName(sid, initial);
    failConfirmationOnce();
    await expect(rename()).rejects.toThrow("timed out");
    name = "Create task · My custom title";
    await renameCreatedTaskSession(sid, createdTaskSessionName("T0872", "x"), () => true, project);
    expect(name).toBe("Create task · My custom title");
    expect(project).not.toHaveBeenCalled();
  });
  it("does not project rejected persistence or failed confirmation", async () => {
    await rememberAutomaticSessionName(sid, initial);
    rpc.mockResolvedValueOnce({ success: true, data: { sessionName: initial, sessionFile: file } });
    rpc.mockResolvedValueOnce({ success: false, data: { error: "no" } });
    await expect(rename()).rejects.toThrow("rejected set_session_name");
    expect(project).not.toHaveBeenCalled();
  });
});
