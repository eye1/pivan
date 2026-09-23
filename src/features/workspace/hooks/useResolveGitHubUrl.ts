import { useCallback, useRef } from "react";
import { resolveGitHubUrl } from "../../../services/git";

/**
 * Wraps resolveGitHubUrl with a stale-request token so that only the most
 * recent resolution's result is accepted.  Extracted from ProjectTreePanel's
 * openContextMenu to keep the component focused on UI concerns.
 */
export function useResolveGitHubUrl() {
  const tokenRef = useRef(0);

  const resolve = useCallback(async (path: string): Promise<string | null> => {
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    try {
      const url = await resolveGitHubUrl(path);
      if (tokenRef.current !== token) {
        return null; // stale — a newer request was started
      }
      return url ?? null;
    } catch {
      if (tokenRef.current !== token) {
        return null;
      }
      return null;
    }
  }, []);

  return { resolve };
}
