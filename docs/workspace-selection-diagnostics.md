# Workspace selection diagnostics

When Pivan unexpectedly asks for a workspace again, collect the **Workspace selection diagnostics** text in startup setup before choosing a folder. Use **Copy workspace diagnostics**, or select the visible text if clipboard access fails. No Finder navigation is required.

If the main app has already opened, use **About → Copy diagnostics**. It includes the first and latest completed persisted-selection reads from that app process. The first read is retained even if a later read succeeds; snapshots are not saved across app restarts. A runtime selection can satisfy later requests without another persisted-state read, so “latest read” is not a live filesystem probe.

The report includes:

- The resolved `workspace.json` path, or an explicit unresolved-home outcome.
- Missing metadata versus metadata/read errors, including the OS error when available.
- Malformed JSON versus a missing/invalid `workspaceRoot` value.
- The selected path and whether workspace markers were valid/accessible at read time.
- Legacy recovery outcome when the current file was absent.

“Selected path read successfully” does not guarantee that all workspace scans or readiness checks passed. “Workspace markers: not valid or inaccessible” does not distinguish a moved folder from a permission problem. The report does not inspect unrelated directories, reset permissions, bypass macOS access checks, or export the raw JSON payload. It contains local paths; review those before sharing.

## Confirmed validation-related overwrite

T0905 found that `test_create_workspace_scaffold_validates_and_uses_local_git_only` called real selection persistence without isolating HOME. It could replace the developer's saved workspace with its temporary `new-workspace`, then delete that directory when the test ended. A running app could continue using its in-memory selection, exposing the problem only on a later restart or reinstall.

The test now uses an isolated HOME. A subprocess regression runs that actual test under a fake caller HOME and checks preservation of valid, malformed, and absent saved selections. Persistence is still exercised inside the fixture; it is not disabled or mocked away.

Use the updated source checkout for local validation. Updating the installed app alone cannot fix an old checkout's tests or reconstruct an already-overwritten selection. If diagnostics show an invalid temporary root, retain the diagnostic evidence, then reconnect your intended workspace once. Do not reset permissions or invent a fallback workspace to hide the problem.

This is a confirmed cause of validation-induced selection loss, not proof that every post-PKG report shares it. The diagnostic capability itself does not alter selection authority, legacy recovery, reset/change behavior, or readiness policy. Installing a build or restarting an active operator app still requires explicit authorization.
