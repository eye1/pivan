import { useEffect, useState } from "react";
import { listenDutyChanged, readDuty } from "../../../services/duty";

export function useDutyEnabled(active: boolean): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let dispose: (() => void) | undefined;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void readDuty()
        .catch(() => false)
        .then((value) => {
          if (!disposed && current === generation) setEnabled(value);
        });
    };
    void listenDutyChanged(refresh)
      .then((unlisten) => {
        if (disposed) return unlisten();
        dispose = unlisten;
        refresh();
      })
      .catch(() => {
        if (!disposed) setEnabled(false);
      });
    return () => {
      disposed = true;
      dispose?.();
    };
  }, [active]);
  return active && enabled;
}
