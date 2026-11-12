import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import {
  getClaudeCodeSubscription,
  saveClaudeCodeSubscription,
  recheckClaudeCodeSubscription,
} from "../../services/claudeCodeSubscription";
import { claudeCodeRequested, claudeCodeReceived, claudeCodeFailed } from "../slices/uiPrefsSlice";

type Operation = { kind: "read" } | { kind: "recheck" } | { kind: "save"; enabled: boolean };

/** Reopening Settings reads the saved choice and cached startup observation only. */
export const applyClaudeCodeSubscription = createAsyncThunk<void, Operation>(
  "uiPrefs/applyClaudeCodeSubscription",
  async (operation, { dispatch, getState, requestId }) => {
    const previous = (getState() as RootState).uiPrefs.claudeCode.value;
    dispatch(claudeCodeRequested({ requestId, operation: operation.kind }));
    try {
      let value;
      if (operation.kind === "save") {
        if (!previous) throw new Error("Reload Claude Code settings before saving.");
        value = await saveClaudeCodeSubscription(operation.enabled, previous.revision);
      } else if (operation.kind === "recheck") {
        value = await recheckClaudeCodeSubscription();
      } else {
        value = await getClaudeCodeSubscription();
      }
      dispatch(claudeCodeReceived({ requestId, value }));
    } catch (error) {
      dispatch(claudeCodeFailed({ requestId, error: String(error) }));
    }
  },
  {
    condition: (operation, { getState }) => {
      const current = (getState() as RootState).uiPrefs.claudeCode;
      // A reopen cannot retire an in-flight save/recheck acknowledgment. Passive
      // reads may supersede older reads; request IDs discard their late replies.
      if (current.applying && (current.operation !== "read" || operation.kind !== "read"))
        return false;
      return operation.kind !== "recheck" || current.value?.presence !== "present";
    },
  },
);
