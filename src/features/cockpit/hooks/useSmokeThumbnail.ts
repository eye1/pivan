import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { readTaskScreenshot, type TaskScreenshot } from "../../../services/workspace";

// One queue per mounted gallery. Cancelled native reads retain their slot until settled.
export function useSmokeThumbnailQueue() {
  const slots = useRef<{ waiting: Array<() => Promise<void>>; running: number }>({
    waiting: [],
    running: 0,
  });
  return useCallback((job: () => Promise<void>) => {
    const queue = slots.current;
    function pump() {
      while (queue.running < 3 && queue.waiting.length) {
        const next = queue.waiting.shift()!;
        queue.running += 1;
        void next().finally(() => {
          queue.running -= 1;
          pump();
        });
      }
    }
    queue.waiting.push(job);
    pump();
    return () => {
      const index = queue.waiting.indexOf(job);
      if (index >= 0) queue.waiting.splice(index, 1);
    };
  }, []);
}

const visible = () => document.visibilityState !== "hidden";

async function preview(data: string): Promise<string> {
  const image = new Image();
  image.src = data;
  await image.decode();
  const scale = Math.min(1, 320 / image.naturalWidth, 200 / image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image preview unavailable.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) =>
      value ? resolve(value) : reject(new Error("Image preview unavailable.")),
    );
  });
  return URL.createObjectURL(blob);
}

export function useSmokeThumbnail(
  card: RefObject<HTMLButtonElement | null>,
  root: RefObject<HTMLDivElement | null>,
  workspaceRoot: string,
  taskPath: string,
  file: TaskScreenshot,
  enabled: boolean,
  enqueue: ReturnType<typeof useSmokeThumbnailQueue>,
) {
  const [nearby, setNearby] = useState(false);
  const [result, setResult] = useState<{ version: string; url?: string; error?: string } | null>(
    null,
  );
  useEffect(() => {
    if (!enabled || !card.current) return;
    const observer = new IntersectionObserver(
      (entries) => setNearby(entries.some((entry) => entry.isIntersecting)),
      { root: root.current, rootMargin: "160px 0px" },
    );
    observer.observe(card.current);
    return () => {
      observer.disconnect();
      setNearby(false);
    };
  }, [card, root, enabled]);

  const { name, version } = file;
  useEffect(() => {
    if (!enabled || !nearby || !visible()) return;
    let disposed = false;
    let url: string | undefined;
    const cancel = enqueue(async () => {
      if (disposed || !visible()) return;
      try {
        const data = await readTaskScreenshot(workspaceRoot, taskPath, name, version);
        if (disposed || !visible()) return;
        url = await preview(data);
        if (disposed || !visible()) {
          URL.revokeObjectURL(url);
          url = undefined;
        } else setResult({ version, url });
      } catch (cause) {
        if (!disposed && visible()) setResult({ version, error: String(cause) });
      }
    });
    return () => {
      disposed = true;
      cancel();
      if (url) URL.revokeObjectURL(url);
      setResult(null);
    };
  }, [workspaceRoot, taskPath, name, version, enabled, nearby, enqueue]);
  return enabled && nearby && result?.version === version ? result : null;
}
