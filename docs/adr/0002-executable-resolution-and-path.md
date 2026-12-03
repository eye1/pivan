# 0002. Executable lookup and PATH augmentation

## Context

A macOS app started from Finder or launchd inherits a minimal `PATH` (`/usr/bin:/bin:/usr/sbin:/sbin`). Tools the operator installed in a terminal (`pi`, `gh`, Homebrew, npm and nvm binaries) then look missing although `which pi` works in a shell. Evaluating the operator's login shell fixes that, but it runs profile code, which must not happen merely to connect a workspace.

## Decision

- `exec_env` is the one place that resolves executables and builds `PATH` values.
- Two `PATH` builders exist on purpose:
  - **Prompt-safe startup PATH** for automatic startup and readiness probes. It keeps the inherited environment plus known install directories and never runs the login shell.
  - **Augmented PATH** for explicit operator or runtime actions. It also merges the login-shell `PATH`, queried non-interactively (`-lc`) with stdin disabled and a hard timeout. That query is the only place profile code is evaluated.
- Known directories are existing ones only, ordered user and nvm locations before system Homebrew so a user-scoped install wins. They cover the common cases when the login-shell query returns nothing.
- A runnable candidate is any regular file; the executable bit is not required, because some installs and test fixtures lack it.
- A command is displayed as the operator would type it and spawned by its resolved absolute path with the prompt-safe `PATH`.
- Python is the exception: the readiness check bypasses discovery so a `PATH` Python cannot repair or mask the package-owned runtime ([ADR 0003](0003-package-owned-python-runtime.md)).

## Consequences

- Automatic checks never block on, or run, a slow or hanging shell profile.
- A tool installed only through profile code can appear missing to automatic checks and found for explicit actions.
- New automatic probes use the prompt-safe builder. Use an absolute system path for fixed OS tools; build scripts resolve tools using the build host's environment.
- The [backend guardrail](../backend-architecture.md#enforcement-and-validation) rejects non-absolute string literals passed directly to `Command::new`.

## Code location

- `src-tauri/src/exec_env.rs` — `resolve_executable`, `augmented_path`, `startup_safe_augmented_path`, `login_shell_path`, `merge_paths`, `is_executable_file`
- `src-tauri/src/prerequisite_ops.rs` — `command_text`, `run`
