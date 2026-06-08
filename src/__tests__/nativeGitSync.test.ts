import { afterEach, describe, expect, it, vi } from "vitest";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";

describe("native Pi git sync build gating", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps production native git sync enabled by default", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "");

    expect(isNativePiGitSyncEnabled()).toBe(true);
  });

  it("disables native git sync in dev builds by default", () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "");

    expect(isNativePiGitSyncEnabled()).toBe(false);
  });

  it("allows explicit dev opt-in for native git sync testing", () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "1");

    expect(isNativePiGitSyncEnabled()).toBe(true);
  });

  it("accepts only clear truthy opt-in values", () => {
    vi.stubEnv("DEV", true);

    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "true");
    expect(isNativePiGitSyncEnabled()).toBe(true);

    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", " YES ");
    expect(isNativePiGitSyncEnabled()).toBe(true);

    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "on");
    expect(isNativePiGitSyncEnabled()).toBe(true);

    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "0");
    expect(isNativePiGitSyncEnabled()).toBe(false);

    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "false");
    expect(isNativePiGitSyncEnabled()).toBe(false);
  });
});
