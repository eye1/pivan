import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState, AppDispatch } from "../store";
import { readSourceCatalog, readSourceDirectory } from "../../services/sourceBrowser";
import { sourceBrowserSlice } from "../slices/sourceBrowserSlice";

export const SOURCES_ROOT = "pivan:sources";
const actions = sourceBrowserSlice.actions;
export const loadSourceDirectory = createAsyncThunk<
  void,
  { path: string; checkout?: string },
  { state: RootState }
>(
  "sourceBrowser/loadDirectory",
  async ({ path, checkout }, { dispatch, getState, requestId }) => {
    const generation = getState().sourceBrowser.generation;
    dispatch(actions.requestStarted({ path, id: requestId }));
    try {
      const result = checkout
        ? { entries: await readSourceDirectory(checkout, path) }
        : { catalog: await readSourceCatalog() };
      dispatch(actions.requestSettled({ path, id: requestId, generation, ...result }));
    } catch (error) {
      dispatch(actions.requestSettled({ path, id: requestId, generation, error: String(error) }));
    }
  },
  { condition: ({ path }, { getState }) => !getState().sourceBrowser.requests[path] },
);
export const toggleSourceDirectory = createAsyncThunk<
  void,
  { path: string; open: boolean },
  { state: RootState; dispatch: AppDispatch }
>("sourceBrowser/toggleDirectory", async ({ path, open }, { dispatch, getState }) => {
  dispatch(actions.expansionChanged({ path, open }));
  if (!open) return;
  if (path === SOURCES_ROOT) {
    await dispatch(loadSourceDirectory({ path }));
    return;
  }
  const checkout = getState().sourceBrowser.catalog.find(
    (c) => path === c.path || path.startsWith(`${c.path}/`),
  );
  if (checkout) await dispatch(loadSourceDirectory({ path, checkout: checkout.path }));
});
export const refreshSources = createAsyncThunk<
  void,
  void,
  { state: RootState; dispatch: AppDispatch }
>("sourceBrowser/refresh", async (_, { dispatch, getState }) => {
  await dispatch(loadSourceDirectory({ path: SOURCES_ROOT }));
  const { expanded, catalog } = getState().sourceBrowser;
  if (!expanded.includes(SOURCES_ROOT)) return;
  await Promise.all(
    expanded.map(async (path) => {
      const checkout = catalog.find((c) => path === c.path || path.startsWith(`${c.path}/`));
      if (!checkout || !expanded.includes(`pivan:repository:${checkout.repository}`)) return;
      // Refresh visible expansions only; a collapsed ancestor suspends descendant reads.
      let parent = path;
      while (parent !== checkout.path) {
        parent = parent.slice(0, parent.lastIndexOf("/"));
        if (!expanded.includes(parent)) return;
      }
      await dispatch(loadSourceDirectory({ path, checkout: checkout.path }));
    }),
  );
});
