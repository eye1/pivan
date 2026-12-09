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

## Unexpected temporary workspace root

Local validation must never persist workspace selection into the developer's real HOME: tests that exercise selection persistence run under an isolated HOME. An older checkout whose tests did not can replace the saved workspace with a temporary one and delete it when the test ends. A running app can keep its in-memory selection, so the problem appears only on a later restart or reinstall.

Use an up-to-date source checkout for local validation; updating the installed app alone cannot fix an old checkout's tests or reconstruct an overwritten selection. If diagnostics show an invalid temporary root, retain the diagnostic evidence, then reconnect your intended workspace once. Do not reset permissions or invent a fallback workspace to hide the problem.

This is one known cause of validation-induced selection loss, not proof that every report shares it. The diagnostic capability itself does not alter selection authority, legacy recovery, reset/change behavior, or readiness policy. Installing a build or restarting an active operator app still requires explicit authorization.
