import { useEffect, useRef, useState } from "react";
import { listTaskScreenshots, readTaskScreenshot } from "../../../services/workspace";
import type { TaskScreenshot } from "../../../services/workspace";

// Read current browser visibility after awaits; TypeScript must not narrow a mutable external fact.
function documentVisible() {
  return document.visibilityState !== "hidden";
}

// Single-surface, transient evidence: never persisted or shared with Session.
export function useSmokeScreenshots(workspaceRoot: string, taskPath: string) {
  const [files, setFiles] = useState<TaskScreenshot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [image, setImage] = useState<{
    context: string;
    name: string;
    version: string;
    data: string;
  } | null>(null);
  const loadedRequest = useRef<string | null>(null);
  const pendingRead = useRef<{ request: string; promise: Promise<string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const context = `${workspaceRoot}\n${taskPath}`;
  const current = files.find((file) => file.name === selected) ?? files[0] ?? null;

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    async function refresh() {
      if (busy || !documentVisible()) return;
      busy = true;
      try {
        const next = await listTaskScreenshots(workspaceRoot, taskPath);
        if (disposed || !documentVisible()) return;
        setFiles([...next]);
        if (
          !next.some(
            (file) => loadedRequest.current === `${context}\n${file.name}\n${file.version}`,
          )
        )
          loadedRequest.current = null;
        setImage((old) =>
          old && next.some((file) => file.name === old.name && file.version === old.version)
            ? old
            : null,
        );
        if (next.length === 0) setError(null);
        setSelected((old) =>
          next.some((file) => file.name === old) ? old : (next[0]?.name ?? null),
        );
      } catch (cause) {
        if (disposed) return;
        setFiles([]);
        loadedRequest.current = null;
        setImage(null);
        setError(String(cause));
      } finally {
        busy = false;
        if (!disposed && documentVisible()) timer = setTimeout(refresh, 2000);
      }
    }
    function visibilityChanged() {
      if (timer) clearTimeout(timer);
      if (document.visibilityState === "hidden") {
        loadedRequest.current = null;
        setImage(null);
        setFiles([]);
        return;
      }
      void refresh();
    }
    // The context-keyed viewer initializes state; this effect only owns external work.
    void refresh();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [workspaceRoot, taskPath, context]);

  const name = current?.name ?? null;
  const version = current?.version ?? null;
  useEffect(() => {
    let disposed = false;
    const request = `${context}\n${name}\n${version}`;
    if (loadedRequest.current === request) return;
    if (name && version && document.visibilityState !== "hidden") {
      const promise =
        pendingRead.current?.request === request
          ? pendingRead.current.promise
          : readTaskScreenshot(workspaceRoot, taskPath, name, version);
      pendingRead.current = { request, promise };
      void promise
        .then(
          (data) => {
            if (!disposed && document.visibilityState !== "hidden") {
              loadedRequest.current = request;
              setImage({ context, name, version, data });
              setError(null);
            }
          },
          (cause) => {
            if (!disposed) {
              setImage(null);
              setError(String(cause));
            }
          },
        )
        .finally(() => {
          if (pendingRead.current?.promise === promise) pendingRead.current = null;
        });
    }
    return () => {
      disposed = true;
    };
  }, [workspaceRoot, taskPath, context, name, version, files]);

  const index = current ? files.indexOf(current) : -1;
  return {
    files,
    current,
    index,
    error,
    data:
      image?.context === context && image.name === name && image.version === version
        ? image.data
        : null,
    navigate: (offset: number) => {
      const next = files[index + offset];
      if (next) {
        loadedRequest.current = null;
        setImage(null);
        setError(null);
        setSelected(next.name);
      }
    },
    decodeFailed: () => {
      loadedRequest.current = null;
      setImage(null);
      setError("Screenshot unavailable: image could not be decoded.");
    },
  };
}
