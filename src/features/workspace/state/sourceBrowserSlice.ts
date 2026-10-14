import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { FileTreeEntry } from "../../../types";
import type { SourceCheckout } from "../../../services/sourceBrowser";
import { workspaceLoaded, summaryRefreshed } from "./workspaceSlice";
import { SOURCES_ROOT, checkoutForPath } from "../domain/sourceCapabilities";

interface SourceBrowserState {
  workspaceRoot: string | null;
  generation: number;
  initialVisitStarted: boolean;
  catalogLoaded: boolean;
  catalog: SourceCheckout[];
  entries: Record<string, FileTreeEntry[]>;
  requests: Record<string, string>;
  errors: Record<string, string>;
  expanded: string[];
  selected: string | null;
}
const initialState: SourceBrowserState = {
  workspaceRoot: null,
  generation: 0,
  initialVisitStarted: false,
  catalogLoaded: false,
  catalog: [],
  entries: {},
  requests: {},
  errors: {},
  expanded: [],
  selected: null,
};
export const sourceBrowserSlice = createSlice({
  name: "sourceBrowser",
  initialState,
  reducers: {
    initialVisitStarted(state) {
      if (!state.workspaceRoot || state.initialVisitStarted) return;
      state.initialVisitStarted = true;
    },
    expansionChanged(state, { payload }: PayloadAction<{ path: string; open: boolean }>) {
      if (payload.path === SOURCES_ROOT) return; // Catalog identity is not expansion intent.
      if (payload.open && !state.expanded.includes(payload.path)) state.expanded.push(payload.path);
      if (!payload.open) state.expanded = state.expanded.filter((p) => p !== payload.path);
    },
    selectionChanged(state, { payload }: PayloadAction<string | null>) {
      state.selected = payload;
    },
    requestStarted(state, { payload }: PayloadAction<{ path: string; id: string }>) {
      state.requests[payload.path] = payload.id;
      delete state.errors[payload.path];
    },
    requestSettled(
      state,
      {
        payload,
      }: PayloadAction<{
        path: string;
        id: string;
        generation: number;
        entries?: FileTreeEntry[];
        catalog?: SourceCheckout[];
        error?: string;
      }>,
    ) {
      if (state.generation !== payload.generation || state.requests[payload.path] !== payload.id)
        return;
      delete state.requests[payload.path];
      if (payload.error) {
        state.errors[payload.path] = payload.error;
        return;
      }
      if (
        payload.entries &&
        JSON.stringify(state.entries[payload.path]) !== JSON.stringify(payload.entries)
      )
        state.entries[payload.path] = payload.entries;
      if (payload.catalog) state.catalogLoaded = true;
      if (payload.catalog && JSON.stringify(state.catalog) !== JSON.stringify(payload.catalog)) {
        state.catalog = payload.catalog;
        const authorized = (path: string) => checkoutForPath(state.catalog, path) !== undefined;
        for (const path of Object.keys(state.entries))
          if (!authorized(path)) delete state.entries[path];
        for (const path of Object.keys(state.requests))
          if (!authorized(path)) delete state.requests[path];
        for (const path of Object.keys(state.errors))
          if (!authorized(path)) delete state.errors[path];
        state.expanded = state.expanded.filter(
          (path) => path.startsWith("pivan:") || authorized(path),
        );
        if (state.selected && !authorized(state.selected)) state.selected = null;
      }
    },
    worktreeRemoved(state, { payload }: PayloadAction<string>) {
      state.generation += 1;
      state.requests = {};
      state.catalog = state.catalog.filter((c) => c.path !== payload);
      const matches = (p: string) => p === payload || p.startsWith(`${payload}/`);
      for (const path of Object.keys(state.entries)) if (matches(path)) delete state.entries[path];
      for (const path of Object.keys(state.errors)) if (matches(path)) delete state.errors[path];
      state.expanded = state.expanded.filter((p) => !matches(p));
      if (state.selected && matches(state.selected)) state.selected = null;
    },
    entryRemoved(state, { payload }: PayloadAction<string>) {
      const matches = (p: string) => p === payload || p.startsWith(`${payload}/`);
      for (const path of Object.keys(state.entries)) if (matches(path)) delete state.entries[path];
      for (const path of Object.keys(state.requests))
        if (matches(path)) delete state.requests[path];
      state.expanded = state.expanded.filter((p) => !matches(p));
      if (state.selected && matches(state.selected)) state.selected = null;
    },
  },
  extraReducers: (builder) => {
    builder.addMatcher(
      (action): action is ReturnType<typeof workspaceLoaded> =>
        workspaceLoaded.match(action) || summaryRefreshed.match(action),
      (state, action) => {
        if (state.workspaceRoot !== action.payload.root)
          return {
            ...initialState,
            workspaceRoot: action.payload.root,
            generation: state.generation + 1,
          };
      },
    );
  },
});
