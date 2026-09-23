import type { GitClock } from "../application/statusRuntime";

export const gitClock: GitClock = {
  now: () => Date.now(),
  elapsed: () => performance.now(),
  schedule: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};
