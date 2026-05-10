import { useDispatch, useSelector } from "react-redux";
import type { AppDispatch, RootState } from "./store";

/** Typed dispatch that knows about thunk return types. */
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();

/** Typed selector that knows RootState shape. */
export const useAppSelector = useSelector.withTypes<RootState>();
