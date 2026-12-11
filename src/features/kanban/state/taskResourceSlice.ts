import { createSlice, isAnyOf, type PayloadAction } from "@reduxjs/toolkit";
import { summaryRefreshed, workspaceLoaded } from "../../workspace/state/workspaceSlice";
import type { TaskResource } from "../model/taskResources";

export type ResourceTarget = Pick<TaskResource, "role" | "source" | "path" | "branch"> & {
  path: string;
};
export type DirectoryObservation = { missing: boolean; reason: string | null };
export type ResourceRead = { target: ResourceTarget; key: string; request: string };
type ObservationSlot = ResourceRead & { result?: DirectoryObservation };
type Reveal = { request: string; rowId: string; error: string | null };
export type ResourceSection = {
  root: string | null;
  taskPath: string;
  revealIdentity: string;
  observations: Record<string, ObservationSlot>;
  reveal?: Reveal;
};

export const taskResourceSlice = createSlice({
  name: "taskResources",
  initialState: {} as Record<string, ResourceSection>,
  reducers: {
    targetsObserved(
      state,
      {
        payload,
      }: PayloadAction<{
        owner: string;
        root: string | null;
        taskPath: string;
        revealIdentity: string;
        keys: string[];
        reads: ResourceRead[];
      }>,
    ) {
      const { owner, root, taskPath, revealIdentity, keys, reads } = payload;
      const previous = state[owner];
      const sameContext = previous?.root === root && previous.taskPath === taskPath;
      const observations: ResourceSection["observations"] = {};
      if (sameContext) {
        for (const key of keys) {
          const slot = previous.observations[key];
          if (slot) observations[key] = slot;
        }
      }
      for (const read of reads) observations[read.key] = read;
      state[owner] = {
        root,
        taskPath,
        revealIdentity,
        observations,
        reveal:
          sameContext && previous.revealIdentity === revealIdentity ? previous.reveal : undefined,
      };
    },
    refreshStarted(state, { payload }: PayloadAction<{ owner: string; reads: ResourceRead[] }>) {
      const section = state[payload.owner];
      for (const read of payload.reads) {
        section.observations[read.key].request = read.request;
      }
      if (section.reveal?.error) delete section.reveal;
    },
    observationReceived(
      state,
      {
        payload,
      }: PayloadAction<{
        owner: string;
        key: string;
        request: string;
        result: DirectoryObservation;
      }>,
    ) {
      const slot = state[payload.owner]?.observations[payload.key];
      if (slot?.request === payload.request) slot.result = payload.result;
    },
    revealStarted(state, { payload }: PayloadAction<{ owner: string; reveal: Reveal }>) {
      state[payload.owner].reveal = payload.reveal;
    },
    revealSettled(
      state,
      { payload }: PayloadAction<{ owner: string; request: string; error: string | null }>,
    ) {
      const section = state[payload.owner];
      if (section?.reveal?.request !== payload.request) return;
      if (payload.error) section.reveal.error = payload.error;
      else delete section.reveal;
    },
    sectionClosed(state, { payload }: PayloadAction<string>) {
      delete state[payload];
    },
  },
  extraReducers: (builder) => {
    builder.addMatcher(isAnyOf(workspaceLoaded, summaryRefreshed), (state, { payload }) => {
      for (const [owner, section] of Object.entries(state)) {
        if (section.root !== payload.root) delete state[owner];
      }
    });
  },
});
