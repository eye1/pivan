// One native-owned extension keeps the gate and sole Bash delegate wired by an
// explicit closure. No event-bus/global registration claim can defer strict checks
// to a missing or unrelated extension. Parser assets load lazily/fail closed.
import guard from "./pivanToolBoundaryGuard.ts";
import origin from "./pivanLogOrigin.mjs";

export default function pivanBoundaryRuntime(pi) {
  const beforeBashSpawn = guard(pi, true);
  origin(pi, beforeBashSpawn);
}
