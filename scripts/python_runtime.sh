# Shared source-helper selection. POSIX shell / macOS Bash 3.2 compatible.
# Select only an explicitly configured managed runtime, or supported contributor Python.
pivan_select_python() {
  PYTHON=python3
  PYTHON_REQUIREMENT="python3 in PATH must be Python 3.9 or newer; select a supported contributor environment"
  if [ "${PIVAN_HARNESS_PYTHON+x}" = x ]; then
    PYTHON=$PIVAN_HARNESS_PYTHON
    PYTHON_REQUIREMENT="PIVAN_HARNESS_PYTHON must select usable Python 3.12.x; repair/reinstall Install Pivan.pkg (canonical runtime /Library/Pivan/python/bin/python3) or correct the explicit executable path: $PYTHON"
    case "$PYTHON" in
      /*) ;;
      *) printf 'ERROR: %s (absolute executable path required)\n' "$PYTHON_REQUIREMENT" >&2; return 1 ;;
    esac
    if [ ! -f "$PYTHON" ] || [ ! -x "$PYTHON" ]; then
      printf 'ERROR: %s\n' "$PYTHON_REQUIREMENT" >&2
      return 1
    fi
  fi
  # A readiness probe must not import caller PYTHONPATH/user startup hooks.
  # Isolate only this probe; the actual child keeps its requested environment.
  if ! PYTHON_VERSION=$("$PYTHON" -I -B -c 'import sys; print(".".join(map(str, sys.version_info[:3]))); sys.exit(sys.version_info < (3, 9))' 2>/dev/null); then
    printf 'ERROR: %s (reported version: %s)\n' "$PYTHON_REQUIREMENT" "${PYTHON_VERSION:-unavailable}" >&2
    return 1
  fi
  if [ "${PIVAN_HARNESS_PYTHON+x}" = x ]; then
    case "$PYTHON_VERSION" in
      3.12.*) ;;
      *) printf 'ERROR: %s (reported version: %s)\n' "$PYTHON_REQUIREMENT" "$PYTHON_VERSION" >&2; return 1 ;;
    esac
  fi
}

# Subshell keeps selector variables private and preserves the child exit status.
pivan_python() (
  pivan_select_python || exit $?
  exec "$PYTHON" "$@"
)
