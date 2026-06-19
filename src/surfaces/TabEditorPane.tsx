import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import Editor, { type OnMount } from "@monaco-editor/react";
import type { MarkdownMode, OpenTab, TabEditorViewState } from "../types";
import { resolveMarkdownLinkTarget } from "../lib/markdownLinks";
import { formatError } from "../lib/format";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { saveTabContent, openFile } from "../store/thunks/tabsThunks";
import { tabContentDirtied, tabEditorSnapshotCaptured } from "../store/slices/tabsSlice";
import {
  isMarkdownSplitMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "../lib/editor";
import { MarkdownPreviewPane } from "../components/MarkdownPreviewPane";
import { registerMonacoInjector } from "../hooks/dictationTextInjection";

type MonacoEditor = Parameters<OnMount>[0];
type MonacoViewState = Parameters<MonacoEditor["restoreViewState"]>[0];

type MonacoSelectionLike = NonNullable<ReturnType<MonacoEditor["getSelection"]>>;

function captureEditorViewState(
  editor: MonacoEditor,
): Omit<TabEditorViewState, "markdownPreviewScrollTop" | "markdownPreviewScrollLeft"> {
  const position = editor.getPosition();
  const selection = editor.getSelection();
  return {
    position: position ? { lineNumber: position.lineNumber, column: position.column } : null,
    selection: selection
      ? {
          selectionStartLineNumber: selection.selectionStartLineNumber,
          selectionStartColumn: selection.selectionStartColumn,
          positionLineNumber: selection.positionLineNumber,
          positionColumn: selection.positionColumn,
        }
      : null,
    scrollTop: editor.getScrollTop(),
    scrollLeft: editor.getScrollLeft(),
    monacoViewState: editor.saveViewState?.() ?? null,
  };
}

function emptyEditorViewState(): TabEditorViewState {
  return {
    position: null,
    selection: null,
    scrollTop: 0,
    scrollLeft: 0,
    markdownPreviewScrollTop: 0,
    markdownPreviewScrollLeft: 0,
    monacoViewState: null,
  };
}

function restoreEditorViewState(editor: MonacoEditor, viewState: TabEditorViewState): void {
  editor.restoreViewState?.(viewState.monacoViewState as MonacoViewState);
  editor.setScrollTop(viewState.scrollTop);
  editor.setScrollLeft(viewState.scrollLeft);
  if (viewState.selection) {
    editor.setSelection(viewState.selection as MonacoSelectionLike);
  }
  if (viewState.position) {
    editor.setPosition(viewState.position);
  }
  editor.focus();
}

function restorePreviewScroll(preview: HTMLDivElement, viewState: TabEditorViewState): void {
  preview.scrollTop = viewState.markdownPreviewScrollTop;
  preview.scrollLeft = viewState.markdownPreviewScrollLeft;
}

export function TabEditorPane({
  tab,
  markdownMode,
  viewState,
}: {
  tab: OpenTab;
  markdownMode: MarkdownMode;
  viewState?: TabEditorViewState | null;
}) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s) => s.workspace.summary?.root ?? null);

  // Local content — managed by Monaco in uncontrolled mode.
  // The autosave reads from mountedEditor.getValue() directly.
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);

  // Stable onMount — captures the active singleton editor instance.
  const [mountedEditor, setMountedEditor] = useState<MonacoEditor | null>(null);
  const mountedEditorRef = useRef<MonacoEditor | null>(null);
  const latestTabRef = useRef(tab);
  const latestViewStateRef = useRef<TabEditorViewState | null>(viewState ?? null);
  // Markdown preview scroll ref for sync-scrolling and preview-only restore.
  const markdownPreviewRef = useRef<HTMLDivElement | null>(null);
  const latestPreviewScrollRef = useRef<{ scrollTop: number; scrollLeft: number } | null>(null);
  const cancelPendingPreviewRestoreRef = useRef<() => void>(() => {});
  useEffect(() => {
    latestTabRef.current = tab;
  }, [tab]);
  useEffect(() => {
    latestViewStateRef.current = viewState ?? null;
  }, [viewState]);

  const editorPaneRendered = !tab.isMarkdown || shouldRenderMarkdownEditorPane(markdownMode);

  // Autosave timer — fires 750ms after last change.
  const autosaveTimerRef = useRef<number | null>(null);
  const scheduleAutosave = useCallback(() => {
    if (
      tab.isReadOnly ||
      tab.kind === "live-cockpit" ||
      tab.kind === "agent-diff" ||
      !editorPaneRendered
    )
      return;
    if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      const editor = mountedEditorRef.current;
      if (editor) {
        const content = editor.getValue();
        dispatch(saveTabContent({ tabId: tab.id, path: tab.path, content }));
      }
    }, 750);
  }, [tab.id, tab.path, tab.isReadOnly, tab.kind, dispatch, editorPaneRendered]);

  // Initial autosave schedule on mount
  useEffect(() => {
    scheduleAutosave();
    return () => {
      if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    };
  }, [scheduleAutosave]);

  // Keep a fast local ref of the editor content so the content-sync effect
  // doesn't need to call the slow synchronous editor.getValue() on every cycle.
  const editorContentRef = useRef(tab.content);

  // Editor change handler — resets autosave timer, marks dirty once per edit session
  const dirtyRef = useRef(false);
  // Reset dirtyRef when Redux resets isDirty (after save)
  useEffect(() => {
    if (!tab.isDirty) dirtyRef.current = false;
  }, [tab.isDirty]);

  // Only update Monaco when content changes (file watcher detected an external
  // edit). isDirty transitions are noise — they never trigger setValue.
  const prevContentRef = useRef(tab.content);
  useEffect(() => {
    if (prevContentRef.current === tab.content) return;
    prevContentRef.current = tab.content;
    if (!tab.isDirty && !tab.isReadOnly) {
      // Safety: only setValue if content differs from live editor content
      if (editorContentRef.current !== tab.content) {
        mountedEditor?.setValue(tab.content);
        editorContentRef.current = tab.content;
      }
    }
  }, [tab.content, tab.isDirty, tab.isReadOnly, mountedEditor]);

  const handleEditorChange = useCallback(
    (_value: string | undefined) => {
      // Track editor content locally so the content-sync effect can compare
      // without calling slow synchronous getValue().
      editorContentRef.current = _value ?? "";
      scheduleAutosave();
      if (!tab.isReadOnly && !dirtyRef.current) {
        dirtyRef.current = true;
        dispatch(tabContentDirtied({ tabId: tab.id }));
      }
    },
    [tab.id, tab.isReadOnly, dispatch, scheduleAutosave],
  );

  // Stable editor options — must be memoized so React.memo on Editor works
  // (inline objects break memo comparison on every parent re-render).
  const editorOptions = useMemo(
    () => ({
      minimap: { enabled: false },
      scrollbar: {
        verticalScrollbarSize: 6,
        horizontalScrollbarSize: 6,
        useShadows: false,
      },
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      fontSize: 13,
      automaticLayout: true,
      readOnly: tab.isReadOnly,
      scrollBeyondLastLine: false,
    }),
    [tab.isReadOnly],
  );

  const markdownEditorOptions = useMemo(
    () => ({
      ...editorOptions,
      wordWrap: "on" as const,
    }),
    [editorOptions],
  );

  const handleEditorMount = useCallback((editor: Parameters<OnMount>[0]) => {
    mountedEditorRef.current = editor;
    editorContentRef.current = latestTabRef.current.content;
    setMountedEditor(editor);
  }, []);

  const captureEditorSnapshot = useCallback(() => {
    const editor = mountedEditorRef.current;
    const preview = markdownPreviewRef.current;
    const currentTab = latestTabRef.current;
    if (!editor && !preview) return null;
    const previousViewState = latestViewStateRef.current;
    const editorViewState = editor
      ? captureEditorViewState(editor)
      : (previousViewState ?? emptyEditorViewState());
    const previousPreviewScrollTop = previousViewState?.markdownPreviewScrollTop ?? 0;
    const previousPreviewScrollLeft = previousViewState?.markdownPreviewScrollLeft ?? 0;
    const latestPreviewScroll = latestPreviewScrollRef.current;
    const previewScrollTop = latestPreviewScroll?.scrollTop ?? preview?.scrollTop;
    const previewScrollLeft = latestPreviewScroll?.scrollLeft ?? preview?.scrollLeft;
    const capturedViewState: TabEditorViewState = {
      ...editorViewState,
      markdownPreviewScrollTop:
        previewScrollTop === undefined
          ? previousPreviewScrollTop
          : previewScrollTop === 0 && previousPreviewScrollTop > 0 && !latestPreviewScroll
            ? previousPreviewScrollTop
            : previewScrollTop,
      markdownPreviewScrollLeft:
        previewScrollLeft === undefined
          ? previousPreviewScrollLeft
          : previewScrollLeft === 0 && previousPreviewScrollLeft > 0 && !latestPreviewScroll
            ? previousPreviewScrollLeft
            : previewScrollLeft,
    };
    const content = editor ? editor.getValue() : currentTab.content;
    dispatch(
      tabEditorSnapshotCaptured({
        tabId: currentTab.id,
        content,
        viewState: capturedViewState,
      }),
    );
    latestViewStateRef.current = capturedViewState;
    return { content, tab: currentTab, hasEditor: Boolean(editor) };
  }, [dispatch]);

  const previewScrollSnapshotFrameRef = useRef<number | null>(null);
  useEffect(() => {
    if (!tab.isMarkdown || !shouldRenderMarkdownPreviewPane(markdownMode)) return;
    const preview = markdownPreviewRef.current;
    if (!preview) return;

    const flushPreviewScrollSnapshot = () => {
      previewScrollSnapshotFrameRef.current = null;
      captureEditorSnapshot();
    };
    const handlePreviewScroll = () => {
      cancelPendingPreviewRestoreRef.current();
      latestPreviewScrollRef.current = {
        scrollTop: preview.scrollTop,
        scrollLeft: preview.scrollLeft,
      };
      if (previewScrollSnapshotFrameRef.current !== null) return;
      previewScrollSnapshotFrameRef.current = window.requestAnimationFrame(
        flushPreviewScrollSnapshot,
      );
    };

    preview.addEventListener("scroll", handlePreviewScroll, { passive: true });
    return () => {
      preview.removeEventListener("scroll", handlePreviewScroll);
      if (previewScrollSnapshotFrameRef.current !== null) {
        window.cancelAnimationFrame(previewScrollSnapshotFrameRef.current);
        previewScrollSnapshotFrameRef.current = null;
        captureEditorSnapshot();
      }
    };
  }, [captureEditorSnapshot, markdownMode, tab.id, tab.isMarkdown]);

  const flushMountedEditorForRelease = useCallback(() => {
    const snapshot = captureEditorSnapshot();
    if (autosaveTimerRef.current !== null) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    mountedEditorRef.current = null;
    setMountedEditor(null);
    if (snapshot?.hasEditor && snapshot.content !== snapshot.tab.savedContent) {
      dispatch(
        saveTabContent({
          tabId: snapshot.tab.id,
          path: snapshot.tab.path,
          content: snapshot.content,
        }),
      );
    }
  }, [captureEditorSnapshot, dispatch]);

  // Before releasing the active editor, snapshot text + view state and flush a
  // pending dirty buffer to disk so inactive tabs do not depend on mounted Monaco.
  // This must also run when markdown source/split switches to preview-only mode:
  // @monaco-editor/react unmounts the child editor while TabEditorPane remains
  // mounted, and later autosave/preview snapshots must not read from the stale
  // disposed Monaco handle as though it were an empty file.
  useLayoutEffect(() => {
    if (!editorPaneRendered) return undefined;
    return flushMountedEditorForRelease;
  }, [editorPaneRendered, flushMountedEditorForRelease]);

  const previewOnlyPaneRendered =
    tab.isMarkdown && !editorPaneRendered && shouldRenderMarkdownPreviewPane(markdownMode);

  // Preview-only mode has no Monaco instance. Preserve preview scroll state on
  // release, but never turn an absent editor into a content save.
  useLayoutEffect(() => {
    if (!previewOnlyPaneRendered) return undefined;
    return () => {
      captureEditorSnapshot();
    };
  }, [captureEditorSnapshot, previewOnlyPaneRendered]);

  // Restore cursor/selection/scroll after Monaco has mounted and laid out the
  // replacement active file. A short tick avoids racing model creation.
  useEffect(() => {
    if (!mountedEditor || !viewState) return;
    const timeouts: number[] = [];
    const frames: number[] = [];
    const restore = (remainingFrames: number) => {
      restoreEditorViewState(mountedEditor, viewState);
      if (remainingFrames <= 0) return;
      frames.push(window.requestAnimationFrame(() => restore(remainingFrames - 1)));
    };
    timeouts.push(window.setTimeout(() => restore(3), 0));
    timeouts.push(window.setTimeout(() => restore(1), 150));
    timeouts.push(window.setTimeout(() => restore(0), 350));
    return () => {
      timeouts.forEach((timeout) => clearTimeout(timeout));
      frames.forEach((frame) => window.cancelAnimationFrame(frame));
    };
  }, [mountedEditor, tab.id, viewState]);

  // Restore markdown preview scroll independently from Monaco. This covers
  // preview-only mode, where no editor is mounted to carry view state. Restore
  // only once per tab/mode mount; live preview scroll snapshots update Redux and
  // must not cause repeated restore effects that fight the user's scrolling.
  useEffect(() => {
    if (!shouldRenderMarkdownPreviewPane(markdownMode)) return;
    const stateToRestore = latestViewStateRef.current;
    if (!stateToRestore) return;

    const timeouts: number[] = [];
    const frames: number[] = [];
    let cancelled = false;
    const cancelRestore = () => {
      cancelled = true;
      timeouts.forEach((timeout) => clearTimeout(timeout));
      frames.forEach((frame) => window.cancelAnimationFrame(frame));
      cancelPendingPreviewRestoreRef.current = () => {};
    };
    cancelPendingPreviewRestoreRef.current = cancelRestore;

    const restore = (remainingFrames: number) => {
      if (cancelled) return;
      const preview = markdownPreviewRef.current;
      if (preview) {
        restorePreviewScroll(preview, stateToRestore);
        latestPreviewScrollRef.current = {
          scrollTop: stateToRestore.markdownPreviewScrollTop,
          scrollLeft: stateToRestore.markdownPreviewScrollLeft,
        };
      }
      if (remainingFrames <= 0) return;
      frames.push(window.requestAnimationFrame(() => restore(remainingFrames - 1)));
    };
    timeouts.push(window.setTimeout(() => restore(3), 0));
    timeouts.push(window.setTimeout(() => restore(1), 150));
    timeouts.push(window.setTimeout(() => restore(1), 500));
    timeouts.push(window.setTimeout(() => restore(0), 1_000));
    return cancelRestore;
  }, [markdownMode, tab.id]);

  // Markdown scroll sync — registered in a separate effect so onMount stays stable.
  const markdownScrollSyncRegistered = useRef(false);
  useEffect(() => {
    if (!tab.isMarkdown) return;
    const editor = mountedEditor;
    if (!editor || markdownScrollSyncRegistered.current) return;
    markdownScrollSyncRegistered.current = true;
    const disposable = editor.onDidScrollChange(() => {
      const previewEl = markdownPreviewRef.current;
      if (!previewEl) return;
      const scrollableHeight = previewEl.scrollHeight - previewEl.clientHeight;
      if (scrollableHeight <= 0) return;
      const totalEditorScrollable = editor.getScrollHeight() - editor.getLayoutInfo().height;
      if (totalEditorScrollable <= 0) return;
      const ratio = editor.getScrollTop() / totalEditorScrollable;
      previewEl.scrollTop = ratio * scrollableHeight;
    });
    return () => {
      markdownScrollSyncRegistered.current = false;
      disposable.dispose();
    };
  }, [tab.isMarkdown, mountedEditor]);

  // Markdown link click handler
  const handleMarkdownLinkClick = useCallback(
    async (href: string | undefined) => {
      const basePath =
        tab.kind === "ai-message" ? `${workspaceRoot ?? ""}/__pi_rpc_activity__.md` : tab.path;
      const target = resolveMarkdownLinkTarget(basePath, href);

      if (target.type === "external") {
        try {
          await openUrl(target.href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${target.href}`)));
        }
        return;
      }

      if (target.type === "unsupported") {
        dispatch(workspaceErrorSet(`Unsupported markdown link protocol: ${target.href}`));
        return;
      }

      if (target.type === "ignore") return;

      try {
        await dispatch(
          openFile({
            path: target.path,
            source:
              tab.kind === "project-file" || tab.kind === "ai-message"
                ? "project"
                : "task-artifact",
          }),
        ).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch, tab.kind, tab.path, workspaceRoot],
  );

  const handleToggleWhatsLeft = useCallback(() => {
    setIsWhatsLeftExpanded((current) => !current);
  }, []);

  // Dictation injector
  useEffect(() => {
    return registerMonacoInjector((text: string) => {
      if (mountedEditor) {
        mountedEditor.trigger("keyboard", "type", { text });
      }
    });
  }, [mountedEditor]);

  // Render markdown or plain-text editor
  if (tab.isMarkdown) {
    const splitMode = isMarkdownSplitMode(markdownMode);
    return (
      <div className={splitMode ? "markdown-layout split" : "markdown-layout"}>
        {shouldRenderMarkdownEditorPane(markdownMode) ? (
          <div className="editor-pane markdown-pane">
            <Editor
              height="100%"
              defaultLanguage={tab.language}
              language={tab.language}
              defaultValue={tab.content}
              theme="vs-dark"
              onChange={handleEditorChange}
              onMount={handleEditorMount}
              options={markdownEditorOptions}
            />
          </div>
        ) : null}

        {shouldRenderMarkdownPreviewPane(markdownMode) ? (
          <MarkdownPreviewPane
            tab={tab}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            onToggleWhatsLeft={handleToggleWhatsLeft}
            onOpenMarkdownLink={handleMarkdownLinkClick}
            scrollRef={markdownPreviewRef}
          />
        ) : null}
      </div>
    );
  }

  // Plain-text / code editor
  return (
    <div className="editor-pane">
      <Editor
        height="100%"
        defaultLanguage={tab.language}
        language={tab.language}
        defaultValue={tab.content}
        theme="vs-dark"
        onChange={handleEditorChange}
        onMount={handleEditorMount}
        options={editorOptions}
      />
    </div>
  );
}
