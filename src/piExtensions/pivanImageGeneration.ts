import { lstat, open, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, resolve } from "node:path";

// Structural host contracts keep this Pi-side asset independent of browser dependencies.
type ImageModel = { provider: string; id: string };
type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
};
type ImageResult = {
  output: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  stopReason: string;
  errorMessage?: string;
  usage?: Usage;
};
type Input = {
  prompt: string;
  path: string;
  model?: string;
  aspectRatio?: string;
  size?: "1K" | "2K" | "4K";
};
type Context = {
  cwd: string;
  signal?: AbortSignal;
  modelRegistry: {
    getAvailableOfType(
      type: "image",
      provider?: string,
      options?: { signal?: AbortSignal },
    ): Promise<readonly ImageModel[]>;
    generateImages(
      model: ImageModel,
      context: { input: { type: "text"; text: string }[] },
      options: { signal?: AbortSignal; aspectRatio?: string; size?: Input["size"] },
    ): Promise<ImageResult>;
  };
};
type MutationQueue = (path: string, operation: () => Promise<void>) => Promise<void>;
type SavedImage = { path: string; mimeType: string; byteSize: number };
const extensions: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

async function requireNew(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Output already exists: ${path}`);
}

export function imageGenerationTool(withFileMutationQueue: MutationQueue) {
  return {
    name: "generate_image",
    label: "Generate image",
    description:
      "Generate images from text using an available image model and save new files at an explicit path. Paid provider request; only use when the operator explicitly asks for an image. Returns text paths, not image data. Model text is limited to 8,000 characters.",
    promptSnippet: "Generate an explicitly requested image and save it to a new file",
    promptGuidelines: [
      "Use generate_image only when the operator explicitly requests image generation. Each generate_image call is a paid provider request; do not call it speculatively or retry automatically.",
      "Give generate_image an explicit guard-permitted output path: task artifacts for retained outputs, task scratch otherwise, following workspace rules. The parent directory must already exist; existing files are never overwritten.",
    ],
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["prompt", "path"],
      properties: {
        prompt: { type: "string", minLength: 1, description: "Text-to-image prompt" },
        path: {
          type: "string",
          minLength: 1,
          description:
            "New output file, relative to cwd or absolute; multiple images use numbered suffixes",
        },
        model: {
          type: "string",
          minLength: 1,
          description: "Available provider/id; defaults to the first available image model",
        },
        aspectRatio: {
          type: "string",
          minLength: 1,
          description: "Provider-supported aspect ratio, e.g. 16:9",
        },
        size: { type: "string", enum: ["1K", "2K", "4K"] },
      },
    },
    async execute(
      _id: string,
      params: Input,
      signal: AbortSignal | undefined,
      _update: unknown,
      ctx: Context,
    ) {
      const saved: SavedImage[] = [];
      let usage: Usage | undefined;
      let modelId: string | undefined;
      const result = (text: string, isError = false) => ({
        content: [{ type: "text" as const, text }],
        details: { images: saved, model: modelId },
        ...(usage ? { usage } : {}),
        ...(isError ? { isError: true } : {}),
      });
      const abort = ctx.signal ?? signal;
      try {
        const fields = ["prompt", "path", "model", "aspectRatio", "size"];
        if (
          !params ||
          Object.keys(params).some((key) => !fields.includes(key)) ||
          ![params.prompt, params.path].every(
            (value) => typeof value === "string" && value.trim(),
          ) ||
          [params.model, params.aspectRatio].some(
            (value) => value !== undefined && (typeof value !== "string" || !value.trim()),
          ) ||
          (params.size !== undefined && !["1K", "2K", "4K"].includes(params.size))
        ) {
          throw new Error(
            "Invalid generate_image arguments: provide non-empty prompt/path and size 1K, 2K or 4K.",
          );
        }
        abort?.throwIfAborted();
        const models = await ctx.modelRegistry.getAvailableOfType("image", undefined, {
          signal: abort,
        });
        abort?.throwIfAborted();
        if (!models.length)
          throw new Error(
            "No image model is available. Log in to OpenRouter or Radius with Pi's provider credentials.",
          );
        const model = params.model
          ? models.find((entry) => `${entry.provider}/${entry.id}` === params.model)
          : models[0];
        if (!model)
          throw new Error(
            `Unknown image model ${params.model}. Available: ${models.map((entry) => `${entry.provider}/${entry.id}`).join(", ")}`,
          );
        modelId = `${model.provider}/${model.id}`;
        // Match the guard and Pi's structured path normalization exactly.
        const normalized = params.path
          .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")
          .replace(/^@/, "")
          .replace(/^~(?=\/|$)/, homedir());
        const requested = resolve(ctx.cwd, normalized);
        await requireNew(requested);
        if (!(await stat(dirname(requested))).isDirectory())
          throw new Error("Output parent must be an existing directory.");
        abort?.throwIfAborted();
        const generated = await ctx.modelRegistry.generateImages(
          model,
          { input: [{ type: "text", text: params.prompt }] },
          {
            signal: abort,
            ...(params.aspectRatio ? { aspectRatio: params.aspectRatio } : {}),
            ...(params.size ? { size: params.size } : {}),
          },
        );
        usage = generated.usage;
        abort?.throwIfAborted();
        if (generated.stopReason !== "stop")
          throw new Error(
            generated.errorMessage || `Image generation ended: ${generated.stopReason}`,
          );
        const images = generated.output.filter((block) => block.type === "image");
        if (!images.length) throw new Error("The model returned no images.");
        const originalExtension = extname(requested);
        const stem = requested.slice(0, requested.length - originalExtension.length);
        // Validate every MIME/path before writing any image. All derived paths stay
        // in the guard-checked parent; exclusive writes also reject symlink targets.
        const targets = images.map((image, index) => {
          const extension = extensions[image.mimeType];
          if (!extension) throw new Error(`Unsupported image MIME type: ${image.mimeType}`);
          const matching =
            originalExtension.toLowerCase() === extension ||
            (image.mimeType === "image/jpeg" && originalExtension.toLowerCase() === ".jpeg");
          return {
            image,
            path: `${stem}${images.length > 1 ? `-${index + 1}` : ""}${matching ? originalExtension : extension}`,
          };
        });
        for (const target of targets) await requireNew(target.path);
        for (const { image, path } of targets) {
          await withFileMutationQueue(path, async () => {
            abort?.throwIfAborted();
            const bytes = Buffer.from(image.data, "base64");
            const file = await open(path, "wx");
            const created = { path, mimeType: image.mimeType, byteSize: 0 };
            saved.push(created);
            try {
              await file.writeFile(bytes);
              created.byteSize = bytes.length;
            } finally {
              // A failed write may leave a partial file: retain its path and size.
              try {
                created.byteSize = (await file.stat()).size;
              } finally {
                await file.close();
              }
            }
          });
        }
        const text = generated.output
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("\n");
        return result(
          `Generated ${saved.length} image(s) with ${modelId}:\n${saved.map((image) => `${image.path} (${image.mimeType}, ${image.byteSize} bytes)`).join("\n")}${text ? `\n${text.slice(0, 8000)}${text.length > 8000 ? "\n[Model text truncated]" : ""}` : ""}`,
        );
      } catch (error) {
        const message = abort?.aborted
          ? "Image generation aborted."
          : error instanceof Error
            ? error.message
            : String(error);
        return result(
          `${message}${saved.length ? `\nFiles already written (may be incomplete on write failure):\n${saved.map((image) => image.path).join("\n")}` : "\nNo files written."}`,
          true,
        );
      }
    },
  };
}

export default async function imageGeneration(pi: {
  registerTool(tool: ReturnType<typeof imageGenerationTool>): void;
}) {
  // Host-provided API, resolved by Pi's extension loader (not a browser dependency).
  const hostModule = "@earendil-works/pi-coding-agent";
  const { withFileMutationQueue } = (await import(hostModule)) as {
    withFileMutationQueue: MutationQueue;
  };
  pi.registerTool(imageGenerationTool(withFileMutationQueue));
}
