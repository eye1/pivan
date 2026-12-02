# 0010. Editor saves are echo-guarded and Monaco owns its text

Related guide: [editor documents](../editor-documents.md).

## Context

Autosave writes a file, the native watcher reports that write, and the app would reload Git status, the directory and the tab for content that already matches the editor. Monaco also unmounts and remounts as tabs and modes change, and a stale editor handle can read as an empty file.

## Decision

- **Save echo.** Paths are recorded before the editor writes them, so watcher events that arrive right after the write cannot beat the suppression marker. A recently saved path skips the Git refresh, directory reload and tab refresh. Pending native sync tracking still happens first so GUI-saved files can be committed.
- **Monaco owns the text.** The editor runs uncontrolled: autosave reads the mounted editor's value directly, and the first edit after a pending save must still advance the dirty revision. Text is pushed into Monaco only when the file watcher reports an external change; `isDirty` transitions never trigger `setValue`.
- **Release.** Before the active editor unmounts, including a markdown switch to preview-only, its text and view state are snapshotted and a pending dirty buffer is flushed, so inactive tabs never depend on a mounted Monaco and a disposed handle is never read as an empty file. Preview-only mode has no editor and never turns an absent editor into a content save.
- **Remount.** A remounted editor can keep Monaco's minimum dimensions after its container is laid out, so size is reconciled after mount, with a short tick to avoid model and layout races, before the saved view is restored.
- **Preview scroll** is restored independently of Monaco, once per tab and mode mount. Live scroll snapshots update Redux and must not trigger repeated restores that fight the user's scrolling.

## Consequences

- Any new write path from the editor must record the path before writing.

## Code location

- `src/features/editor/saveEcho.ts` — `recentlySaved`
- `src/app/events/fileWatcher.ts`
- `src/features/editor/ui/TabEditorPane.tsx`
