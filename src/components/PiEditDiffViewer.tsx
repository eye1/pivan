import { DiffEditor } from "@monaco-editor/react";
import { buildEditDiffModels } from "../lib/pi";

/**
 * Renders an edit tool diff directly from the tool input using Monaco's DiffEditor.
 */
export function EditDiffViewer({ input, filePath }: { input: unknown; filePath: string }) {
  const { original, modified } = buildEditDiffModels(input);
  const language = filePath ? (filePath.split(".").pop()?.toLowerCase() ?? "text") : "text";
  const lineCount = Math.max(original.split("\n").length, modified.split("\n").length);
  return (
    <DiffEditor
      height={Math.min(400, Math.max(80, lineCount * 19))}
      original={original}
      modified={modified}
      language={language}
      theme="vs-dark"
      onMount={(editor) => {
        const domNode = editor.getContainerDomNode();
        if (!domNode) return;
        const originalEditor = editor.getOriginalEditor();
        const modifiedEditor = editor.getModifiedEditor();
        let wheelCaptureActive = false;
        const setWheelCaptureActive = (active: boolean) => {
          wheelCaptureActive = active;
          if (active) {
            modifiedEditor.focus();
          }
        };
        const setSharedScrollTop = (top: number) => {
          originalEditor.setScrollTop(top);
          modifiedEditor.setScrollTop(top);
        };
        const onWheel = (e: WheelEvent) => {
          if (wheelCaptureActive) {
            e.preventDefault();
            e.stopPropagation();
            const target = modifiedEditor.getScrollTop() + e.deltaY;
            setSharedScrollTop(target);
          }
        };
        const onMouseDown = () => {
          setWheelCaptureActive(true);
        };
        const onDocumentMouseDown = (e: MouseEvent) => {
          if (e.target instanceof Node && !domNode.contains(e.target)) {
            setWheelCaptureActive(false);
          }
        };
        const onKeyDown = (e: KeyboardEvent) => {
          if (e.key === "Escape" && wheelCaptureActive) {
            setWheelCaptureActive(false);
            (domNode.querySelector("textarea") as HTMLElement | null)?.blur();
          }
        };
        domNode.addEventListener("wheel", onWheel, { passive: false });
        domNode.addEventListener("mousedown", onMouseDown);
        domNode.addEventListener("keydown", onKeyDown);
        document.addEventListener("mousedown", onDocumentMouseDown, true);
        editor.onDidDispose(() => {
          domNode.removeEventListener("wheel", onWheel);
          domNode.removeEventListener("mousedown", onMouseDown);
          domNode.removeEventListener("keydown", onKeyDown);
          document.removeEventListener("mousedown", onDocumentMouseDown, true);
        });
      }}
      options={{
        readOnly: true,
        minimap: { enabled: false },
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontalScrollbarSize: 6,
          useShadows: false,
          handleMouseWheel: false,
        },
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        fontSize: 12,
        automaticLayout: true,
        renderSideBySide: false,
        scrollBeyondLastLine: false,
      }}
    />
  );
}
