import { useEffect, useRef, useState } from "react";
import { observeChangeSize } from "../../../services/git";
import { parseChangeSize, type ChangeSize } from "../../../shared/changeSize";

export type LiveChangeSize =
  | { status: "loading"; size: ChangeSize | null }
  | { status: "ready"; size: ChangeSize }
  | { status: "error"; size: ChangeSize | null; message: string };

type Settled = { key: string; revision: number; size: ChangeSize | null; message: string | null };

export function useLiveChangeSize(
  root: string,
  base: string,
  revision: number,
  enabled: boolean,
): LiveChangeSize | null {
  const [settled, setSettled] = useState<Settled | null>(null);
  const key = `${root}\0${base}`;
  const known = settled?.key === key ? settled : null;
  const needsMeasurement = enabled && known?.revision !== revision;
  const request = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      request.current = null;
    },
    [key, revision],
  );
  useEffect(() => {
    if (!needsMeasurement || request.current) return;
    const token = Symbol();
    request.current = token;
    const finish = (size: ChangeSize | null, message: string | null) => {
      if (request.current !== token) return;
      setSettled((previous) => ({
        key,
        revision,
        size: size ?? (previous?.key === key ? previous.size : null),
        message,
      }));
    };
    observeChangeSize(root, base).then(
      (raw) => {
        const size = parseChangeSize(raw);
        finish(size, size ? null : "Unreadable change-size result.");
      },
      (error: unknown) => finish(null, error instanceof Error ? error.message : String(error)),
    );
  }, [needsMeasurement, root, base, revision, key]);
  if (needsMeasurement) return { status: "loading", size: known?.size ?? null };
  if (known && known.message !== null) {
    return { status: "error", size: known.size, message: known.message };
  }
  return known?.size ? { status: "ready", size: known.size } : null;
}
