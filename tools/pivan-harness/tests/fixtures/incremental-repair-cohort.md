# Incremental repair witness oracle — T1297

Source baseline: `e26b8b2871da4780ea59ac8d2bfed0579c44b617`. Four immutable base contracts and 112 exact read-only GitHub query bindings were captured on 2026-10-10. Original private Kanban bytes and provider capture remain task scratch only. The compressed fixture retains only repository/Remote CI contracts and required provider identity, raw jobs, complete input trees, parent and compare facts; it contains no session records, operator credentials or live execution routing. Unknown queries fail closed.

## Frozen real oracle: four retained, not four green

| Task  | Immutable request suffix | Pinned revision                            | Disposition / missing proof                                                                                                                                                                                          |
| ----- | ------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1247 | `3c078e5942305a36`       | `c73b25cb5cdd0af0baeffc814c65b1f942ce46a2` | Retain: earlier actual Harness failures require a later eligible actual Harness pass with unchanged inputs. Latest candidate pass is from ambiguous attempt 2; earlier eligible passes precede shared-input changes. |
| T1287 | `c6efe4a47d01256d`       | `18534c9e40b92cbeb27bc11959b3818cfb8298ae` | Retain: omitted Rust checks lack eligible unchanged-input coverage. Earlier successful Rust inputs changed; latest passing-job source is attempt 2.                                                                  |
| T1290 | `4b05a178bb3877d3`       | `e79ab21df9f0b5651182be7d3b52c00a7217339e` | Retain: actual Harness replacement/input proof unavailable, including reviewed matrix obligations.                                                                                                                   |
| T1292 | `d4f4f7d69a3cf138`       | `6ce38907db84a7a44903d39d8471dc8b4f1f36a2` | Retain: actual Harness replacement/input proof unavailable.                                                                                                                                                          |

IDs have prefix `E0005-T<id>-eye1-pivan-base-`. The frozen contracts, not display names, own identity and check scope.

### Per-check evidence

- `37965244479` / `ab881151`: created 2026-10-09T17:17:44Z; single-attempt actual Harness pass, both raw matrix slots skipped. It cannot erase later applicable failures or changed inputs.
- `37971052127` / `5f31fd64`: created 2026-10-09T18:07:10Z; single-attempt actual Harness and four Rust passes; frontend slot skipped. It does not replace the outstanding frontend failure. Carry-forward to the final candidate lacks unchanged shared inputs.
- `38061698817` / `a3adea35`: created 2026-10-10T14:57:58Z; provider `run_attempt=2`, aggregate failure, actual Harness/Rust/three frontend job passes and actual Vitest 2/2 failure. These raw passes are not eligible new single-attempt inheritance witnesses; a green job does not remove attempt ambiguity.
- `38063217585` / `e26b8b28`: created 2026-10-10T15:20:37Z; single-attempt actual four frontend passes. Harness, Rust matrix, Scaffold and fragments remain raw skipped slots, not actual successful replacement jobs.
- Complete trees between `5f31fd64` and `e26b8b28` differ in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, release documentation/fragments and a frontend test. Supported classification conservatively treats those shared inputs as changed. Version-looking content is not a new exemption.
- Scaffold/fragments can use existing positive applicability rules; this never substitutes for missing actual Harness/Rust coverage. Original full job arrays and adverse history remain unchanged.

Public replay adds an explicitly **synthetic independent unavailable sentinel**, not a copy or clearance claim for the operator's fifth request. Expected totals: active=5, failed=4, unavailable=1, resolved=0; widget=4 distinct failed tasks. Restart/equivalent active registration must be byte-level no-ops.

## Eligible synthetic positive contract

`test_complementary_ci_witnesses.py` is deliberately synthetic, separate from the frozen real corpus. It specifies exact supported provider identities, complete job responses/trees and explicit inclusion relationships for three runs: original actual Harness/Rust/frontend failure → intermediate actual Harness/Rust repair → actual frontend repair with unchanged Harness/Rust inputs. The original source refuses; the correction composes the eligible jobs and retains original/intermediate/final raw receipts without invented checks. Retained consumption and equivalent registration converge. Negative perturbations remove a witness or alter order, later failure, inputs, attempt, identity, inclusion, job completeness or matrix topology.

The source improvement is not proof that any of the four installed incidents can clear. New eligible provider evidence and separately authorized compatible adoption remain necessary; no live writes, provider reruns, release/install/restart or new authority are part of this task.
