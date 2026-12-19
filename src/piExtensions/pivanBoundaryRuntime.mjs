import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import process from "node:process";
import guard from "./pivanToolBoundaryGuard.ts";
import origin from "./pivanLogOrigin.mjs";

export default function pivanBoundaryRuntime(pi) {
  const beforeBashSpawn = guard(pi, true);
  origin(pi, beforeBashSpawn);
  pi.registerTool({
    ...createReadToolDefinition(process.cwd()),
    defaultActive: false,
    executionMode: "sequential",
    execute(toolCallId, args, signal, onUpdate, ctx) {
      return createReadToolDefinition(ctx.cwd, {
        autoResizeImages: pi.getSettings().images?.autoResize,
      }).execute(toolCallId, args, signal, onUpdate, ctx);
    },
  });
}
