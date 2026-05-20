import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useAppDispatch } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import Editor, { type OnMount } from "@monaco-editor/react";
import type { MarkdownMode, OpenTab } from "../types";
import { isExternalUrl, resolveMarkdownPath } from "../parsers";
import { formatError } from "../lib/formatError";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { saveTabContent, openFile } from "../store/thunks/tabsThunks";
import { tabContentDirtied } from "../store/slices/tabsSlice";
import {
  isMarkdownSplitMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "../lib/markdownTabRender";
import { MarkdownPreviewPane } from "../components/MarkdownPreviewPane";
import { registerMonacoInjector } from "../lib/dictationService";

type MonacoEditor = Parameters<OnMount>[0];

export function TabEditorPane({
  tab,
  markdownMode,
}: {
  tab: OpenTab;
  markdownMode: MarkdownMode;
}) {
  const dispatch = useAppDispatch();

  // Local content — managed by Monaco in uncontrolled mode.
  // The autosave reads from editorRef.current.getValue() directly.
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);

  // Autosave timer — fires 350ms after last change.
  const autosaveTimerRef = useRef<number | null>(null);
  const scheduleAutosave = useCallback(() => {
    if (tab.isReadOnly || tab.kind === "live-cockpit" || tab.kind === "agent-diff") return;
    if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      const editor = editorRef.current;
      if (editor) {
        const content = editor.getValue();
        dispatch(saveTabContent({ tabId: tab.id, path: tab.path, content }));
      }
    }, 350);
  }, [tab.id, tab.path, tab.isReadOnly, tab.kind, dispatch]);

  // Initial autosave schedule on mount
  useEffect(() => {
    scheduleAutosave();
    return () => {
      if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    };
  }, [scheduleAutosave]);

  // Editor change handler — resets autosave timer, marks dirty once per edit session
  const dirtyRef = useRef(false);
  // Reset dirtyRef when Redux resets isDirty (after save)
  useEffect(() => {
    if (!tab.isDirty) dirtyRef.current = false;
  }, [tab.isDirty]);

  // Sync Monaco's content when the file changes externally (clean tabs only).
  // Uses tab.content version: key={tab.id} + parent re-render provides new tab prop.
  // For clean tabs, this effect updates Monaco to reflect the on-disk content.
  // For dirty tabs, we preserve the user's edits (os doesn't overwrite).
  const prevContentRef = useRef(tab.content);
  useEffect(() => {
    if (prevContentRef.current === tab.content) return;
    prevContentRef.current = tab.content;
    // Only update Monaco for clean tabs — dirty tabs keep user edits
    if (!tab.isDirty && !tab.isReadOnly) {
      editorRef.current?.setValue(tab.content);
    }
  }, [tab.content, tab.isDirty, tab.isReadOnly]);

  const handleEditorChange = useCallback(
    (_value: string | undefined) => {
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
  const editorOptions = useMemo(() => ({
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
  }), [tab.isReadOnly]);

  const markdownEditorOptions = useMemo(() => ({
    ...editorOptions,
    wordWrap: "on" as const,
    scrollBeyondLastLine: false,
  }), [editorOptions]);

  // Stable onMount — stores editor ref without creating a new function each render.
  const handleEditorMount = useCallback((editor: Parameters<OnMount>[0]) => {
    editorRef.current = editor;
  }, []);

  // Markdown scroll sync — registered in a separate effect so onMount stays stable.
  const markdownScrollSyncRegistered = useRef(false);
  useEffect(() => {
    if (!tab.isMarkdown) return;
    const editor = editorRef.current;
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
  }, [tab.isMarkdown]);

  // Markdown link click handler
  const handleMarkdownLinkClick = useCallback(
    async (href: string | undefined) => {
      if (!href) return;
      if (isExternalUrl(href)) {
        try {
          await openUrl(href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${href}`)));
        }
        return;
      }
      const resolvedPath = resolveMarkdownPath(tab.path, href);
      if (!resolvedPath || resolvedPath.startsWith("#")) return;
      try {
        await dispatch(
          openFile({
            path: resolvedPath,
            source: tab.kind === "project-file" ? "project" : "task-artifact",
          }),
        ).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [tab.path, tab.kind, dispatch],
  );

  // Markdown preview scroll ref for sync-scrolling
  const markdownPreviewRef = useRef<HTMLDivElement | null>(null);

  const handleToggleWhatsLeft = useCallback(() => {
    setIsWhatsLeftExpanded((current) => !current);
  }, []);

  // Monaco editor ref (single editor per instance)
  const editorRef = useRef<MonacoEditor | null>(null);

  // Dictation injector
  useEffect(() => {
    return registerMonacoInjector((text: string) => {
      const editor = editorRef.current;
      if (editor) {
        editor.trigger("keyboard", "type", { text });
      }
    });
  }, []);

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
