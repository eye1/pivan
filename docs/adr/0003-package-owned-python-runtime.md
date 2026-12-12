# 0003. The harness runs on the package-owned Python runtime

## Context

Harness helpers must behave the same on every machine, whatever interpreter, `PYTHONPATH` or user startup hooks the caller has. An ambient `python3` can mask or break the packaged runtime.

## Decision

- The installed harness has one interpreter path. There is deliberately no environment override and no ambient-interpreter fallback.
- Pi children get a session-local `python3` shim that points at the managed runtime and exposes none of the managed environment's other tools.
- The shim is loaded through `BASH_ENV`. Repeated loads leave activation, deactivation and deliberate `PATH` overrides alone and restore the Python adapter only when shell startup removed it. The [shell startup contract](../tool-boundary-guard.md#actual-execution-binding) preserves caller overrides and unsets on a nested load of the same context file, while each top-level Pi Bash call loads current routing facts. `/bin/sh` does not load `BASH_ENV`, so forwarding must not load the context recursively.
- A portable source or test caller may explicitly keep its own source interpreter.
- A readiness probe runs with `-I` so caller `PYTHONPATH` and user startup hooks are not imported. Only the probe is isolated; the real child keeps its requested environment.
- External substitutes for Pi in tests use the interpreter that prepared them, because source and CI hosts may have no installed Pivan runtime.
- `scripts/python_runtime.sh` selects only an explicitly configured managed runtime or a supported contributor Python, and stays POSIX shell compatible with macOS Bash 3.2.

## Consequences

- Python resolution never depends on the operator's `PATH`.
- Anything that needs another interpreter must say so explicitly.

## Code location

- `src-tauri/src/harness_runtime.rs` — `INSTALLED_HARNESS_PYTHON`
- `src-tauri/src/managed_python.rs` — module, `owned_script`, `content`
- `scripts/python_runtime.sh` — `pivan_select_python`
- `src-tauri/test-fixtures/pi_error_rpc_driver.py`
