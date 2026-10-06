import { useEffect, useRef, useState } from "react";
import { readTaskScreenshot } from "../../../services/workspace";
import type { TaskScreenshot } from "../../../services/workspace";

// Mounted only for active Smoke; the Cockpit owns metadata across all tabs.
export function useSmokeScreenshots(
  workspaceRoot: string,
  taskPath: string,
  metadata: { files: TaskScreenshot[]; error: string | null },
) {
  const { files } = metadata;
  const [selection, setSelection] = useState({ files, name: files[0]?.name ?? null });
  const [image, setImage] = useState<{
    request: string;
    files: TaskScreenshot[];
    data: string | null;
    error: string | null;
  } | null>(null);
  const pendingRead = useRef<{ request: string; promise: Promise<string> } | null>(null);
  const context = `${workspaceRoot}\n${taskPath}`;

  // Adjust local selection/resources to changed metadata before rendering stale evidence.
  if (selection.files !== files) {
    setSelection({
      files,
      name: files.some((file) => file.name === selection.name)
        ? selection.name
        : (files[0]?.name ?? null),
    });
    if (
      image &&
      !files.some((file) => image.request === `${context}\n${file.name}\n${file.version}`)
    )
      setImage(null);
  }
  const current = files.find((file) => file.name === selection.name) ?? files[0] ?? null;
  const name = current?.name ?? null;
  const version = current?.version ?? null;
  const request = `${context}\n${name}\n${version}`;
  const loaded = image?.request === request && image.data !== null;

  useEffect(() => {
    let disposed = false;
    if (!name || !version || document.visibilityState === "hidden") {
      pendingRead.current = null;
      return;
    }
    if (image?.request === request && (image.data !== null || image.files === files)) return;
    const promise =
      pendingRead.current?.request === request
        ? pendingRead.current.promise
        : readTaskScreenshot(workspaceRoot, taskPath, name, version);
    pendingRead.current = { request, promise };
    void promise
      .then(
        (data) => {
          if (!disposed && document.visibilityState !== "hidden")
            setImage({ request, files, data, error: null });
        },
        (cause) => {
          if (!disposed && document.visibilityState !== "hidden")
            setImage({ request, files, data: null, error: String(cause) });
        },
      )
      .finally(() => {
        if (pendingRead.current?.promise === promise) pendingRead.current = null;
      });
    return () => {
      disposed = true;
    };
  }, [workspaceRoot, taskPath, name, version, request, files, image]);

  const index = current ? files.indexOf(current) : -1;
  return {
    files,
    current,
    index,
    error: metadata.error ?? (image?.request === request ? image.error : null),
    data: loaded ? image.data : null,
    navigate: (offset: number) => {
      const next = files[index + offset];
      if (next) {
        setImage(null);
        setSelection({ files, name: next.name });
      }
    },
    decodeFailed: () => {
      setImage({
        request,
        files,
        data: null,
        error: "Screenshot unavailable: image could not be decoded.",
      });
    },
  };
}
