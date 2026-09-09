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

This diagnostic capability is not itself a fix for post-PKG workspace reselection. Selection authority, legacy recovery, reset/change behavior, and readiness policy remain unchanged. Installing a diagnostic build or restarting an active operator app requires the usual explicit authorization; preparing a build does not grant that authorization.
