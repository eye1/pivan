import { useEffect, useState } from "react";
import { observeChangeSize } from "../../../services/git";
import { parseChangeSize, type ChangeSize } from "../../../shared/changeSize";

export type LiveChangeSize =
  | { status: "loading"; size: ChangeSize | null }
  | { status: "ready"; size: ChangeSize }
  | { status: "error"; size: ChangeSize | null; message: string };

type Settled = { key: string; revision: number; size: ChangeSize | null; message: string | null };

export function useLiveChangeSize(
  root: string,
  base: string | null,
  revision: number,
  enabled: boolean,
): LiveChangeSize | null {
  const [settled, setSettled] = useState<Settled | null>(null);
  const key = `${root}\0${base ?? ""}`;
  useEffect(() => {
    if (!enabled || !base) return;
    let current = true;
    const finish = (size: ChangeSize | null, message: string | null) =>
      setSettled((previous) => ({
        key,
        revision,
        size: size ?? (previous?.key === key ? previous.size : null),
        message,
      }));
    observeChangeSize(root, base).then(
      (raw) => {
        if (!current) return;
        const size = parseChangeSize(raw);
        finish(size, size ? null : "Unreadable change-size result.");
      },
      (error: unknown) => {
        if (current) finish(null, error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      current = false;
    };
  }, [enabled, root, base, revision, key]);
  if (!enabled || !base) return null;
  const known = settled?.key === key ? settled : null;
  if (!known || known.revision !== revision) {
    return { status: "loading", size: known?.size ?? null };
  }
  return known.message
    ? { status: "error", size: known.size, message: known.message }
    : { status: "ready", size: known.size as ChangeSize };
}
