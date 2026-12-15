# Source ownership

[Codebase router](agent-codebase-guide.md#ownership-rules) selects this contract for code changes.
This page owns the cross-layer responsibility matrix and its practical defaults;
feature and backend guides own their specialized contracts.

## Ownership rules

| Area                           | Owns                                                   | Must not own                                        |
| ------------------------------ | ------------------------------------------------------ | --------------------------------------------------- |
| Feature `domain/`              | Pure decisions and values                              | Clock, packages, UI, state, services, effects       |
| Feature `application/`         | Effect sequencing behind injected capabilities         | Frameworks, adapters, direct transport              |
| Feature `model/`               | Pure projections and serializers; may read the clock   | IO, npm packages, browser/timer/process globals     |
| Feature outer layers           | Framework, Redux and transport glue for the feature    | Other features' private modules                     |
| `app/`, `App.tsx`              | Shell composition and cross-feature wiring             | Domain state, feature policy, transport logic       |
| `shared/`                      | Genuinely reused leaf contracts and presentation       | Feature policy or app implementation                |
| `services/`                    | Typed `invoke()`/listen wrappers                       | React state, orchestration, business policy         |
| `store/`                       | Redux state, selectors, listeners, thunks              | UI intent mixed with runtime facts                  |
| Retained UI folders            | Top-level shells, app-level UI, one lifecycle per hook | Cross-surface policy, runtime facts, transport      |
| Retained pure folders          | Pure logic and parsing                                 | React, JSX, side effects                            |
| Rust `lib.rs`                  | Plugin/state wiring, setup, command registration       | Capability policy, transport payload definitions    |
| Rust transport                 | Command/wire mappings, static capability wiring        | Inner policy or new authority                       |
| Rust native support            | App paths, durable replacement, shared writer locks    | Capability policy, references to other capabilities |
| Rust adapters                  | Native effects, observations, resource lifetime        | Copies of migrated inner policy                     |
| Rust application/domain crates | Capability use cases/ports, pure values and policy     | Tauri, native I/O, clocks, process or env reads     |

Feature outer layers are `adapters/`, `state/`, `hooks/`, `ui/` and `events/`. The retained UI folders are `surfaces/`, `components/` and `hooks/`; the retained pure folders are `lib/` and `parsers/`. Native support is `app_paths.rs`, `atomic_file.rs` and `writer_lock.rs`. [State architecture](state-architecture.md) owns the Redux rules; [feature boundaries](frontend-feature-boundaries.md#allowed-graph) owns the exact import rules for each layer.

Practical defaults:

- Prefer feature-local `ui/` and `hooks/` for feature UI/lifecycles; retained surface pieces may use `components/`. Split when a surface gains a second lifecycle.
- A feature needs only the layers it has real logic for: do not create a layer folder for one small function; keep it beside its only consumer or in the nearest existing layer. Only genuinely reused contracts belong in shared ownership. Add appropriate Vitest coverage.
- Adding files within a declared feature requires no ownership-list edit. Outside-feature paths still need explicit assignments; public/dependency/purity permissions always remain explicit.
- Before writing a low-level path or file mechanism inside a native capability, use native support, or extend it when two capabilities need the same mechanism.
- New Tauri calls go through `services/`; do not call raw `invoke()` from components.
- External Pi/watcher/native events write domain facts, never UI intent: only user gestures own task/tab/session selection and cockpit visibility.
- Follow the [production file-size rule](development-testing.md#production-file-sizes) when adding or growing a source file.
- Update specialized docs instead of duplicating their details here.
