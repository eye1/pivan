import { describe, expect, it, vi } from "vitest";
import {
  createSetupWorkflow,
  type SetupCapabilities,
  type SetupOutcome,
  type WorkspaceAction,
} from "../features/onboarding/application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../features/onboarding/domain/workspaceActionGate";
import type { WorkspaceScaffoldPlan } from "../shared/onboarding";
import {
  makeCloneReviewPlan,
  makePiReadiness,
  makeScaffoldReviewPlan,
  makeSetupCheck,
  makeSetupState,
  makeSetupValidation,
} from "./factories/workspaceSetup";

const clonePlan = makeCloneReviewPlan();
const scaffoldPlan = makeScaffoldReviewPlan();
const summary = { root: clonePlan.targetPath };
const validation = makeSetupValidation();
const state = makeSetupState({ hasWorkspace: true, workspaceRoot: summary.root, validation });
const prerequisiteReport = { checks: [], setupLog: [] };
const piReport = makePiReadiness();
const gate = evaluateWorkspaceActionGate(prerequisiteReport, false);
type Outcome = SetupOutcome | Parameters<WorkspaceAction<typeof summary>["onConnected"]>[0];
type Port = keyof SetupCapabilities<typeof summary>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fixture() {
  const sequence: string[] = [];
  const outcomes: Outcome[] = [];
  let hold: { name: Port; promise: Promise<void> } | undefined;
  function port<Args extends unknown[], Value>(name: Port, result: (...args: Args) => Value) {
    return vi.fn(async (...args: Args) => {
      sequence.push(name);
      if (hold?.name === name) await hold.promise;
      return result(...args);
    });
  }
  const native = {
    getWorkspaceSetupState: port("getWorkspaceSetupState", () => state),
    pickWorkspaceRoot: port("pickWorkspaceRoot", (): string | null => summary.root),
    pickDirectory: port("pickDirectory", (_title: string): string | null => "/new-parent"),
    validateWorkspaceRoot: port("validateWorkspaceRoot", (_path: string) => validation),
    selectWorkspaceRoot: port("selectWorkspaceRoot", (_path: string) => summary),
    prepareWorkspaceClone: port("prepareWorkspaceClone", (path: string, remote: string) =>
      makeCloneReviewPlan({ targetPath: path, remote, command: ["git", "clone", remote, path] }),
    ),
    cloneWorkspace: port(
      "cloneWorkspace",
      (
        path: string,
        _confirm: boolean,
        _remote: string,
      ): Awaited<ReturnType<SetupCapabilities<typeof summary>["cloneWorkspace"]>> => ({
        targetPath: path,
        selected: true,
        validation,
        workspace: summary,
      }),
    ),
    prepareWorkspaceScaffold: port("prepareWorkspaceScaffold", (path: string) =>
      makeScaffoldReviewPlan({ targetPath: path }),
    ),
    createWorkspaceScaffold: port(
      "createWorkspaceScaffold",
      (_path: string, _confirm: boolean) => summary,
    ),
    runPrerequisiteChecks: port("runPrerequisiteChecks", (_path?: string) => prerequisiteReport),
    runPiReadinessCheck: port("runPiReadinessCheck", () => piReport),
  } satisfies SetupCapabilities<typeof summary>;
  function observe(outcome: Outcome) {
    sequence.push(outcome.kind);
    outcomes.push(outcome);
  }
  const action = { gate, onStart: vi.fn(), onConnected: vi.fn(observe) };
  const workflow = createSetupWorkflow(native, observe);
  function last<K extends Outcome["kind"]>(kind: K) {
    return outcomes
      .slice()
      .reverse()
      .find((event): event is Outcome & { kind: K } => event.kind === kind)!;
  }
  return {
    native,
    workflow,
    sequence,
    outcomes,
    action,
    last,
    hold(name: Port) {
      const pending = deferred<void>();
      hold = { name, promise: pending.promise };
      return pending;
    },
    async prepareClone() {
      await workflow.prepareClone(clonePlan.targetPath, clonePlan.remote, action);
      return last("cloneReviewed").review;
    },
    async prepareScaffold() {
      await workflow.prepareScaffold(scaffoldPlan.targetPath, action);
      return last("scaffoldReviewed").review;
    },
  };
}

type Fixture = ReturnType<typeof fixture>;
const pick = ({ workflow, action }: Fixture) => workflow.pickSelected(action);
const revalidate = ({ workflow, action }: Fixture) =>
  workflow.validateSelected(summary.root, action);
const connect = ({ workflow, action }: Fixture) => workflow.connect(summary.root, action);
const pickClone = ({ workflow, action }: Fixture) =>
  workflow.pickCloneDestination(clonePlan.remote, state.recommendedPath, action);
const pickScaffold = ({ workflow, action }: Fixture) =>
  workflow.pickScaffoldDestination(state.recommendedPath, action);

async function readyToConfirmClone(f: Fixture) {
  const review = await f.prepareClone();
  return () => f.workflow.confirmClone(review, f.action);
}

async function readyToConfirmScaffold(f: Fixture) {
  const review = await f.prepareScaffold();
  return () => f.workflow.confirmScaffold(review, f.action);
}

describe("onboarding setup workflow", () => {
  it("loads facts before starting optional scaffold, prerequisites and Pi in order without waiting for the scaffold", async () => {
    const f = fixture();
    const optional = f.hold("prepareWorkspaceScaffold");
    await f.workflow.load();
    expect(f.sequence).toEqual([
      "getWorkspaceSetupState",
      "loaded",
      "prepareWorkspaceScaffold",
      "prerequisites",
      "runPrerequisiteChecks",
      "piReadiness",
      "runPiReadinessCheck",
      "prerequisites",
      "piReadiness",
    ]);
    expect(f.last("loaded").state).toBe(state);
    expect(f.native.prepareWorkspaceScaffold).toHaveBeenCalledWith(state.recommendedPath);
    expect(f.native.runPrerequisiteChecks).toHaveBeenCalledWith(summary.root);
    expect(f.last("prerequisites").result).toEqual({ kind: "checked", report: prerequisiteReport });
    expect(f.last("piReadiness").result).toEqual({ kind: "checked", report: piReport });
    optional.reject(new Error("optional recommendation could not be reviewed"));
    await optional.promise.catch(() => undefined);
    expect(f.last("failed")).toBeUndefined();
  });

  it.each([
    ["pick and validate", pick, ["pickWorkspaceRoot", "selected"]],
    ["revalidate", revalidate, []],
  ] as const)(
    "publishes valid facts before running path-scoped prerequisite checks: %s",
    async (_name, run, prefix) => {
      const f = fixture();
      await run(f);
      expect(f.sequence).toEqual([
        ...prefix,
        "validateWorkspaceRoot",
        "validated",
        "prerequisites",
        "runPrerequisiteChecks",
        "prerequisites",
      ]);
      expect(f.native.validateWorkspaceRoot).toHaveBeenCalledWith(summary.root);
      expect(f.native.runPrerequisiteChecks).toHaveBeenCalledWith(summary.root);
      expect(f.last("validated")).toMatchObject({
        validation,
        message: expect.stringContaining("markers look good"),
      });
    },
  );

  it("publishes invalid markers without a prerequisite recheck or selection", async () => {
    const f = fixture();
    const invalid = { ...validation, valid: false };
    f.native.validateWorkspaceRoot.mockResolvedValueOnce(invalid);
    await pick(f);
    expect(f.last("validated")).toMatchObject({
      validation: invalid,
      message: expect.stringContaining("not a compatible"),
    });
    expect(f.native.runPrerequisiteChecks).not.toHaveBeenCalled();
    expect(f.native.selectWorkspaceRoot).not.toHaveBeenCalled();
  });

  it.each([
    [
      "folder",
      pick,
      "pickWorkspaceRoot",
      "Choose a folder to validate an existing Pivan workspace.",
    ],
    [
      "clone",
      pickClone,
      "pickDirectory",
      "Choose a destination folder before reviewing the clone command.",
    ],
    [
      "scaffold",
      pickScaffold,
      "pickDirectory",
      "Choose a destination folder before reviewing the workspace scaffold.",
    ],
  ] as const)(
    "leaves existing selection or review unchanged when the %s picker is cancelled",
    async (_name, run, port, message) => {
      const f = fixture();
      f.native[port].mockResolvedValueOnce(null);
      await run(f);
      expect(f.outcomes).toEqual([{ kind: "cancelled", message }]);
      expect(f.native.validateWorkspaceRoot).not.toHaveBeenCalled();
      expect(f.native.prepareWorkspaceClone).not.toHaveBeenCalled();
      expect(f.native.prepareWorkspaceScaffold).not.toHaveBeenCalled();
    },
  );

  it("selects then refreshes setup facts before publishing a connected workspace", async () => {
    const f = fixture();
    const refresh = f.hold("getWorkspaceSetupState");
    const result = connect(f);
    await Promise.resolve();
    expect(f.sequence).toEqual(["selectWorkspaceRoot", "getWorkspaceSetupState"]);
    expect(f.native.selectWorkspaceRoot).toHaveBeenCalledWith(summary.root);
    expect(f.action.onConnected).not.toHaveBeenCalled();
    refresh.resolve();
    await result;
    expect(f.action.onConnected).toHaveBeenCalledExactlyOnceWith({
      kind: "connected",
      summary,
      setupState: state,
    });
  });

  it("picks and prepares the derived clone target before confirming the exact reviewed command", async () => {
    const f = fixture();
    await pickClone(f);
    const target = "/new-parent/workspace";
    expect(f.sequence).toEqual([
      "pickDirectory",
      "cloneTargetPicked",
      "prepareWorkspaceClone",
      "cloneReviewed",
    ]);
    expect(f.native.pickDirectory).toHaveBeenCalledWith(
      "Choose destination folder for repository clone",
    );
    expect(f.native.prepareWorkspaceClone).toHaveBeenCalledWith(target, clonePlan.remote);
    expect(f.last("cloneReviewed").review.plan.command).toEqual([
      "git",
      "clone",
      clonePlan.remote,
      target,
    ]);
    expect(f.native.cloneWorkspace).not.toHaveBeenCalled();
    await f.workflow.confirmClone(f.last("cloneReviewed").review, f.action);
    expect(f.native.cloneWorkspace).toHaveBeenCalledExactlyOnceWith(target, true, clonePlan.remote);
    expect(f.sequence.slice(-3)).toEqual(["cloneWorkspace", "getWorkspaceSetupState", "connected"]);
  });

  it("picks and prepares the scaffold before creating the exact reviewed target", async () => {
    const f = fixture();
    await pickScaffold(f);
    const target = "/new-parent/workspace";
    expect(f.sequence).toEqual([
      "pickDirectory",
      "scaffoldTargetPicked",
      "prepareWorkspaceScaffold",
      "scaffoldReviewed",
    ]);
    expect(f.native.pickDirectory).toHaveBeenCalledWith(
      "Choose destination folder for new Pivan workspace",
    );
    expect(f.native.prepareWorkspaceScaffold).toHaveBeenCalledWith(target);
    expect(f.native.createWorkspaceScaffold).not.toHaveBeenCalled();
    await f.workflow.confirmScaffold(f.last("scaffoldReviewed").review, f.action);
    expect(f.native.createWorkspaceScaffold).toHaveBeenCalledExactlyOnceWith(target, true);
    expect(f.sequence.slice(-3)).toEqual([
      "createWorkspaceScaffold",
      "getWorkspaceSetupState",
      "connected",
    ]);
  });

  it("discards superseded clone completion and refuses an edited review before mutation", async () => {
    const f = fixture();
    const old = f.hold("prepareWorkspaceClone");
    const stale = f.workflow.prepareClone("/old", clonePlan.remote, f.action);
    f.native.prepareWorkspaceClone.mockResolvedValueOnce(clonePlan);
    const current = await f.prepareClone();
    old.resolve();
    await stale;
    expect(f.outcomes).toHaveLength(1);
    f.workflow.invalidateClone();
    await f.workflow.confirmClone(current, f.action);
    expect(f.native.cloneWorkspace).not.toHaveBeenCalled();
  });

  it.each(["resolves", "rejects"] as const)(
    "keeps the newer scaffold review when initial review %s late",
    async (finish) => {
      const f = fixture();
      const initial = deferred<WorkspaceScaffoldPlan>();
      f.native.prepareWorkspaceScaffold.mockReturnValueOnce(initial.promise);
      await f.workflow.load();
      await pickScaffold(f);
      const current = f.last("scaffoldReviewed");
      if (finish === "resolves") initial.resolve(scaffoldPlan);
      else initial.reject(new Error("stale preparation failure"));
      await initial.promise.catch(() => undefined);
      expect(f.outcomes.filter(({ kind }) => kind === "scaffoldReviewed")).toEqual([current]);
      expect(f.last("failed")).toBeUndefined();
      await f.workflow.confirmScaffold(current.review, f.action);
      expect(f.native.createWorkspaceScaffold).toHaveBeenCalledExactlyOnceWith(
        "/new-parent/workspace",
        true,
      );
    },
  );

  it("retains an incompatible clone with no setup refresh or connected callback", async () => {
    const f = fixture();
    const invalid = { ...validation, valid: false };
    f.native.cloneWorkspace.mockResolvedValueOnce({
      targetPath: "/retained",
      selected: false,
      validation: invalid,
      workspace: null,
    });
    await (
      await readyToConfirmClone(f)
    )();
    expect(f.last("incompatible")).toEqual({
      kind: "incompatible",
      validation: invalid,
      message: expect.stringContaining("retained at /retained."),
    });
    expect(f.native.getWorkspaceSetupState).not.toHaveBeenCalled();
    expect(f.action.onConnected).not.toHaveBeenCalled();
  });

  it("refuses every gated action without starting or calling native ports", async () => {
    const f = fixture();
    const clone = await f.prepareClone();
    const scaffold = await f.prepareScaffold();
    f.sequence.length = 0;
    f.action.onStart.mockClear();
    f.action.gate = evaluateWorkspaceActionGate(
      {
        checks: [
          makeSetupCheck({ id: "github-access", title: "GitHub access", status: "failed" }),
          makeSetupCheck({ id: "python3", title: "Python 3", status: "failed" }),
        ],
        setupLog: [],
      },
      false,
    );
    await pick(f);
    await revalidate(f);
    await connect(f);
    await pickClone(f);
    await f.prepareClone();
    await f.workflow.confirmClone(clone, f.action);
    await pickScaffold(f);
    await f.prepareScaffold();
    await f.workflow.confirmScaffold(scaffold, f.action);
    expect(f.sequence).toEqual(Array(9).fill("blocked"));
    expect(f.last("blocked")).toEqual({
      kind: "blocked",
      message: "Resolve required setup first: GitHub access: failed; Python 3: failed.",
    });
    expect(f.action.onStart).not.toHaveBeenCalled();
  });

  it("refuses missing, invalid and superseded plans even with an open gate", async () => {
    const f = fixture();
    await f.workflow.confirmClone(null, f.action);
    await f.workflow.confirmScaffold(null, f.action);
    const old = await f.prepareScaffold();
    f.native.prepareWorkspaceScaffold.mockResolvedValueOnce({ ...scaffoldPlan, canCreate: false });
    const uncreatable = await f.prepareScaffold();
    f.native.prepareWorkspaceClone.mockResolvedValueOnce({ ...clonePlan, canClone: false });
    await f.workflow.confirmClone(await f.prepareClone(), f.action);
    await f.workflow.confirmScaffold(old, f.action);
    await f.workflow.confirmScaffold(uncreatable, f.action);
    expect(f.native.cloneWorkspace).not.toHaveBeenCalled();
    expect(f.native.createWorkspaceScaffold).not.toHaveBeenCalled();
    expect(f.native.getWorkspaceSetupState).not.toHaveBeenCalled();
  });

  it.each([
    ["load workspace setup", "getWorkspaceSetupState", (f) => f.workflow.load()],
    ["choose workspace folder", "pickWorkspaceRoot", pick],
    ["choose workspace folder", "validateWorkspaceRoot", pick],
    ["validate workspace", "validateWorkspaceRoot", revalidate],
    ["connect workspace", "selectWorkspaceRoot", connect],
    ["connect workspace", "getWorkspaceSetupState", connect],
    ["choose clone destination", "prepareWorkspaceClone", pickClone],
    [
      "prepare clone",
      "prepareWorkspaceClone",
      (f) => f.workflow.prepareClone(clonePlan.targetPath, clonePlan.remote, f.action),
    ],
    ["choose scaffold destination", "prepareWorkspaceScaffold", pickScaffold],
    [
      "prepare workspace scaffold",
      "prepareWorkspaceScaffold",
      (f) => f.workflow.prepareScaffold(scaffoldPlan.targetPath, f.action),
    ],
  ] satisfies [string, Port, (f: Fixture) => unknown][])(
    "reports verb '%s' when %s rejects",
    async (verb, port, run) => {
      const f = fixture();
      const error = new Error("native refusal");
      f.native[port].mockRejectedValueOnce(error);
      await run(f);
      expect(f.last("failed")).toEqual({ kind: "failed", error, verb });
      expect(f.action.onConnected).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["clone workspace", "cloneWorkspace", readyToConfirmClone],
    ["create workspace scaffold", "createWorkspaceScaffold", readyToConfirmScaffold],
  ] as const)(
    "reports '%s' on confirmation failure without refresh or success",
    async (verb, port, prepare) => {
      const f = fixture();
      const confirm = await prepare(f);
      const error = new Error("native revalidation refused");
      f.native[port].mockRejectedValueOnce(error);
      await confirm();
      expect(f.last("failed")).toEqual({ kind: "failed", error, verb });
      expect(f.native.getWorkspaceSetupState).not.toHaveBeenCalled();
      expect(f.action.onConnected).not.toHaveBeenCalled();
    },
  );

  it("reports readiness errors with separate verbs and returns fresh reports on retry", async () => {
    const f = fixture();
    const error = new Error("checks unavailable");
    f.native.runPrerequisiteChecks.mockRejectedValueOnce(error);
    f.native.runPiReadinessCheck.mockRejectedValueOnce(error);
    await f.workflow.checkPrerequisites("");
    await f.workflow.checkPiReadiness();
    expect(f.last("prerequisites").result).toEqual({
      kind: "failed",
      error,
      verb: "run prerequisite checks",
    });
    expect(f.last("piReadiness").result).toEqual({
      kind: "failed",
      error,
      verb: "check Pi readiness",
    });
    expect(f.native.runPrerequisiteChecks).toHaveBeenCalledWith(undefined);
    await f.workflow.checkPrerequisites(summary.root);
    await f.workflow.checkPiReadiness();
    expect(f.last("prerequisites").result).toEqual({ kind: "checked", report: prerequisiteReport });
    expect(f.last("piReadiness").result).toEqual({ kind: "checked", report: piReport });
  });

  it.each([
    ["mount", "getWorkspaceSetupState", (f) => f.workflow.load()],
    ["folder picker", "pickWorkspaceRoot", pick],
    ["validation", "validateWorkspaceRoot", revalidate],
    ["selection", "selectWorkspaceRoot", connect],
    ["selection refresh", "getWorkspaceSetupState", connect],
    ["clone/scaffold picker", "pickDirectory", pickClone],
    ["clone preparation", "prepareWorkspaceClone", pickClone],
    ["scaffold preparation", "prepareWorkspaceScaffold", pickScaffold],
    ["prerequisites", "runPrerequisiteChecks", (f) => f.workflow.checkPrerequisites()],
    ["Pi", "runPiReadinessCheck", (f) => f.workflow.checkPiReadiness()],
  ] satisfies [string, Port, (f: Fixture) => unknown][])(
    "suppresses late follow-ups after disposal: %s",
    async (_name, port, run) => {
      const f = fixture();
      const late = f.hold(port);
      const result = run(f);
      await vi.waitFor(() => expect(f.native[port]).toHaveBeenCalledTimes(1));
      f.workflow.dispose();
      const sequenceOnDispose = f.sequence.slice();
      late.resolve();
      await result;
      await pick(f);
      expect(f.sequence).toEqual(sequenceOnDispose);
      expect(f.action.onConnected).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["clone", "cloneWorkspace", readyToConfirmClone, "resolve"],
    ["scaffold", "createWorkspaceScaffold", readyToConfirmScaffold, "reject"],
  ] as const)(
    "allows an admitted %s to settle after disposal but publishes nothing",
    async (_name, port, prepare, finish) => {
      const f = fixture();
      const confirm = await prepare(f);
      const late = f.hold(port);
      const confirmation = confirm();
      expect(f.native[port]).toHaveBeenCalledTimes(1);
      f.workflow.dispose();
      const sequenceOnDispose = f.sequence.slice();
      if (finish === "resolve") late.resolve();
      else late.reject(new Error("native failure after disposal"));
      await confirmation;
      expect(f.sequence).toEqual(sequenceOnDispose);
      expect(f.native.getWorkspaceSetupState).not.toHaveBeenCalled();
      expect(f.action.onConnected).not.toHaveBeenCalled();
    },
  );
});
