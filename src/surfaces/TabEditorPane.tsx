import { useEffect, useRef, useState, useCallback } from "react";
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

export function TabEditorPane({ tab, markdownMode }: { tab: OpenTab; markdownMode: MarkdownMode }) {
  const dispatch = useAppDispatch();

  // Local content — starts fresh on every remount (keyed by tab ID)
  const [localContent, setLocalContent] = useState(tab.content ?? "");
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);

  // Autosave timer
  const autosaveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (tab.isReadOnly || tab.kind === "live-cockpit" || tab.kind === "agent-diff") return;
    if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      dispatch(saveTabContent({ tabId: tab.id, path: tab.path, content: localContent }));
    }, 350);
    return () => {
      if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    };
  }, [localContent, tab.id, tab.path, tab.isReadOnly, tab.kind, dispatch]);

  // Editor change handler
  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      const nextContent = value ?? "";
      setLocalContent(nextContent);
      if (!tab.isReadOnly) {
        dispatch(tabContentDirtied({ tabId: tab.id, content: nextContent }));
      }
    },
    [tab.id, tab.isReadOnly, dispatch],
  );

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
              value={localContent}
              theme="vs-dark"
              onChange={handleEditorChange}
              onMount={(editor) => {
                editorRef.current = editor;
                editor.onDidScrollChange(() => {
                  const previewEl = markdownPreviewRef.current;
                  if (!previewEl) return;
                  const scrollableHeight = previewEl.scrollHeight - previewEl.clientHeight;
                  if (scrollableHeight <= 0) return;
                  const totalEditorScrollable =
                    editor.getScrollHeight() - editor.getLayoutInfo().height;
                  if (totalEditorScrollable <= 0) return;
                  const ratio = editor.getScrollTop() / totalEditorScrollable;
                  previewEl.scrollTop = ratio * scrollableHeight;
                });
              }}
              options={{
                minimap: { enabled: false },
                scrollbar: {
                  verticalScrollbarSize: 6,
                  horizontalScrollbarSize: 6,
                  useShadows: false,
                },
                overviewRulerLanes: 0,
                hideCursorInOverviewRuler: true,
                fontSize: 13,
                wordWrap: "on",
                automaticLayout: true,
                readOnly: tab.isReadOnly,
                scrollBeyondLastLine: false,
              }}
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
        value={localContent}
        theme="vs-dark"
        onChange={handleEditorChange}
        onMount={(editor) => {
          editorRef.current = editor;
        }}
        options={{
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
        }}
      />
    </div>
  );
}
