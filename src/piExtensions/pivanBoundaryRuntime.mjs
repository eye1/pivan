import guard from "./pivanToolBoundaryGuard.ts";
import origin from "./pivanLogOrigin.mjs";

export default function pivanBoundaryRuntime(pi) {
  const beforeBashSpawn = guard(pi, true);
  origin(pi, beforeBashSpawn);
}
