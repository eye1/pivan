import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { SourceCheckout, SourceWorktreeResult } from "../../../services/sourceBrowser";
import { workspaceLoaded } from "./workspaceSlice";

export interface RemoveWorktreeRequest {
  id: string;
  workspace: string;
  checkout: SourceCheckout;
  generation: number;
  operation: "idle" | "checking" | "removing";
  result: SourceWorktreeResult | null;
  error: string | null;
}

export interface CreateEntryRequest {
  sourceCheckout?: string;
  parentPath: string;
  kind: "directory" | "md" | "txt";
  value: string;
}

export interface DeleteEntryRequest {
  sourceCheckout?: string;
  parentPath: string;
  targetPath: string;
  kind: "file" | "directory";
}

interface ModalState {
  removeWorktreeRequest: RemoveWorktreeRequest | null;
  createEntryRequest: CreateEntryRequest | null;
  deleteEntryRequest: DeleteEntryRequest | null;
}

const initialState: ModalState = {
  removeWorktreeRequest: null,
  createEntryRequest: null,
  deleteEntryRequest: null,
};

export const modalSlice = createSlice({
  name: "modal",
  initialState,
  reducers: {
    removeWorktreeRequestSet(state, action: PayloadAction<RemoveWorktreeRequest | null>) {
      if (!state.removeWorktreeRequest || state.removeWorktreeRequest.operation === "idle")
        state.removeWorktreeRequest = action.payload;
    },
    worktreeRequestUpdated(
      state,
      {
        payload,
      }: PayloadAction<{
        id: string;
        operation: RemoveWorktreeRequest["operation"];
        result?: SourceWorktreeResult | null;
        error?: string | null;
      }>,
    ) {
      if (state.removeWorktreeRequest?.id === payload.id)
        Object.assign(state.removeWorktreeRequest, payload);
    },
    createEntryRequestSet(state, action: PayloadAction<CreateEntryRequest | null>) {
      state.createEntryRequest = action.payload;
    },
    deleteEntryRequestSet(state, action: PayloadAction<DeleteEntryRequest | null>) {
      state.deleteEntryRequest = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(workspaceLoaded, (state, action) => {
      if (state.removeWorktreeRequest?.workspace !== action.payload.root)
        state.removeWorktreeRequest = null;
    });
  },
});

export const {
  createEntryRequestSet,
  deleteEntryRequestSet,
  removeWorktreeRequestSet,
  worktreeRequestUpdated,
} = modalSlice.actions;
