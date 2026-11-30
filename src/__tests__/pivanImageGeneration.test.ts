// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imageGenerationTool } from "../piExtensions/pivanImageGeneration";

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const model = { provider: "openrouter", id: "fixture/image" };
const usage = {
  input: 1,
  output: 2,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 3,
  cost: { input: 0, output: 0.01, cacheRead: 0, cacheWrite: 0, total: 0.01 },
};
const image = {
  type: "image" as const,
  data: Buffer.from("image bytes").toString("base64"),
  mimeType: "image/png",
};
function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "pivan-image-"));
  roots.push(cwd);
  const controller = new AbortController();
  const queue = vi.fn(async (_path: string, operation: () => Promise<void>) => operation());
  const registry = {
    getAvailableOfType: vi.fn(async () => [model]),
    generateImages: vi.fn(async () => ({
      output: [image, { type: "text" as const, text: "Model caption" }],
      usage,
      stopReason: "stop",
    })),
  };
  const tool = imageGenerationTool(queue);
  const call = (params: Record<string, unknown> = {}) =>
    tool.execute(
      "call",
      { prompt: "A fox", path: "output.png", ...params } as Parameters<typeof tool.execute>[1],
      controller.signal,
      undefined,
      { cwd, signal: controller.signal, modelRegistry: registry },
    );
  return { cwd, controller, queue, registry, tool, call };
}
describe("generate_image", () => {
  it("registers strict arguments and explicit paid-request guidance", () => {
    const { tool } = fixture();
    expect(tool.parameters).toMatchObject({
      required: ["prompt", "path"],
      additionalProperties: false,
    });
    expect(tool.promptGuidelines.join(" ")).toMatch(/only when the operator explicitly requests/);
  });
  it("rejects no available models and names credential routes without a request", async () => {
    const f = fixture();
    f.registry.getAvailableOfType.mockResolvedValue([]);
    expect(await f.call()).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/OpenRouter or Radius/) }],
    });
    expect(f.registry.generateImages).not.toHaveBeenCalled();
    expect(readdirSync(f.cwd)).toEqual([]);
  });
  it("lists available IDs for an unknown model", async () => {
    const f = fixture();
    expect(await f.call({ model: "missing/image" })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("openrouter/fixture/image") }],
    });
    expect(f.registry.generateImages).not.toHaveBeenCalled();
  });
  it("writes bytes, normalizes extension, propagates usage/options/signal and returns only text", async () => {
    const f = fixture();
    const result = await f.call({
      path: "image.bad",
      model: "openrouter/fixture/image",
      size: "2K",
      aspectRatio: "16:9",
    });
    expect(result.isError).toBeUndefined();
    expect(readFileSync(join(f.cwd, "image.png"), "utf8")).toBe("image bytes");
    expect(result).toMatchObject({
      usage,
      details: {
        model: "openrouter/fixture/image",
        images: [{ path: join(f.cwd, "image.png"), mimeType: "image/png", byteSize: 11 }],
      },
    });
    expect(result.content).toEqual([
      { type: "text", text: expect.stringContaining("Model caption") },
    ]);
    expect(JSON.stringify(result)).not.toContain(image.data);
    expect(f.registry.generateImages).toHaveBeenCalledWith(
      model,
      { input: [{ type: "text", text: "A fox" }] },
      { signal: f.controller.signal, size: "2K", aspectRatio: "16:9" },
    );
    expect(f.queue).toHaveBeenCalledWith(join(f.cwd, "image.png"), expect.any(Function));
  });
  it("normalizes @, tilde and structured Unicode spaces like the guard", async () => {
    const f = fixture();
    vi.stubEnv("HOME", f.cwd);
    mkdirSync(join(f.cwd, "with space"));
    expect((await f.call({ path: "@~/with\u00a0space/new.png" })).isError).toBeUndefined();
    expect(readFileSync(join(f.cwd, "with space/new.png"), "utf8")).toBe("image bytes");
  });
  it.each([".jpg", ".jpeg"])("keeps the matching JPEG extension %s", async (ext) => {
    const f = fixture();
    f.registry.generateImages.mockResolvedValue({
      output: [{ ...image, mimeType: "image/jpeg" }],
      usage,
      stopReason: "stop",
    });
    expect((await f.call({ path: `image${ext}` })).isError).toBeUndefined();
    expect(readFileSync(join(f.cwd, `image${ext}`), "utf8")).toBe("image bytes");
  });
  it("numbers multiple images and preflights all derived paths", async () => {
    const f = fixture();
    f.registry.generateImages.mockResolvedValue({
      output: [image, { ...image, mimeType: "image/webp" }],
      usage,
      stopReason: "stop",
    });
    expect((await f.call()).isError).toBeUndefined();
    expect(readdirSync(f.cwd).sort()).toEqual(["output-1.png", "output-2.webp"]);
    const second = await f.call();
    expect(second).toMatchObject({ isError: true, usage });
    expect(readFileSync(join(f.cwd, "output-1.png"), "utf8")).toBe("image bytes");
  });
  it.each(["existing", "symlink", "missing-parent"])(
    "rejects %s before a request",
    async (kind) => {
      const f = fixture();
      if (kind === "existing") writeFileSync(join(f.cwd, "output.png"), "original");
      if (kind === "symlink") symlinkSync(join(f.cwd, "missing"), join(f.cwd, "output.png"));
      expect(
        await f.call(kind === "missing-parent" ? { path: "missing/output.png" } : {}),
      ).toMatchObject({ isError: true });
      expect(f.registry.generateImages).not.toHaveBeenCalled();
      if (kind === "existing")
        expect(readFileSync(join(f.cwd, "output.png"), "utf8")).toBe("original");
    },
  );
  it.each([{ prompt: " " }, { path: "" }, { size: "8K" }, { aspectRatio: 5 }, { extra: true }])(
    "rejects invalid arguments %j",
    async (params) => {
      const f = fixture();
      expect(await f.call(params)).toMatchObject({ isError: true });
      expect(f.registry.generateImages).not.toHaveBeenCalled();
    },
  );
  it("preserves usage but writes nothing on provider error", async () => {
    const f = fixture();
    f.registry.generateImages.mockResolvedValue({
      output: [image],
      usage,
      stopReason: "error",
      errorMessage: "Provider unavailable",
    } as Awaited<ReturnType<typeof f.registry.generateImages>>);
    expect(await f.call()).toMatchObject({
      isError: true,
      usage,
      content: [{ text: expect.stringContaining("Provider unavailable") }],
    });
    expect(readdirSync(f.cwd)).toEqual([]);
  });
  it("aborts before the request and after generation without writing", async () => {
    const f = fixture();
    f.controller.abort();
    expect(await f.call()).toMatchObject({ isError: true });
    expect(f.registry.generateImages).not.toHaveBeenCalled();
    const g = fixture();
    g.registry.generateImages.mockImplementation(async () => {
      g.controller.abort();
      return { output: [image], usage, stopReason: "stop" };
    });
    expect(await g.call()).toMatchObject({
      isError: true,
      usage,
      content: [{ text: expect.stringContaining("aborted") }],
    });
    expect(readdirSync(g.cwd)).toEqual([]);
  });
  it.each([{ output: [] }, { output: [{ ...image, mimeType: "image/unknown" }] }])(
    "rejects missing/unsupported images without writes",
    async ({ output }) => {
      const f = fixture();
      f.registry.generateImages.mockResolvedValue({ output, usage, stopReason: "stop" });
      expect(await f.call()).toMatchObject({ isError: true, usage });
      expect(readdirSync(f.cwd)).toEqual([]);
    },
  );
  it("exclusive creation rejects a target appearing after preflight", async () => {
    const f = fixture();
    f.queue.mockImplementation(async (path, operation) => {
      writeFileSync(path, "racing owner");
      return operation();
    });
    expect(await f.call()).toMatchObject({ isError: true, usage });
    expect(readFileSync(join(f.cwd, "output.png"), "utf8")).toBe("racing owner");
  });
  it("reports successful earlier writes on a partial failure and retains usage", async () => {
    const f = fixture();
    f.registry.generateImages.mockResolvedValue({
      output: [image, image],
      usage,
      stopReason: "stop",
    });
    let writes = 0;
    f.queue.mockImplementation(async (_path, operation) => {
      if (++writes === 2) throw new Error("Disk failure");
      return operation();
    });
    expect(await f.call()).toMatchObject({
      isError: true,
      usage,
      details: { images: [{ path: join(f.cwd, "output-1.png") }] },
      content: [{ text: expect.stringContaining("Files already written") }],
    });
    expect(readdirSync(f.cwd)).toEqual(["output-1.png"]);
  });
});
