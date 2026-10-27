import { useLayoutEffect } from "react";
import { observeFrontendResetSafety } from "../lib/frontendResetSafety";

/** Isolated boolean-only scope; never captures an owner's render/catalog/draft environment. */
export function useFrontendResetSafety(name: string, unsafe: boolean) {
  useLayoutEffect(() => observeFrontendResetSafety(name, unsafe), [name, unsafe]);
}
