| Material                              |         Size | Assessment                                                                  |
| ------------------------------------- | -----------: | --------------------------------------------------------------------------- |
| Databases with unresolved provenance  | **16.1 GiB** | Main remaining opportunity, but includes possible migration/recovery inputs |
| T1431 before/after benchmark fixtures |  **1.5 GiB** | Looks synthetic; verify before removal                                      |
| T1426 compiler module files (`.pcm`)  |  **1.1 GiB** | Likely regenerable cache                                                    |
| T1368 profiling material              |  **2.5 GiB** | Mixed caches, frozen workspaces and actual diagnostic evidence—not all junk |

### Why worktrees are large

| Example worktree |        Total | Rust `target/` |
| ---------------- | -----------: | -------------: |
| Pivan T1492      | **11.7 GiB** |   **10.9 GiB** |
| Pivan T1505      |  **8.2 GiB** |    **7.4 GiB** |
| Trainer T1492    |  **5.2 GiB** |    **3.8 GiB** |
