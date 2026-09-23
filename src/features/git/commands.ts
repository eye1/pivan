/** Explicit outer Git commands. Native services retain repository authority;
 * background refresh/sync publish facts without navigation intent. */
export {
  loadAllGitStatus,
  loadDiff,
  flushPendingGitSync,
  runHarnessGitCleanup,
  commitAndPushRepo,
  commitAndPushSelectedRepo,
} from "./state/gitThunks";
