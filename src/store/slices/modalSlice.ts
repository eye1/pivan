import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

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
  createEntryRequest: CreateEntryRequest | null;
  deleteEntryRequest: DeleteEntryRequest | null;
}

const initialState: ModalState = {
  createEntryRequest: null,
  deleteEntryRequest: null,
};

export const modalSlice = createSlice({
  name: "modal",
  initialState,
  reducers: {
    createEntryRequestSet(state, action: PayloadAction<CreateEntryRequest | null>) {
      state.createEntryRequest = action.payload;
    },
    deleteEntryRequestSet(state, action: PayloadAction<DeleteEntryRequest | null>) {
      state.deleteEntryRequest = action.payload;
    },
  },
});

export const { createEntryRequestSet, deleteEntryRequestSet } = modalSlice.actions;
