# Evidence — Editor documents and presentation

← [Editor documents and presentation](../editor-documents.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Protected evidence

The connected delayed-save story protects the operator-approved rule that a delayed
save never replaces a **newer unsaved edit** with the first edit.

| Boundary                                              | Real collaborators                                                                                                                                                                   | Replaced/limits                                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `editorDocumentStory.test.tsx`                        | Public commands, application/domain, production native wrappers, Redux selectors/reducers, subscribed TabEditorPane, actual debounce/completion wiring                               | Tauri invoke, imperative Monaco view and clock; fake files are not durable disk proof                                                                   |
| Protected story                                       | Open/edit/autosave/close/reopen identity and text; failed-save buffer, dirty refresh, read-only rejection, unrelated selection/file; delayed save preserves newer text and next save | Original expectations retained, no workflow or reducer doubles                                                                                          |
| Existing tabs/EditorArea/TabEditorPane/Sources suites | Existing real command/reducer and presentation boundaries                                                                                                                            | Existing service/view doubles preserved; static-prop view tests alone do not prove subscribed completion                                                |
| `documentOperations.test.ts`                          | Framework-independent workflows and real routing/freshness models                                                                                                                    | Narrow outward state and IO capabilities; closed/dirty/saved-during-read rejection, Sources revisit/exclusion, readonly/image/system routing and errors |
| Shared IO contract in same suite                      | Same text/error scenarios against capability double and production adapter                                                                                                           | Only native invoke replaced for adapter; explicit workspace/source command/payload assertions, not native persistence                                   |
| Renderer/dependency suites                            | Same structured/fallback, lazy/rendering, diff limits and real ESLint/import resolution                                                                                              | Parser mocks only relocated to their direct modules; graph valid controls updated to the actual new owners                                              |

Final isolated dev-app smoke supplies separate real disk-before/after evidence and
inspected UI screenshots. Test doubles are never substituted for that gate.

## Change-impact probe (not a new feature)

To change a document-routing decision, begin at `commands.ts`, then the
`OpenDocumentRequest`/`documentRoute` contract. Routing and opened-tab decisions live in
`domain/documents.ts`; the application contract states effects, rejection and refresh
freshness. Direct scenarios need only capabilities and model literals. The Redux adapter
matters only for changed state effects; transport/renderers need no edits. Connected tests
are the integration anchors. Editor and Cockpit share presentation without an import exemption.

Root type and Cockpit edit-window re-exports remain live, explicit
compatibility contracts; they are not abandoned duplicate implementations.
