import { useDispatch, useSelector, useStore } from "react-redux";
import type { AppDispatch, RootState, store } from "./store";

/** Typed dispatch that knows about thunk return types. */
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();

/** Typed selector that knows RootState shape. */
export const useAppSelector = useSelector.withTypes<RootState>();

/** Read current facts on demand without subscribing to or retaining older snapshots. */
export const useAppStore = useStore.withTypes<typeof store>();
