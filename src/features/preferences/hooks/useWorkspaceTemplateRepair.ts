import { useEffect, useRef, useState } from "react";
import {
  confirmWorkspaceTemplateRepair,
  previewWorkspaceTemplateRepair,
  type TemplateRepairEffect,
  type TemplateRepairEntry,
  type TemplateRepairOutcome,
  type TemplateRepairPreview,
} from "../../../services/workspace";

type Choice = { entry: TemplateRepairEntry; effect: TemplateRepairEffect };

type RepairState =
  | { kind: "idle" | "loading" | "confirming" }
  | { kind: "preview"; preview: TemplateRepairPreview; choice?: Choice }
  | { kind: "outcome"; outcome: TemplateRepairOutcome }
  | { kind: "error"; message: string };

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

export function useWorkspaceTemplateRepair(root: string | null, onRestore: () => void) {
  const [state, setState] = useState<RepairState>({ kind: "idle" });
  const operation = useRef({ generation: 0, pending: false });
  useEffect(() => {
    const request = operation.current;
    return () => {
      request.generation += 1;
      request.pending = false;
    };
  }, [root]);

  function reset() {
    const request = operation.current;
    request.generation += 1;
    request.pending = false;
    setState({ kind: "idle" });
  }

  async function open() {
    if (!root || operation.current.pending) return;
    const request = operation.current;
    const generation = ++request.generation;
    request.pending = true;
    setState({ kind: "loading" });
    try {
      const preview = await previewWorkspaceTemplateRepair(root);
      if (request.generation !== generation) return;
      if (preview.workspaceRoot !== root) throw new Error("The preview is for another workspace.");
      setState({ kind: "preview", preview });
    } catch (error) {
      if (request.generation === generation) setState({ kind: "error", message: message(error) });
    } finally {
      if (request.generation === generation) request.pending = false;
    }
  }

  function choose(choice?: Choice) {
    setState((current) => (current.kind === "preview" ? { ...current, choice } : current));
  }

  async function confirm() {
    if (!root || state.kind !== "preview" || !state.choice || operation.current.pending) return;
    const request = operation.current;
    const generation = ++request.generation;
    request.pending = true;
    const { entry, effect } = state.choice;
    setState({ kind: "confirming" });
    try {
      const outcome = await confirmWorkspaceTemplateRepair(
        root,
        state.preview.id,
        entry.path,
        effect,
      );
      if (request.generation !== generation) return;
      setState({ kind: "outcome", outcome });
      if (outcome.effect === "restore") onRestore();
    } catch (error) {
      if (request.generation === generation) setState({ kind: "error", message: message(error) });
    } finally {
      if (request.generation === generation) request.pending = false;
    }
  }

  return { state, open, choose, confirm, reset };
}
