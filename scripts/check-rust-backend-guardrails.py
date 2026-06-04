#!/usr/bin/env python3
"""RepoHub GUI Rust backend guardrails.

Clippy handles generic Rust lints. This script enforces repo-specific rules that
are either production-only or architecture-shaped enough that a custom Clippy lint
would be overkill.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TAURI_SRC = ROOT / "src-tauri" / "src"
BUILD_RS = ROOT / "src-tauri" / "build.rs"

PRODUCTION_FORBIDDEN = re.compile(
    r"(?P<pattern>\.(?:unwrap|expect)\s*\(|\b(?:panic|dbg|todo|unimplemented)!\s*\()"
)
OPS_IMPORT = re.compile(r"^\s*use\s+crate::(?P<module>[A-Za-z0-9_]+_ops)\b")


def brace_delta(line: str) -> int:
    """Best-effort brace counter for skipping #[cfg(test)] modules."""
    return line.count("{") - line.count("}")


def production_lines(path: Path) -> list[tuple[int, str]]:
    """Return lines outside #[cfg(test)] modules/functions."""
    lines = path.read_text().splitlines()
    result: list[tuple[int, str]] = []
    pending_test_attr = False
    test_depth: int | None = None

    for number, line in enumerate(lines, start=1):
        stripped = line.strip()

        if test_depth is not None:
            test_depth += brace_delta(line)
            if test_depth <= 0:
                test_depth = None
            continue

        if stripped == "#[cfg(test)]" or stripped.startswith("#[cfg(test,"):
            pending_test_attr = True
            continue

        if pending_test_attr:
            if "{" in line:
                depth = brace_delta(line)
                if depth > 0:
                    test_depth = depth
                pending_test_attr = False
                continue
            if stripped and not stripped.startswith("#"):
                pending_test_attr = False

        result.append((number, line))

    return result


def check_forbidden_production_patterns(paths: list[Path]) -> list[str]:
    violations: list[str] = []
    for path in paths:
        for number, line in production_lines(path):
            match = PRODUCTION_FORBIDDEN.search(line)
            if match:
                rel = path.relative_to(ROOT)
                violations.append(
                    f"{rel}:{number}: forbidden production Rust pattern `{match.group('pattern').strip()}`"
                )
    return violations


def check_ops_boundaries() -> list[str]:
    violations: list[str] = []
    for path in sorted(TAURI_SRC.glob("*_ops.rs")):
        for number, line in enumerate(path.read_text().splitlines(), start=1):
            match = OPS_IMPORT.search(line)
            if not match:
                continue
            module = match.group("module")
            if module == "workspace_ops":
                continue
            rel = path.relative_to(ROOT)
            violations.append(
                f"{rel}:{number}: cross-domain ops import `{module}` is not allowed"
            )
    return violations


def main() -> int:
    rust_paths = sorted(TAURI_SRC.glob("*.rs")) + [BUILD_RS]
    violations = []
    violations.extend(check_forbidden_production_patterns(rust_paths))
    violations.extend(check_ops_boundaries())

    if violations:
        print("Rust backend guardrail violations:", file=sys.stderr)
        for violation in violations:
            print(f"  - {violation}", file=sys.stderr)
        return 1

    print("Rust backend guardrails passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
