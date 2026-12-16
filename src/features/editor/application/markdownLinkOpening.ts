import type { OpenDocumentRequest } from "../domain/documents";
import { resolveMarkdownLinkTarget } from "../domain/markdownLinks";

type MarkdownFileSource = Extract<OpenDocumentRequest["source"], "project" | "task-artifact">;

export type MarkdownLinkRequest = {
  basePath: string;
  href: string | undefined;
  source: MarkdownFileSource | "built-in";
  unsupportedLabel: string;
};

type MarkdownLinkEffects = {
  openUrl(href: string): Promise<void>;
  openFile(request: OpenDocumentRequest): Promise<void>;
  setError(message: string | null): void;
  reportError(error: unknown, context: string): void;
};

export async function openMarkdownLinkWithEffects(
  { basePath, href, source, unsupportedLabel }: MarkdownLinkRequest,
  effects: MarkdownLinkEffects,
): Promise<void> {
  if (source === "built-in") return;

  const target = resolveMarkdownLinkTarget(basePath, href);
  switch (target.type) {
    case "ignore":
      return;
    case "unsupported":
      effects.setError(`${unsupportedLabel}: ${target.href}`);
      return;
    case "external":
      try {
        await effects.openUrl(target.href);
        effects.setError(null);
      } catch (error) {
        effects.reportError(error, `open URL ${target.href}`);
      }
      return;
    case "workspace":
      try {
        await effects.openFile({ path: target.path, source });
      } catch (error) {
        effects.reportError(error, `open link ${href}`);
      }
  }
}
