import { describe, expect, it } from "vitest";
import {
  createLaunchLifetime,
  launchOrdinarySession,
  closeSession,
  launchGuidedSession,
  applyLaunchPreferences,
  type PreferenceCapabilities,
} from "../features/session-launch/application/index";

type OrdinaryLaunchCapabilities = Parameters<typeof launchOrdinarySession>[2];
type GuidedLaunchCapabilities = Parameters<typeof launchGuidedSession>[1];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function ordinary(overrides: Partial<OrdinaryLaunchCapabilities> = {}) {
  const effects: string[] = [];
  const ports: OrdinaryLaunchCapabilities = {
    start: async () => {
      effects.push("start");
      return 7;
    },
    name: async (name) => {
      effects.push(`name:${name}`);
    },
    configure: async () => {
      effects.push("preferences");
      return ["warning"];
    },
    restore: async () => {
      effects.push("restore");
    },
    connected: (id, warnings) => effects.push(`connected:${id}:${warnings.join()}`),
    recordInitialPrompt: (id, prompt) => effects.push(`record:${id}:${prompt}`),
    resumeSelected: async (id) => {
      effects.push(`history:${id}`);
    },
    sendRaw: async (json) => {
      effects.push(JSON.parse(json).type);
    },
    running: () => effects.push("running"),
    sendPrompt: async (prompt) => {
      effects.push(`prompt:${prompt}`);
    },
    failed: (_error, context) => effects.push(`failed:${context}`),
    ...overrides,
  };
  return { ports, effects };
}
const request = {
  sessionId: "s",
  sessionName: "Pi 1",
  initialPrompt: "hello",
  resume: null,
} as const;

async function reachConnected(effects: string[], warnings = "") {
  for (
    let turn = 0;
    turn < 10 && !effects.some((effect) => effect.startsWith("connected:"));
    turn++
  )
    await Promise.resolve();
  expect(effects).toContain(`connected:7:${warnings}`);
}

describe("ordinary launch lifetime", () => {
  it("stops selected Resume at native ownership refusal without history, prompt or incumbent cleanup", async () => {
    const refusal = new Error("Resume refused: this session already has a live Pivan worker");
    const { ports, effects } = ordinary({
      start: async () => {
        throw refusal;
      },
      failed: (error, context) => {
        expect(error).toBe(refusal);
        effects.push(context);
      },
    });
    const lifetime = createLaunchLifetime();
    await launchOrdinarySession({ ...request, resume: "selected" }, lifetime, ports);
    expect(effects).toEqual(["start AI session"]);
    expect(lifetime.isCurrent()).toBe(false);
  });
  it("keeps name/preferences, prompt facts, connection and prompt transport ordering", async () => {
    const { ports, effects } = ordinary();
    await launchOrdinarySession(request, createLaunchLifetime(), ports);
    expect(effects).toEqual([
      "start",
      "name:Pi 1",
      "preferences",
      "record:7:hello",
      "connected:7:warning",
      "running",
      "prompt:hello",
    ]);
  });
  it.each(["selected", "picker"] as const)(
    "waits for the event response listener before %s resume",
    async (resume) => {
      const { ports, effects } = ordinary();
      const lifetime = createLaunchLifetime();
      const pending = launchOrdinarySession({ ...request, resume }, lifetime, ports);
      await reachConnected(effects);
      expect(effects).not.toContain("prompt:hello");
      lifetime.ready();
      await pending;
      expect(effects).not.toContain("preferences");
      expect(effects.filter((effect) => effect.startsWith("name:"))).toEqual(
        resume === "selected" ? [] : ["name:Pi 1"],
      );
      expect(effects).toEqual(
        resume === "selected"
          ? ["start", "restore", "connected:7:", "history:7", "get_state", "get_messages"]
          : ["start", "name:Pi 1", "connected:7:", "list_sessions"],
      );
      expect(effects).not.toContain("prompt:hello");
    },
  );
  it.each(["start", "name", "configure"] as const)(
    "suppresses follow-ups when closed during %s",
    async (stage) => {
      const gate = deferred<never>();
      const entered = deferred<void>();
      const { ports, effects } = ordinary({
        [stage]: () => {
          entered.resolve();
          return gate.promise;
        },
      });
      const lifetime = createLaunchLifetime();
      const pending = launchOrdinarySession(request, lifetime, ports);
      await entered.promise;
      const before = [...effects];
      await closeSession(lifetime, {
        clearPresentation: () => {},
        clearFacts: () => {},
        closeNative: async () => {},
      });
      gate.resolve((stage === "start" ? 7 : stage === "configure" ? [] : undefined) as never);
      await pending;
      expect(effects).toEqual(before);
    },
  );
  it.each(["selected", "picker"] as const)("disposal cancels readiness for %s", async (resume) => {
    const { ports, effects } = ordinary();
    const lifetime = createLaunchLifetime();
    const pending = launchOrdinarySession({ ...request, resume }, lifetime, ports);
    await reachConnected(effects);
    lifetime.cancel();
    lifetime.ready();
    await pending;
    expect(effects).not.toContain("list_sessions");
    expect(effects).not.toContain("history:7");
    expect(effects).not.toContain("get_state");
    expect(effects).not.toContain("prompt:hello");
  });
  it("reports name failure without connection and suppresses errors after disposal", async () => {
    const { ports, effects } = ordinary({
      name: async () => {
        throw new Error("name failed");
      },
    });
    await launchOrdinarySession(request, createLaunchLifetime(), ports);
    expect(effects).toEqual(["start", "failed:initialize AI session name"]);
    const gate = deferred<number>();
    const late = ordinary({ start: () => gate.promise });
    const lifetime = createLaunchLifetime();
    const pending = launchOrdinarySession(request, lifetime, late.ports);
    lifetime.cancel();
    gate.reject(new Error("late"));
    await pending;
    expect(late.effects).toEqual([]);
  });
  it("clears presentation/facts and cancels before awaiting native close, retaining rejection", async () => {
    const lifetime = createLaunchLifetime();
    const effects: string[] = [];
    await expect(
      closeSession(lifetime, {
        clearPresentation: () => effects.push("presentation"),
        clearFacts: () => effects.push("facts"),
        closeNative: async () => {
          expect(lifetime.isCurrent()).toBe(false);
          effects.push("native");
          throw new Error("close failed");
        },
      }),
    ).rejects.toThrow("close failed");
    expect(effects).toEqual(["presentation", "facts", "native"]);
  });
});

function guided(overrides: Partial<GuidedLaunchCapabilities> = {}) {
  const effects: string[] = [];
  const ports: GuidedLaunchCapabilities = {
    connecting: () => effects.push("connecting"),
    start: async () => {
      effects.push("start");
      return 42;
    },
    configureCreator: async () => {
      effects.push("consent");
      return null;
    },
    name: async () => {
      effects.push("name");
    },
    rememberName: async () => {
      effects.push("provenance");
    },
    configure: async () => {
      effects.push("preferences");
      return [];
    },
    recordPrompt: () => effects.push("record"),
    connected: () => effects.push("connected"),
    land: () => effects.push("land"),
    running: () => effects.push("running"),
    sendPrompt: async () => {
      effects.push("prompt");
    },
    warnings: (warnings) => effects.push(`warnings:${warnings.join()}`),
    ...overrides,
  };
  return { effects, ports };
}
const guidedRequest = {
  rpcSessionId: "g",
  sessionName: "Create task",
  prompt: "exact prompt",
  autostart: true,
  fromDialog: true,
};

describe("guided launch is distinct from ordinary launch", () => {
  it("captures consent before naming/provenance and records prompt before landing", async () => {
    const { ports, effects } = guided();
    expect(await launchGuidedSession(guidedRequest, ports)).toEqual({
      rpcSessionId: "g",
      cockpitSessionId: 42,
      prompt: "exact prompt",
    });
    expect(effects).toEqual([
      "connecting",
      "start",
      "consent",
      "name",
      "provenance",
      "preferences",
      "record",
      "connected",
      "land",
      "running",
      "prompt",
      "warnings:",
    ]);
  });
  it("records a dialog creation without Autostart and skips a delegated one", async () => {
    const { ports, effects } = guided({
      rememberName: async () => {
        throw new Error("unsupported");
      },
    });
    await launchGuidedSession({ ...guidedRequest, autostart: false }, ports);
    expect(effects).toContain("consent");
    expect(effects).toContain("prompt");
    const delegated = guided();
    await launchGuidedSession(
      { ...guidedRequest, autostart: false, fromDialog: false },
      delegated.ports,
    );
    expect(delegated.effects).not.toContain("consent");
  });
  it("retains manual recovery warning for failed consent and rejects name failures before landing", async () => {
    const { ports, effects } = guided({
      configureCreator: async () => {
        throw new Error("unsupported");
      },
    });
    await launchGuidedSession(guidedRequest, ports);
    expect(effects[effects.length - 1]).toContain("manual Start");
    const failed = guided({
      name: async () => {
        throw new Error("name failed");
      },
    });
    await expect(launchGuidedSession(guidedRequest, failed.ports)).rejects.toThrow("name failed");
    expect(failed.effects).not.toContain("land");
    expect(failed.effects).not.toContain("prompt");
  });
  it("retains the existing landing when prompt transport rejects", async () => {
    const { ports, effects } = guided({
      sendPrompt: async () => {
        throw new Error("prompt failed");
      },
    });
    await expect(launchGuidedSession(guidedRequest, ports)).rejects.toThrow("prompt failed");
    expect(effects).toContain("land");
    expect(effects).not.toContain("warnings:");
  });
});

it("preserves override precedence, live default sampling and ordinary/guided warning labels", async () => {
  const observed: unknown[] = [];
  const ports: PreferenceCapabilities = {
    setExplicitModel: async (_id, model) => {
      observed.push(model);
    },
    defaultModel: async (input) => {
      observed.push(input);
      return { warning: null };
    },
    thinking: async (input) => {
      observed.push(input);
      return { warning: "thinking warning" };
    },
    defaultThinking: async (input) => {
      observed.push(input);
      return { warning: null };
    },
    formatError: (error) => String(error),
  };
  for (const includeDefaultModelLabel of [true, false]) {
    observed.length = 0;
    expect(
      await applyLaunchPreferences(
        {
          sessionId: "s",
          overrides: { thinkingLevel: "high" },
          defaultModel: () => ({ provider: "p", id: "m" }),
          defaultThinking: () => "low",
          includeDefaultModelLabel,
        },
        ports,
      ),
    ).toEqual(["thinking warning"]);
    expect(observed).toEqual([
      { sessionId: "s", defaultModel: { provider: "p", id: "m" } },
      {
        sessionId: "s",
        requestedLevel: "high",
        requestLabel: "Pi thinking override",
        modelLabel: includeDefaultModelLabel ? "p/m" : null,
      },
    ]);
  }
});
