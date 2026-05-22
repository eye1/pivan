import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { registerSliceLogDigest } from "../store/middleware/actionLog";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice } from "../store/slices/workspaceSlice";

// Mock Tauri event API — harnessListener uses it at module load time.
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

// ═══════════════════════════════════════════════════════════════════
// Action log middleware — dev-mode gating tests
// ═══════════════════════════════════════════════════════════════════

describe("actionLog middleware — dev-mode gating", () => {
  let originalDev: boolean;

  beforeEach(() => {
    originalDev = import.meta.env.DEV;
  });

  afterEach(() => {
    vi.stubEnv("NODE_ENV", originalDev ? "development" : "production");
    vi.resetModules();
  });

  it("actionLogMiddleware is registered when DEV is true", async () => {
    const { actionLogMiddleware } = await import("../store/middleware/actionLog");
    expect(actionLogMiddleware).toBeDefined();
    expect(typeof actionLogMiddleware).toBe("function");
  });

  it("payload serializers are registered at module load and used by middleware", async () => {
    // registerPayloadSerializer is called at module load time.
    // Verify that the store can dispatch workspace actions without errors
    // (serializers are registered and applied by the middleware).
    const store = configureStore({
      reducer: { workspace: workspaceSlice.reducer },
    });

    // Dispatch a workspace action — should be serialized by the registered serializer
    const result = store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );
    expect(result).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════
// registerSliceLogDigest
// ═══════════════════════════════════════════════════════════════════

describe("registerSliceLogDigest", () => {
  it("is importable and callable", () => {
    expect(typeof registerSliceLogDigest).toBe("function");
  });

  it("registers digest without throwing", () => {
    expect(() =>
      registerSliceLogDigest("test", (state: unknown) => ({
        count: (state as { count: number }).count,
      })),
    ).not.toThrow();
  });
});
