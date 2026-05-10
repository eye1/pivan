import { combineReducers } from "@reduxjs/toolkit";

/** Top-level reducer — slices will be added as they are created in subsequent phases.
 *  Note: The live store is configured directly in `store.ts` with `configureStore({reducer: {...}})`.
 *  This file provides a composed reducer for testing purposes when you need to assemble
 *  a standalone Redux reducer without the full store middleware chain. */
export const rootReducer = combineReducers({
  // Placeholder — no slices registered yet.
  _placeholder: (state = null) => state,
});
