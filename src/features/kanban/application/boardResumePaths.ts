export type BoardResumeLookup = {
  taskPath: string;
  sessionPath: string;
  lookupKey: string;
};

export type BoardResumePaths = Record<string, { lookupKey: string; path: string | null }>;

export function resolveBoardResumePaths(
  lookups: readonly BoardResumeLookup[],
  resolvePath: (sessionPath: string) => Promise<string | null>,
  publish: (paths: BoardResumePaths) => void,
) {
  let cancelled = false;
  const resolution =
    lookups.length === 0
      ? Promise.resolve([])
      : Promise.all(
          lookups.map(async ({ taskPath, lookupKey, sessionPath }) => {
            let path: string | null;
            try {
              path = await resolvePath(sessionPath);
            } catch {
              path = null;
            }
            return [taskPath, { lookupKey, path }] as const;
          }),
        );
  void resolution.then((entries) => {
    if (!cancelled) publish(Object.fromEntries(entries));
  });
  return () => {
    cancelled = true;
  };
}
