import { lazy, Suspense, type ComponentType } from "react";
import type { EditorProps } from "@monaco-editor/react";

function EditorUnavailable() {
  return (
    <div className="monaco-editor-status" role="alert">
      Could not load the editor.
    </div>
  );
}

const Editor = lazy<ComponentType<EditorProps>>(() =>
  import("./monacoEditorRuntime").catch((error: unknown) => {
    console.error("Could not load the bundled editor", error);
    return { default: EditorUnavailable };
  }),
);

export default function LocalMonacoEditor(props: EditorProps) {
  const loading = (
    <div className="monaco-editor-status" role="status">
      Loading...
    </div>
  );
  return (
    <Suspense fallback={loading}>
      <Editor {...props} loading={loading} />
    </Suspense>
  );
}
