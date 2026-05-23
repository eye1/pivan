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

## Test

```bash
# Run everything
./test-all.sh

# Or individually:
npm test                              # Frontend (Vitest — 756)
npm run test:coverage                 # Frontend + coverage
cargo test                            # Backend (Rust)
npm run check --prefix agent-sidecar  # Sidecar type-check
npm run smoke --prefix agent-sidecar  # Sidecar smoke test
python3 -m pytest ../.claude/hooks/tests/   # Python hooks (75)
python3 -m pytest ../scripts/tests/         # Workspace scripts (110)
```

## Coverage reports

GitHub Actions also publishes the frontend and Rust coverage summaries in the job summary.

```bash
# Frontend coverage summary
npm run test:coverage

# Rust coverage summary
cargo llvm-cov --manifest-path src-tauri/Cargo.toml --summary-only
```

## Docs

| Doc | What |
|---|---|
| [docs/repohub-gui-overview.md](docs/repohub-gui-overview.md) | Architecture, codebase map, ownership rules |
| [docs/state-architecture.md](docs/state-architecture.md) | Redux slices, A1–A15 rules, selectors, testing, and the dev-only action/state log |
| [docs/bridge-event-matrix.md](docs/bridge-event-matrix.md) | Harness bridge events, payloads, routing |
| [docs/checklist-schema.md](docs/checklist-schema.md) | Checklist parsing schema |
| [../epics/E0007-repohub-gui/epic.md](../epics/E0007-repohub-gui/epic.md) | Epic scope, policies, future plans |

## Stack

- **Frontend:** React 19, Redux Toolkit, Monaco Editor, xterm.js, react-markdown, remark-gfm
- **Backend:** Rust (Tauri 2), portable_pty, tiny_http
- **Sidecar:** Node.js (tsx), pi SDK (`@earendil-works/pi-coding-agent`), JSONL stdin/stdout
- **Build:** Vite, cargo, tsc
