import type { AboutInfo, MemorySnapshot } from "../../../shared/diagnostics";
import { projectMemoryDiagnosticExport } from "../../../shared/diagnostics/memoryDiagnosticExport";
import type { MemoryOwnershipStats } from "../../../shared/diagnostics/memoryOwnership";

export async function collectMemoryDiagnostic<Dom, Profiler, Webview>(
  source: { generatedVia: "about-dialog" | "dev-bridge" | "script"; profilerLimit: number },
  capabilities: {
    load: () => Promise<{ about: AboutInfo; memory: MemorySnapshot }>;
    sample: () => {
      dom: Dom;
      profiler: Profiler;
      webview: Webview;
      ownership?: MemoryOwnershipStats | null;
    };
    timestamp: () => string;
  },
) {
  const inputs = await capabilities.load();
  const samples = capabilities.sample();
  return projectMemoryDiagnosticExport({
    ...inputs,
    ...samples,
    ...source,
    generatedAt: capabilities.timestamp(),
  });
}

export async function copyDiagnosticText(
  text: () => string | Promise<string>,
  write: ((value: string) => Promise<void>) | undefined,
): Promise<"copied" | "failed"> {
  if (!write) return "failed";
  try {
    const value = await text();
    if (!value) return "failed";
    await write(value);
    return "copied";
  } catch {
    return "failed";
  }
}
