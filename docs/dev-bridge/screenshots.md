# Bridge screenshots and smoke evidence

← [Dev bridge runbook](../dev-bridge.md) · [Task/PR evidence summary](../dev-bridge.md#taskpr-evidence-summary)

## Screenshot capture

Normal task screenshots use `capture-self` with its unchanged `self-dom` default.
It reconstructs the live app DOM, including in production capture-only mode.
Whole-window DOM capture refuses documents with more than 8,000 elements before
cloning, including hidden elements. Use a narrower CSS selector or, in macOS
development builds, `native`. The element limit bounds DOM work, not elapsed time:
if an admitted whole-window `capture-self` still times out, its `504` points to the
same alternatives and the original render may still finish.
Closed native disclosures show only their summary; open disclosures retain their content.
Self-DOM captures show text-field values and placeholders (passwords stay masked),
without carets or selections. Font weight and positioning can differ slightly from WebKit.
Self-DOM captures can clip the bottoms of letters such as y and p that the app draws whole.
An unpresented smoke window reports `documentVisibility: hidden`, so transcripts do not follow new output and captures can sit at the top; that is not a product fault ([live-rendering limits](live-rendering.md#live-rendering-limits)).
`capture-self <out> [css-selector] native` opts into [native WebKit stills](live-rendering.md#native-webkit-stills)
in macOS development builds only; pass `""` to omit the selector. Native results say
`captureMethod: "native-webkit"` and include pixel `width` and `height`. Neither method
needs Screen Recording, proves live frame progress, or is equivalent to a Vite preview.

```bash
# PIVAN_TASK_PATH and PIVAN_WORKSPACE_ROOT must identify the captured task.
SCREENSHOT=$(PIVAN_DEV_BRIDGE_PORT=18123 scripts/capture_app_window.sh)
```

Port order: `PIVAN_CAPTURE_BRIDGE_PORT`, `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_PROD_BRIDGE_PORT`, then `17654`; the helper prints `captureBridgePort=<port>` to stderr. `--help` never captures.

Without an output argument, the helper creates a unique timestamp/UUID PNG under tooling-resolved canonical task scratch `evidence/screenshots/`; full task/workspace context is required. Explicit output paths remain supported for generic captures. Both methods use the backend's PNG validator and atomic writer, so partial files do not appear.
`capture_app_window.sh` checks bridge health, requests the DOM method and prints the output path
on stdout and metadata on stderr. Its second argument is ignored for compatibility; pass a
CSS selector as the third argument for a DOM subtree. If capture fails, preserve the helper output.

## Another app's window

`capture-self` pictures only Pivan. To check how a document looks in another app, save one window of that app to the task's evidence scratch (macOS):

```bash
pivan-harness window-capture "$PIVAN_TASK_PATH" --app "Microsoft Word" --title "report"
```

`--app` is the window owner's name and `--title` is case-sensitive text in the window title; exactly one window must match. Success prints the PNG path under `evidence/screenshots/`, the matched title and the pixel size. The command makes one attempt and never captures the screen, a region or another window.

Exit 1 leaves no file and says why: no or several matching windows, a closed window, a locked screen or sleeping display, missing Screen Recording permission, or macOS's own error when none of these was observed. It never requests permission, wakes the display or keeps it on. Open and inspect the picture before [recording it](../cli/kanban.md#smoke-evidence).

## Curated product images

`docs/images/` holds the operator-approved product screenshots shown in the
root `README.md` and the user-facing guides (`docs/user-guide.md`, `docs/features.md`). It also holds four drawn diagrams (`pitch-cover`, `structure-curve`, `workability-sketch`, `detail-levels`) rendered from `docs/images/visuals.html`, whose header comment carries the render commands. They are product documentation, not smoke evidence, and are the
only screenshots committed to this repository. Adding or replacing one needs an
explicit operator decision in its task, an inspection of the final pixels for
anything the operator does not want published, and a lossless WebP at the captured resolution
with EXIF/XMP removed (aim for at most 500 KB each). Smoke captures stay local and temporary as described in the [evidence contract](#smoke-evidence-contract) and never become product images automatically.

## Smoke evidence contract

Smoke should prove the changed behavior and adjacent affected surfaces; a clean
build alone is not smoke. Task-managed work additionally follows its own workspace/
epic smoke and approval policy; this mechanics guide does not define an epic gate.

- **Visual UI behavior:** launch the app, exercise the changed behavior end to end and adjacent surfaces likely to regress, save a unique completed screenshot under canonical task scratch `evidence/screenshots/` (saved legacy root screenshot records remain valid), inspect it and record exact local reference plus visible state and pass/fail rationale.
- **Nonvisual or docs-only behavior:** screenshots can be omitted only when they would not prove the change better than textual evidence. Record `Screenshot: not applicable — <reason>` and alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, memory output, or command logs.
- **Capture failures:** repeated screenshot failure is not completion evidence by itself. Record a valid PNG path or an explicit operator-accepted blocker/fallback with `capture_app_window.sh` and `prod_app_identity.sh` diagnostics.
- **Optional managed task evidence:** after inspecting automatic captures, run `pivan-harness smoke-evidence --source-worktree "/absolute/source-worktree" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> --analysis "<actual visual inspection result>"`. See [CLI inputs and records](../cli/kanban.md#smoke-evidence). Standalone contributors record the same scenario, tested revision, capture and actual inspection outcome in PR text without needing this task helper. Copy printed `Local smoke evidence: {...}` records into durable task state. Images are local-only, temporary, not remotely viewable and expire with unchanged scratch retention; never commit/upload new screenshots. Records preserve scenario, source, task-confined reference, capture/inspection outcomes, analysis and inspection timestamp/hash after expiration. Historical GitHub assets remain unchanged; failure/fallback and unrelated delivery gates still bind.
