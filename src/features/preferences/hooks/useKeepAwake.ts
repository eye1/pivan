import { useEffect, useRef, useState } from "react";
import {
  listenKeepAwakeStatus,
  readKeepAwakeStatus,
  setKeepAwakeEnabled,
  type KeepAwakeStatus,
} from "../../../services/keepAwake";

export function useKeepAwake() {
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null);
  const [readError, setReadError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const refresh = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let active = true;
    let latest = 0;
    let stop: (() => void) | undefined;
    async function read() {
      const request = ++latest;
      try {
        const result = await readKeepAwakeStatus();
        if (active && request === latest) {
          setStatus(result);
          setReadError(undefined);
        }
      } catch (reason) {
        if (active && request === latest) setReadError(String(reason));
      }
    }

    void listenKeepAwakeStatus(() => void read()).then(
      (unlisten) => {
        if (!active) {
          unlisten();
          return;
        }
        stop = unlisten;
        refresh.current = read;
        void read();
      },
      (reason: unknown) => {
        if (active) setReadError(String(reason));
      },
    );
    return () => {
      active = false;
      refresh.current = null;
      stop?.();
    };
  }, []);

  async function toggle() {
    if (!status || saving) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await setKeepAwakeEnabled(!status.enabled);
      await refresh.current?.();
    } catch (reason) {
      setSaveError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  return { status, error: saveError ?? readError ?? status?.error, saving, toggle };
}
