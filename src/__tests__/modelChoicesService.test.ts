import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("preserves fresh legacy reads and transports scoped source/cancel requests additively", async () => {
  vi.mocked(invoke).mockResolvedValue({ models: [] });
  await piRpcGetAvailableModelsSnapshot();
  expect(invoke).toHaveBeenLastCalledWith("pi_rpc_get_available_models_snapshot");
  const request = { id: "synthetic-catalog", source: "general" as const };
  await piRpcGetAvailableModelsSnapshot(request);
  expect(invoke).toHaveBeenLastCalledWith("pi_rpc_get_available_models_snapshot", {
    preparation: request,
  });
  await piRpcGetAvailableModelsSnapshot({ ...request, cancel: true });
  expect(invoke).toHaveBeenLastCalledWith("pi_rpc_get_available_models_snapshot", {
    preparation: { ...request, cancel: true },
  });
});
