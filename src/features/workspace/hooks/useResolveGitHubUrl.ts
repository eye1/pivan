import { useCallback, useRef } from "react";
import { resolveGitHubUrl } from "../../../services/git";

export function useResolveGitHubUrl() {
  const tokenRef = useRef(0);

  const resolve = useCallback(async (path: string): Promise<string | null> => {
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    try {
      const url = await resolveGitHubUrl(path);
      if (tokenRef.current !== token) {
        return null;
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
