import type { OpenTab } from "../../../shared/editorTabs";
import { hasLogSuffix } from "../../../shared/logTail";
import {
  buildTabId,
  inferLanguage,
  isImagePath,
  isTextPreviewPath,
} from "../../../parsers/path-helpers";

export type OpenDocumentRequest = {
  path: string;
  source: "project" | "task-artifact" | "task-cockpit";
  sourceCheckout?: string;
};
export type RefreshRequest = string | { sourcePath: string } | void;

function documentCheckout(request: OpenDocumentRequest, catalog: readonly { path: string }[]) {
  return (
    request.sourceCheckout ||
    (request.source === "project"
      ? catalog.find((checkout) => request.path.startsWith(`${checkout.path}/`))?.path
      : undefined)
  );
}

export function projectLogRoute(
  request: OpenDocumentRequest,
  catalog: readonly { path: string }[],
) {
  if (request.source !== "project" || !hasLogSuffix(request.path)) return null;
  return { path: request.path, allowFallback: !documentCheckout(request, catalog) };
}

export function documentRoute(request: OpenDocumentRequest, catalog: readonly { path: string }[]) {
  const { path, source } = request;
  const sourceCheckout = documentCheckout(request, catalog);
  const image = isImagePath(path);
  return {
    ...request,
    sourceCheckout,
    image,
    external: !image && !isTextPreviewPath(path),
    tabId: buildTabId(path, source),
  };
}

export function openedDocument(
  route: ReturnType<typeof documentRoute>,
  content: string,
  imageUrl: string | null,
): OpenTab {
  const { path, source, sourceCheckout, image, tabId } = route;
  return {
    id: tabId,
    sourceCheckout,
    path,
    name: path.split("/").pop() ?? path,
    content,
    savedContent: content,
    isDirty: false,
    language: inferLanguage(path),
    isMarkdown: path.toLowerCase().endsWith(".md"),
    isImage: image,
    imageUrl,
    isReadOnly:
      image ||
      source !== "project" ||
      /\/Library\/Application Support\/com\.pivan\.app\/harness-skills\/[a-f0-9]{64}\/\.agents\/skills\//.test(
        path.replace(/\\/g, "/"),
      ),
    kind: source === "project" ? "project-file" : "task-artifact",
  };
}

export function refreshableDocuments(tabs: readonly OpenTab[], request: RefreshRequest): OpenTab[] {
  const sourceRefresh = typeof request === "object";
  const filterPath = sourceRefresh ? request.sourcePath : request;
  return tabs.filter((tab) => {
    if (filterPath && tab.path !== filterPath) return false;
    if (tab.sourceCheckout && !sourceRefresh) return false;
    if (tab.kind === "git-diff" || tab.kind === "live-cockpit") return false;
    if (tab.isDirty) return false;
    return tab.isImage || tab.kind === "project-file" || tab.kind === "task-artifact";
  });
}

export function acceptsDocumentRefresh(before: OpenTab, current: OpenTab | undefined): boolean {
  return Boolean(
    current &&
    current.path === before.path &&
    current.savedContent === before.savedContent &&
    !current.isDirty,
  );
}
