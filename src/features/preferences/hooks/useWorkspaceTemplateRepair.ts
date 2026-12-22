import { useLayoutEffect, useRef, useState } from "react";
import {
  getWorkspaceTemplateRepairFacts,
  type TemplateRepairFacts,
} from "../../../services/workspace";

export type OpenTemplateRepair = (facts: TemplateRepairFacts) => Promise<boolean>;

export function useWorkspaceTemplateRepair(root: string | null, onRecheck: () => void) {
  const [status, setStatus] = useState<"idle" | "opening" | "error">("idle");
  const active = useRef<AbortController | null>(null);

  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [root],
  );

  async function open(launch?: OpenTemplateRepair, onOpened?: () => void) {
    if (!root || active.current) return;
    if (!launch) {
      setStatus("error");
      return;
    }
    const request = new AbortController();
    active.current = request;
    setStatus("opening");
    try {
      const facts = await getWorkspaceTemplateRepairFacts(root);
      if (request.signal.aborted) return;
      if (facts.workspaceRoot !== root) throw new Error("Selected workspace changed.");
      if (facts.entries.length === 0) {
        setStatus("idle");
        onRecheck();
        return;
      }
      const opened = await launch(facts);
      if (request.signal.aborted) return;
      setStatus(opened ? "idle" : "error");
      if (opened) onOpened?.();
    } catch {
      if (!request.signal.aborted) setStatus("error");
    } finally {
      if (active.current === request) active.current = null;
    }
  }

  return { status, open, clearError: () => setStatus((s) => (s === "error" ? "idle" : s)) };
}
