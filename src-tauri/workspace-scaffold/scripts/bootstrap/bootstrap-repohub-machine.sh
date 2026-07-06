#!/bin/bash
# Bootstrap/check a RepoHub workstation.
# Default profile is for normal operators who use an installed RepoHub GUI app
# while developing other repos. RepoHub GUI source/build checks are opt-in.
# Bash 3.2 compatible.
set -u

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd -P)
GUI_REMOTE="${REPOHUB_GUI_REMOTE:-git@github.com:spletnik/repohub-gui.git}"
GUI_PATH="${REPOHUB_GUI_PATH:-$ROOT_DIR/repos/repohub-gui}"
APP_PATH="${REPOHUB_PROD_APP_PATH:-$HOME/Applications/RepoHub GUI.app}"
GUI_DEV=0
DO_CLONE=0
DO_NPM_CI=0
DO_INSTALL_PROD=0
NO_SIGN=0
FAILED=0

usage() {
  cat <<'USAGE'
Usage: scripts/bootstrap/bootstrap-repohub-machine.sh [options]

Default: operator profile (lightweight)
  - checks the km-repo-tasks harness workspace
  - checks Git, pi, optional gh, and the installed RepoHub GUI.app path
  - does NOT require the repohub-gui source repo, Node/npm, Rust/Cargo, Tauri,
    or Xcode build tooling

GUI contributor/source-build profile is opt-in.

Options:
  --gui-dev             Also check RepoHub GUI source/build prerequisites
  --clone-gui           Clone repohub-gui into repos/repohub-gui if missing (implies --gui-dev)
  --install-gui-deps    Run npm ci in the GUI repo (implies --gui-dev)
  --install-prod        Build/install production app from GUI source (implies --gui-dev)
  --no-sign             With --install-prod, skip codesigning
  --app-path PATH       Installed RepoHub GUI.app path (default: ~/Applications/RepoHub GUI.app)
  --gui-path PATH       Override GUI source clone path
  --gui-remote URL      Override GUI remote URL
  -h, --help            Show this help

Environment:
  REPOHUB_PROD_APP_PATH         Same as --app-path
  REPOHUB_GUI_PATH              Same as --gui-path
  REPOHUB_GUI_REMOTE            Same as --gui-remote
  REPOHUB_CODESIGN_IDENTITY     Passed through to repohub-gui/install-prod.sh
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
      APP_PATH="$2"
      shift
      ;;
    --gui-path)
      if [ $# -lt 2 ]; then echo "--gui-path requires a value" >&2; exit 2; fi
      GUI_PATH="$2"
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

info "RepoHub bootstrap"
echo "Harness root:       $ROOT_DIR"
echo "Installed GUI app:  $APP_PATH"
echo "GUI source path:    $GUI_PATH"
echo "Profile:            $(if [ "$GUI_DEV" -eq 1 ]; then echo "GUI contributor/source-build"; else echo "operator"; fi)"
echo ""

if [ ! -d "$ROOT_DIR/epics" ] || [ ! -f "$ROOT_DIR/AGENTS.md" ] || [ ! -f "$ROOT_DIR/README.md" ]; then
  fail "This script must run from a km-repo-tasks checkout with epics/, AGENTS.md, and README.md"
fi

info "Checking operator prerequisites"
need_command git "install Git and configure GitHub SSH or HTTPS/GitHub CLI access"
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
  ok "Installed RepoHub GUI app found"
else
  warn "Installed RepoHub GUI app not found at $APP_PATH"
  warn "Normal operators can install a prebuilt RepoHub GUI.app/DMG; source build is only needed with --gui-dev/--install-prod"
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
      warn "Node major version is $NODE_MAJOR; RepoHub GUI CI uses Node 22"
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
      info "Installing RepoHub GUI production app from source"
      if [ "$NO_SIGN" -eq 1 ]; then
        (cd "$GUI_PATH" && ./install-prod.sh --no-sign) || exit 1
      elif [ -n "${REPOHUB_CODESIGN_IDENTITY:-}" ]; then
        (cd "$GUI_PATH" && REPOHUB_CODESIGN_IDENTITY="$REPOHUB_CODESIGN_IDENTITY" ./install-prod.sh) || exit 1
      elif [ -n "${IDENTITY:-}" ]; then
        (cd "$GUI_PATH" && REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh) || exit 1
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

# Launch installed RepoHub GUI app (operator profile)
KM_REPO_TASKS_ROOT="$ROOT_DIR" open -n "$APP_PATH"
EOF

if [ "$GUI_DEV" -eq 1 ]; then
  cat <<EOF

# GUI source dev mode (GUI contributor profile)
cd "$GUI_PATH"
KM_REPO_TASKS_ROOT="$ROOT_DIR" ./launch-dev.sh

# Build/install production from GUI source
cd "$GUI_PATH"
IDENTITY=\$(security find-identity -v -p codesigning | awk -F '\"' '/Apple Development/ {print \$2; exit}')
if [ -n "\$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="\$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
KM_REPO_TASKS_ROOT="$ROOT_DIR" ./launch-prod.sh
EOF
fi

if [ "$FAILED" -ne 0 ]; then
  echo ""
  fail "Bootstrap checks found missing required pieces"
  exit 1
fi

ok "Bootstrap checks complete"
exit 0
