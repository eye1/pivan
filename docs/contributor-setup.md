# Contributor setup

← [README](../README.md) · [Source guide](pivan-overview.md) · [Development and testing](development-testing.md)

## GUI contributor setup

Use an ordinary clone wherever you keep source. Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools on macOS;
- Python 3.9+ for source helpers; Python 3.12 plus committed test pins for portable harness parity;
- compatible Git/gh for operations that use them (see the [managed Git/gh policy](installer.md#managed-git-and-gh));
- optional Apple Development signing identity for explicitly authorized local production/TCC verification.

```bash
git clone https://github.com/eye1/pivan.git
cd pivan
git switch -c contributor/my-change
npm ci
npm run build
npm test
```

`npm run build` builds the frontend; a macOS desktop app build uses
`./build-prod.sh --bundles app` and needs the native toolchain. Neither installs
Pivan. Continue with [Prepare a checkout](#prepare-a-checkout) and [Validation](development-testing.md#validation).

### Optional Pivan-managed source layout

If you already use a control workspace, app-managed clones/worktrees and
`pivan-harness bootstrap --gui-dev --clone-gui --install-gui-deps` are conveniences,
not contribution prerequisites. Managed source clones normally live at
`~/Library/Application Support/com.pivan.app/repositories/pivan`; task worktrees
live under `~/Library/Application Support/com.pivan.app/worktrees/pivan`.
See [helper contracts](cli/source.md#source-setup-and-worktree-contracts).

`PIVAN_REPOSITORIES_ROOT` overrides the whole canonical clone root; `PIVAN_GUI_PATH`/`--gui-path` explicitly overrides only the GUI clone. Pivan never discovers `$PIVAN_WORKSPACE_ROOT/repos` implicitly. Existing nested clones are not migrated automatically: first verify dirty and untracked files, unpushed commits, remotes, and `git worktree list --porcelain`; never move a primary clone with linked worktrees. Prefer a fresh external clone, verify it, and retire the old ignored clone only through a separate operator-controlled migration.

### Run the development app

App behavior needs a compatible workspace as runtime **data**, not a requirement
to manage your contribution there. For repeatable smoke without the operator's
workspace, use the [disposable fixture recipe](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures);
it works with an explicitly declared ordinary scratch directory, no installed harness.
The ordinary launch path accepts explicit workspace selection (or inference):

```bash
PIVAN_WORKSPACE_ROOT=/absolute/compatible/workspace ./launch-dev.sh
```

It prepares bundled Pi; wait for bridge/frontend readiness before claiming success.
Ports/labels alone do not isolate HOME or remembered workspace selection.
A direct launch watches `src-tauri` and rebuilds and restarts on Rust changes. Set
`PIVAN_DEV_NO_WATCH=1` to add `--no-watch` instead, so the app keeps running until you
relaunch it (`0` or unset keeps the watch; any other value exits 2). Frontend hot reload
is unaffected.
For explicit dev-instance ports:

```bash
PIVAN_DEV_INSTANCE_ID=t123 \
PIVAN_DEV_PORT=15123 \
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_WORKSPACE_ROOT=~/IdeaProjects/pivan-workspace \
./launch-dev.sh
```

### Explicit local production verification

The following commands **install/restart** a local app; they are not ordinary build,
PR validation or release steps. Use only when separately authorized, never against
the operator app as incidental smoke. Build/install to the stable app path:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
./launch-prod.sh
```

Do not use `build-prod.sh` plus direct target-bundle launch as the normal production path; `install-prod.sh` and `launch-prod.sh` preserve the stable installed-app path used by macOS permissions. If the production app has no remembered workspace, startup setup is the supported way to select, clone, or create one.

## Prepare a checkout

Run `scripts/prepare_dev_checkout.sh` in the checkout that will validate; `--check`
is a non-mutating preflight. It checks Python, Node/npm, Rust and smoke helpers,
warns when the selected Python cannot import the development-only Vulture pin, and
installs checkout-local ignored npm dependencies only when missing/stale. It does
not create worktrees or provision Python. Ordinary clones may live anywhere.

Preparation also enables the repository's pre-push hook when `core.hooksPath` is
unset. The setting is shared by the clone and its linked worktrees. `--check` only
reports the setting; preparation warns and preserves any different value. If the
setting is unset and you only want the hook, run this once from the clone or a linked worktree:

```bash
git config --local core.hooksPath .githooks
```

Without `PIVAN_HARNESS_PYTHON`, helpers accept PATH Python >=3.9. If explicitly set,
that variable must name an absolute executable managed Python 3.12.x, including
paths with spaces; invalid selection fails without ambient fallback before npm/Rust
actions. [Session Python](cli/runtime.md#session-python-defaults-and-project-overrides)
owns managed selection. `PIVAN_PRIMARY_REPO_PATH`, if supplied, must be an absolute
existing Git root, not a logical repository name. Roots/aliases are canonicalized;
using a valid primary warns rather than bans ordinary contributor work.

For portable harness parity use Python 3.12 and the committed pins, optionally in
an ordinary project venv (no installer needed):

```bash
python3.12 -m venv .venv
. .venv/bin/activate
python3 -m pip install --only-binary=:all: --no-deps -r installer/pivan-python-requirements.txt -r scripts/python-dead-code-requirements.txt -r scripts/python-lint-requirements.txt
```

The Vulture and Ruff pins are development-only tools for the [Python production-only
dead-code check](dead-code.md#python-production-only-ratchet) and the
[Python correctness lint](python-lint.md); neither ships in the installer runtime.
Install the Rust/Clippy pin with `rustup toolchain install` from the checkout and
refresh locked frontend dependencies with `npm ci --no-audit --no-fund`. The
[pre-push hook](development-testing.md#validation) runs the matching hosted
language ratchets and checks release-note fragments, script-test enrollment,
and the test-input registry when their inputs change. Keep the venv on `PATH`
when pushing so the hook can find Vulture and Ruff.

For managed sessions set `PIVAN_HARNESS_PYTHON` to the absolute `.venv/bin/python3`
path. If a session startup hook reselects the managed interpreter in a new Bash, use
`env -u BASH_ENV PIVAN_HARNESS_PYTHON="$(pwd)/.venv/bin/python3" /bin/bash scripts/local-full-ci.sh --final`.
This is project interpreter selection, not a live runtime upgrade.
