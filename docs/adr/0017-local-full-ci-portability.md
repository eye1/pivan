# 0017. Local full CI runs on macOS Bash 3.2 and a probed toolchain

Related guide: [development testing](../development-testing.md).

## Context

Contributors run `scripts/local-full-ci.sh` on stock macOS, where `/bin/bash` is 3.2, and with Homebrew-first `PATH`s and Cargo config that can silently swap the compiler.

## Decision

- The script stays compatible with Bash 3.2 (for example prefix expansion `${!PIVAN_SOURCE_@}` covers default, indexed and future source routing).
- It is change-aware: it classifies the task delta and runs only the stages that apply.
- The toolchain is resolved once and that same child environment is used for probes and `udeps`. Explicit compiler selection defeats a Homebrew-first `PATH` and Cargo compiler overrides without changing the stable stages or the caller's shell.
- A version-only `udeps` probe cannot detect a stable compiler selected by a wrapper, so the script compiles a dependency-free crate offline with the nightly flag `udeps` uses. Configured compiler-cache wrappers are kept; incompatible wrappers or configuration fail there rather than after the project test suite.
- Only the selected final stages acquire the nightly and `udeps` requirements, and those checks run before `npm ci`, the frontend and harness suites or the project Rust build.

## Consequences

- New script code must run on Bash 3.2.

## Code location

- `scripts/local-full-ci.sh` — `run_udeps_toolchain`
- `scripts/python_runtime.sh`
