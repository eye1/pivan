import { Session } from "node:inspector/promises";
import { expect } from "vitest";

// Inspect only the test worker's lexical environments, not the full object graph.
// No app attachment, heap dump, forced GC or collection-timing assumption.
export async function capturedBindings(callback: object): Promise<string[]> {
  const inspector = new Session();
  const global = globalThis as typeof globalThis & { __pivanUiCaptureTest?: object };
  global.__pivanUiCaptureTest = callback;
  inspector.connect();
  try {
    const { result } = await inspector.post("Runtime.evaluate", {
      expression: "globalThis.__pivanUiCaptureTest",
      objectGroup: "pivan-ui-callback-test",
    });
    expect(result.objectId).toBeDefined();
    const properties = await inspector.post("Runtime.getProperties", {
      objectId: result.objectId!,
    });
    const scopesId = properties.internalProperties?.find((p) => p.name === "[[Scopes]]")?.value
      ?.objectId;
    expect(scopesId).toBeDefined();
    const scopes = await inspector.post("Runtime.getProperties", { objectId: scopesId! });
    // Include Vite block scopes and destructured parameter environments.
    const closures = scopes.result.filter(
      (p) => /^\d+$/.test(p.name) && p.value?.description !== "Global",
    );
    expect(closures.length).toBeGreaterThan(0);
    expect(closures.length).toBeLessThan(10);
    const names: string[] = [];
    for (const closure of closures) {
      expect(closure.value?.objectId).toBeDefined();
      const bindings = await inspector.post("Runtime.getProperties", {
        objectId: closure.value!.objectId!,
      });
      names.push(...bindings.result.map((p) => p.name));
    }
    return names;
  } finally {
    delete global.__pivanUiCaptureTest;
    try {
      await inspector.post("Runtime.releaseObjectGroup", { objectGroup: "pivan-ui-callback-test" });
    } finally {
      inspector.disconnect();
    }
  }
}
