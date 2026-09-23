import type { RootState } from "../../../store/store";
import type { RecentsEntry } from "./recentsSlice";

export const selectRecentsEntries = (s: RootState): RecentsEntry[] => s.recents.entries;
export const selectRecentsPickerVisible = (s: RootState): boolean => s.uiPrefs.recentsPickerVisible;
