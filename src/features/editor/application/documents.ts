import type { OpenTab } from "../../../shared/editorTabs";
import {
  acceptsDocumentRefresh,
  documentRoute,
  openedDocument,
  refreshableDocuments,
  type OpenDocumentRequest,
  type RefreshRequest,
} from "../domain/documents";

export interface DocumentIO {
  readText(path: string, checkout?: string): Promise<string>;
  readImage(path: string, checkout?: string): Promise<string>;
  writeText(path: string, content: string, checkout?: string): Promise<void>;
  openExternal(path: string, checkout?: string): Promise<void>;
  openOutside(workspace: string, path: string): Promise<boolean>;
  noteSaved(path: string): void;
  forgetSaved(path: string): void;
}
export interface DocumentState {
  tabs(): Record<string, OpenTab>;
  catalog(): readonly { path: string }[];
  openContext(): { workspace: string | null; current(): boolean };
  editRevision(tabId: string): number;
  activate(tabId: string): void;
  opened(tab: OpenTab): void;
  recent(path: string, source: "project" | "task-artifact"): void;
  saved(tabId: string, content: string, editRevision: number): void;
  refreshed(tabs: OpenTab[]): void;
  loaded(tabId: string, content: string): void;
  clearError(): void;
  reportError(error: unknown, context: string): void;
}
export type SaveDocumentRequest = { tabId: string; path: string; content: string };

export function createDocumentOperations(io: DocumentIO) {
  const generations = new Map<string, number>();

  async function openExternal(
    request: { path: string; sourceCheckout?: string },
    state: DocumentState,
  ) {
    if (request.path.startsWith("pivan-bundled:")) return;
    try {
      await io.openExternal(request.path, request.sourceCheckout);
      state.clearError();
    } catch (error) {
      state.reportError(error, `open file ${request.path}`);
    }
  }

  async function refreshTabs(tabs: OpenTab[], state: DocumentState) {
    const requests = tabs.map((tab) => {
      const generation = (generations.get(tab.id) ?? 0) + 1;
      generations.set(tab.id, generation);
      return { tab, generation };
    });
    const refreshed = await Promise.all(
      requests.map(async ({ tab, generation }) => {
        try {
          const update = tab.isImage
            ? await io
                .readImage(tab.path, tab.sourceCheckout)
                .then((imageUrl) => (imageUrl !== tab.imageUrl ? { ...tab, imageUrl } : null))
            : await io
                .readText(tab.path, tab.sourceCheckout)
                .then((content) =>
                  content !== tab.savedContent || content !== tab.content
                    ? { ...tab, content, savedContent: content, isDirty: false }
                    : null,
                );
          return { tab, generation, update };
        } catch {
          return null;
        }
      }),
    );
    const accepted = refreshed
      .filter((result) => result !== null)
      .filter(
        ({ tab, generation }) =>
          generations.get(tab.id) === generation &&
          acceptsDocumentRefresh(tab, state.tabs()[tab.id]),
      );
    const changed = accepted.flatMap(({ update }) => (update ? [update] : []));
    if (changed.length) state.refreshed(changed);
    return accepted.length > 0;
  }

  async function refresh(request: RefreshRequest, state: DocumentState) {
    await refreshTabs(refreshableDocuments(Object.values(state.tabs()), request), state);
  }

  function refreshTab(tab: OpenTab, state: DocumentState) {
    return refreshTabs(refreshableDocuments([tab], { sourcePath: tab.path }), state);
  }

  async function open(request: OpenDocumentRequest, state: DocumentState) {
    if (request.path.startsWith("pivan-bundled:")) return;
    const route = documentRoute(request, state.catalog());
    const context = state.openContext();
    async function reportOrFallback(error: unknown) {
      if (!route.sourceCheckout && context.workspace && context.current()) {
        try {
          if (await io.openOutside(context.workspace, route.path)) {
            if (context.current()) state.clearError();
            return;
          }
        } catch (launchError) {
          if (context.current()) state.reportError(launchError, `open file ${request.path}`);
          return;
        }
      }
      if (!context.workspace || context.current())
        state.reportError(error, `open file ${request.path}`);
    }
    if (route.external) {
      try {
        await io.openExternal(route.path, route.sourceCheckout);
        if (!context.workspace || context.current()) state.clearError();
      } catch (error) {
        await reportOrFallback(error);
      }
      return;
    }
    const existing = state.tabs()[route.tabId];
    if (existing) {
      if (!existing.isDirty && (!(await refreshTab(existing, state)) || !context.current())) return;
      state.activate(route.tabId);
      if (request.source !== "task-cockpit") state.recent(request.path, request.source);
      state.clearError();
      return;
    }
    try {
      const content = route.image ? "" : await io.readText(route.path, route.sourceCheckout);
      const imageUrl = route.image ? await io.readImage(route.path, route.sourceCheckout) : null;
      state.opened(openedDocument(route, content, imageUrl));
      if (request.source !== "task-cockpit") state.recent(request.path, request.source);
      state.clearError();
    } catch (error) {
      await reportOrFallback(error);
    }
  }

  async function save({ tabId, path, content }: SaveDocumentRequest, state: DocumentState) {
    const tab = state.tabs()[tabId];
    const revision = state.editRevision(tabId);
    if (path.startsWith("pivan-bundled:") || tab?.kind === "built-in") return;
    if (tab && (tab.path !== path || tab.isReadOnly)) return;
    if (!tab?.sourceCheckout) io.noteSaved(path);
    try {
      await io.writeText(path, content, tab?.sourceCheckout);
      state.saved(tabId, content, revision);
      state.clearError();
    } catch (error) {
      io.forgetSaved(path);
      state.reportError(error, `save file ${path}`);
    }
  }

  async function refreshActive(activeId: string | null, state: DocumentState) {
    const tab = activeId ? state.tabs()[activeId] : undefined;
    if (
      !tab ||
      tab.isDirty ||
      tab.kind === "built-in" ||
      tab.kind === "live-cockpit" ||
      tab.kind === "git-diff"
    )
      return;
    if (tab.isImage) {
      await refreshTab(tab, state);
      return;
    }
    if (tab.sourceCheckout) {
      await refresh({ sourcePath: tab.path }, state);
      return;
    }
    if (tab.isMarkdown) {
      try {
        const content = await io.readText(tab.path);
        state.loaded(tab.id, content);
        state.clearError();
      } catch (error) {
        state.reportError(error, `refresh ${tab.path}`);
      }
    }
  }

  return { open, openExternal, save, refresh, refreshActive };
}
