export function createLaunchLifetime() {
  let cancelled = false;
  let settled = false;
  let resolve: (ready: boolean) => void = () => undefined;
  const readiness = new Promise<boolean>((next) => {
    resolve = next;
  });
  const settle = (ready: boolean) => {
    if (settled) return;
    settled = true;
    resolve(ready);
  };
  return {
    isCurrent: () => !cancelled,
    ready: () => settle(true),
    waitUntilReady: () => readiness,
    cancel: () => {
      cancelled = true;
      settle(false);
    },
  };
}

export type LaunchLifetime = ReturnType<typeof createLaunchLifetime>;
