# RepoHub GUI

Desktop GUI for the RepoHub harness — macOS app built with Tauri 2 + React 19 + TypeScript.

## Quick start

```bash
# Dev mode (hot reload)
./launch-dev.sh

# Production build
./build-prod.sh

# Launch production build
./launch-prod.sh

# Stop
pkill -f repohub-gui
```

## Test / guardrails

The single source of truth for required CI guardrails is [`../.github/workflows/ci.yaml`](../.github/workflows/ci.yaml). Check that workflow before claiming "guardrails passed" or pushing a CI-bound change.

```bash
# Local convenience script — useful, but not CI-equivalent
./test-all.sh

# Common individual checks:
npm run format                        # Prettier + rustfmt
npm run lint                          # ESLint
npm run build                         # TypeScript + Vite build
npm run test:coverage                 # Frontend tests + coverage
npx knip --production                 # Dead code check
python3 ../scripts/check-rust-backend-guardrails.py
cargo test --manifest-path src-tauri/Cargo.toml
python3 -m pytest ../scripts/tests/ -v
```

CI also runs macOS Rust clippy/build, Rust coverage, and `cargo +nightly udeps`; see the workflow for exact commands and runner requirements.

## Coverage reports

GitHub Actions also publishes the frontend and Rust coverage summaries in the job summary.

```bash
# Frontend coverage summary
npm run test:coverage

# Rust coverage summary
cargo llvm-cov --manifest-path src-tauri/Cargo.toml --summary-only
```

## Docs

| Doc                                                                      | What                                                                              |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| [docs/repohub-gui-overview.md](docs/repohub-gui-overview.md)             | Architecture, codebase map, ownership rules                                       |
| [docs/state-architecture.md](docs/state-architecture.md)                 | Redux slices, A1–A15 rules, selectors, testing, and the dev-only action/state log |
| [docs/integration-event-sources.md](docs/integration-event-sources.md)   | Pi RPC, file-watcher, and native-git event sources                                |
| [docs/dev-bridge.md](docs/dev-bridge.md)                                 | Debug-only HTTP bridge and screenshot smoke-test workflow                         |
| [docs/checklist-schema.md](docs/checklist-schema.md)                     | Checklist parsing schema                                                          |
| [../epics/E0007-repohub-gui/epic.md](../epics/E0007-repohub-gui/epic.md) | Epic scope, policies, future plans                                                |

## Stack

- **Frontend:** React 19, Redux Toolkit, Monaco Editor, react-markdown, remark-gfm
- **Backend:** Rust (Tauri 2), Pi RPC subprocess integration, filesystem watcher, git operations
- **Agent integration:** `pi --mode rpc` over JSONL stdin/stdout; no embedded terminal GUI/backend
- **Build:** Vite, cargo, tsc
