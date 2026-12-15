#!/bin/bash
set -u

ROOT_DIR="${PIVAN_WORKSPACE_ROOT:-$(pwd -P)}"
GUI_REMOTE="${PIVAN_GUI_REMOTE:-git@github.com:eye1/pivan.git}"
RUNTIME_ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
REPOSITORY_PATH_RESOLVER="$RUNTIME_ROOT/repository_paths.py"
if [ -n "${PIVAN_GUI_PATH:-}" ]; then
  GUI_PATH="$PIVAN_GUI_PATH"
else
  GUI_PATH=$(python3 "$REPOSITORY_PATH_RESOLVER" resolve --repo pivan) || exit 1
fi
if [ -n "${PIVAN_PROD_APP_PATH:-}" ]; then
  APP_PATH="$PIVAN_PROD_APP_PATH"
elif [ -d /Applications/Pivan.app ] || [ ! -d "$HOME/Applications/Pivan.app" ]; then
  APP_PATH=/Applications/Pivan.app
else
  APP_PATH="$HOME/Applications/Pivan.app"
fi
GUI_DEV=0
DO_CLONE=0
DO_NPM_CI=0
DO_INSTALL_PROD=0
NO_SIGN=0
FAILED=0

usage() {
  cat <<'USAGE'
Usage: pivan-harness bootstrap [options]

Default: operator profile (lightweight)
  - checks the selected Pivan workspace, or the clone it is run from when the
    app has no selection yet (first-time setup)
  - creates the workspace's hidden shared tools folder .tools/ when missing and
    warns when it is not Git-ignored (it never edits .gitignore)
  - checks Git, pi, optional gh, and the installed Pivan.app path
  - does NOT require the pivan source repo, Node/npm, Rust/Cargo, Tauri,
    or Xcode build tooling

GUI contributor/source-build profile is opt-in.

Options:
  --gui-dev             Also check Pivan source/build prerequisites
  --clone-gui           Clone pivan into the canonical repositories root if missing (implies --gui-dev)
  --install-gui-deps    Run npm ci in the GUI repo (implies --gui-dev)
  --install-prod        Build/install production app from GUI source (implies --gui-dev)
  --no-sign             With --install-prod, skip codesigning
  --app-path PATH       Installed Pivan.app path (default: /Applications/Pivan.app,
                        else ~/Applications/Pivan.app from a source install)
  --gui-path PATH       Override GUI source clone path
  --gui-remote URL      Override GUI remote URL
  -h, --help            Show this help

Environment:
  PIVAN_PROD_APP_PATH         Same as --app-path
  PIVAN_REPOSITORIES_ROOT     Canonical primary-clone root override
  PIVAN_GUI_PATH              Same as --gui-path; overrides the canonical root for this repo
  PIVAN_GUI_REMOTE            Same as --gui-remote
  PIVAN_CODESIGN_IDENTITY     Passed through to pivan/install-prod.sh
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --gui-dev)
      GUI_DEV=1
      ;;
    --clone-gui)
      GUI_DEV=1
      DO_CLONE=1
      ;;
    --install-gui-deps)
      GUI_DEV=1
      DO_NPM_CI=1
      ;;
    --install-prod)
      GUI_DEV=1
      DO_INSTALL_PROD=1
      ;;
    --no-sign)
      NO_SIGN=1
      ;;
    --app-path)
      if [ $# -lt 2 ]; then echo "--app-path requires a value" >&2; exit 2; fi
      APP_PATH=$(python3 "$RUNTIME_ROOT/agent/caller_paths.py" "$2") || exit 1
      shift
      ;;
    --gui-path)
      if [ $# -lt 2 ]; then echo "--gui-path requires a value" >&2; exit 2; fi
      GUI_PATH=$(python3 "$RUNTIME_ROOT/agent/caller_paths.py" "$2") || exit 1
      shift
      ;;
    --gui-remote)
      if [ $# -lt 2 ]; then echo "--gui-remote requires a value" >&2; exit 2; fi
      GUI_REMOTE="$2"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

ok() { printf '✅ %s\n' "$1"; }
warn() { printf '⚠️  %s\n' "$1"; }
fail() { printf '❌ %s\n' "$1"; FAILED=1; }
info() { printf '==> %s\n' "$1"; }

need_command() {
  name="$1"
  hint="$2"
  if command -v "$name" >/dev/null 2>&1; then
    version=$($name --version 2>/dev/null | head -1 || true)
    if [ -n "$version" ]; then
      ok "$name found: $version"
    else
      ok "$name found"
    fi
  else
    fail "$name missing — $hint"
  fi
}

optional_command() {
  name="$1"
  hint="$2"
  if command -v "$name" >/dev/null 2>&1; then
    version=$($name --version 2>/dev/null | head -1 || true)
    if [ -n "$version" ]; then
      ok "$name found: $version"
    else
      ok "$name found"
    fi
  else
    warn "$name missing — $hint"
  fi
}

info "Pivan bootstrap"
echo "Harness root:       $ROOT_DIR"
echo "Repositories root:  $(dirname "$GUI_PATH")"
echo "Installed GUI app:  $APP_PATH"
echo "GUI source path:    $GUI_PATH"
echo "Profile:            $(if [ "$GUI_DEV" -eq 1 ]; then echo "GUI contributor/source-build"; else echo "operator"; fi)"
echo ""

WORKSPACE_VALID=1
if [ ! -d "$ROOT_DIR/epics" ] || [ ! -f "$ROOT_DIR/AGENTS.md" ] || [ ! -f "$ROOT_DIR/README.md" ]; then
  WORKSPACE_VALID=0
  fail "This script must run from a Pivan workspace checkout with epics/, AGENTS.md, and README.md"
fi

check_tools_root() {
  tools_root="$ROOT_DIR/.tools"
  if [ -L "$tools_root" ] || { [ -e "$tools_root" ] && [ ! -d "$tools_root" ]; }; then
    fail ".tools is a symlink or file, not a directory; replace it by hand (bootstrap never follows or replaces it)"
    return
  fi
  if [ -d "$tools_root" ]; then
    ok "Shared tools folder present: $tools_root"
  elif mkdir "$tools_root" 2>/dev/null; then
    ok "Created shared tools folder: $tools_root"
  else
    fail "Could not create $tools_root"
    return
  fi
  git -C "$ROOT_DIR" check-ignore -q .tools/ >/dev/null 2>&1
  case $? in
    0) ok ".tools/ is Git-ignored" ;;
    1) warn ".tools/ is not Git-ignored; add /.tools/ to the workspace .gitignore (bootstrap does not edit it)" ;;
    *) warn "Could not check whether .tools/ is Git-ignored" ;;
  esac
}

if [ "$WORKSPACE_VALID" -eq 1 ]; then
  info "Checking workspace layout"
  check_tools_root
fi

info "Checking operator prerequisites"
need_command git "install Git and configure GitHub SSH access"
need_command pi "install Pi CLI; if using npm, install Node 22 then: npm install -g @earendil-works/pi-coding-agent"
optional_command gh "install GitHub CLI for PR/CI workflow: https://cli.github.com/"

if command -v gh >/dev/null 2>&1; then
  if gh auth status >/dev/null 2>&1; then
    ok "gh authentication looks ready"
  else
    warn "gh is installed but not authenticated; run: gh auth login"
  fi
fi

if [ -d "$APP_PATH" ]; then
  ok "Installed Pivan app found"
else
  warn "Installed Pivan app not found at $APP_PATH"
  warn "Normal operators can install a prebuilt Pivan.app/DMG; source build is only needed with --gui-dev/--install-prod"
fi

if [ "$GUI_DEV" -eq 1 ]; then
  echo ""
  info "Checking GUI contributor/source-build prerequisites"
  need_command node "install Node.js 22, for example with nvm"
  need_command npm "install npm with Node.js"
  need_command cargo "install Rust via rustup"

  if command -v node >/dev/null 2>&1; then
    NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo "0")
    if [ "$NODE_MAJOR" = "22" ]; then
      ok "Node major version is 22"
    else
      warn "Node major version is $NODE_MAJOR; Pivan CI uses Node 22"
    fi
  fi

  if xcode-select -p >/dev/null 2>&1; then
    ok "Xcode command line tools found: $(xcode-select -p)"
  else
    warn "Xcode command line tools missing; run: xcode-select --install"
  fi

  if command -v security >/dev/null 2>&1; then
    IDENTITY=$(security find-identity -v -p codesigning 2>/dev/null | awk -F '"' '/Apple Development/ {print $2; exit}')
    if [ -n "$IDENTITY" ]; then
      ok "Apple Development signing identity found: $IDENTITY"
    else
      warn "No Apple Development signing identity found; production source install can use --no-sign but TCC permissions may be less durable"
    fi
  fi

  echo ""
  info "Checking GUI source clone"
  if [ -d "$GUI_PATH/.git" ]; then
    ok "GUI repo exists"
    GUI_BRANCH=$(git -C "$GUI_PATH" branch --show-current 2>/dev/null || echo "unknown")
    GUI_STATUS=$(git -C "$GUI_PATH" status --short 2>/dev/null | wc -l | tr -d ' ')
    echo "GUI branch: $GUI_BRANCH"
    echo "GUI dirty files: $GUI_STATUS"
  else
    if [ "$DO_CLONE" -eq 1 ]; then
      mkdir -p "$(dirname "$GUI_PATH")"
      git clone "$GUI_REMOTE" "$GUI_PATH" || exit 1
      ok "Cloned GUI repo to $GUI_PATH"
    else
      warn "GUI repo missing. Clone it with: git clone $GUI_REMOTE $GUI_PATH"
    fi
  fi

  if [ -d "$GUI_PATH/.git" ]; then
    if [ -f "$GUI_PATH/package.json" ] && [ -f "$GUI_PATH/package-lock.json" ]; then
      ok "GUI package files found"
    else
      fail "GUI package files missing at $GUI_PATH"
    fi

    if [ "$DO_NPM_CI" -eq 1 ]; then
      info "Installing GUI npm dependencies"
      (cd "$GUI_PATH" && npm ci) || exit 1
      ok "GUI npm dependencies installed"
    elif [ -d "$GUI_PATH/node_modules" ]; then
      ok "GUI node_modules present"
    else
      warn "GUI node_modules missing. Run: cd $GUI_PATH && npm ci"
    fi

    if [ "$DO_INSTALL_PROD" -eq 1 ]; then
      info "Installing Pivan production app from source"
      if [ "$NO_SIGN" -eq 1 ]; then
        (cd "$GUI_PATH" && ./install-prod.sh --no-sign) || exit 1
      elif [ -n "${PIVAN_CODESIGN_IDENTITY:-}" ]; then
        (cd "$GUI_PATH" && PIVAN_CODESIGN_IDENTITY="$PIVAN_CODESIGN_IDENTITY" ./install-prod.sh) || exit 1
      elif [ -n "${IDENTITY:-}" ]; then
        (cd "$GUI_PATH" && PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh) || exit 1
      else
        (cd "$GUI_PATH" && ./install-prod.sh --no-sign) || exit 1
      fi
      ok "Production source install complete"
    fi
  fi
fi

echo ""
info "Next commands"
cat <<EOF
# CLI workflow
cd "$ROOT_DIR"
pi

# Launch installed Pivan app (operator profile)
open "$APP_PATH"   # the app opens its selected workspace; select or clone it on first launch
EOF

if [ "$GUI_DEV" -eq 1 ]; then
  cat <<EOF

# GUI source dev mode (GUI contributor profile)
cd "$GUI_PATH"
PIVAN_WORKSPACE_ROOT="$ROOT_DIR" ./launch-dev.sh

# Build/install production from GUI source
cd "$GUI_PATH"
IDENTITY=\$(security find-identity -v -p codesigning | awk -F '\"' '/Apple Development/ {print \$2; exit}')
if [ -n "\$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="\$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
PIVAN_WORKSPACE_ROOT="$ROOT_DIR" ./launch-prod.sh
EOF
fi

if [ "$FAILED" -ne 0 ]; then
  echo ""
  fail "Bootstrap checks found missing required pieces"
  exit 1
fi

ok "Bootstrap checks complete"
exit 0
