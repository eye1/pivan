import type { RootState } from "../store";
import type { RecentsEntry } from "../slices/recentsSlice";

export const selectRecentsEntries = (s: RootState): RecentsEntry[] => s.recents.entries;
export const selectRecentsPickerVisible = (s: RootState): boolean =>
  s.uiPrefs.recentsPickerVisible;
