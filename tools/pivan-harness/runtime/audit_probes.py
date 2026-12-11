from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from audit_rules import checklist_status


@dataclass
class CommandResult:
    code: int
    stdout: str = ""
    stderr: str = ""


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 10, env: dict[str, str] | None = None) -> CommandResult:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
        return CommandResult(proc.returncode, proc.stdout.strip(), proc.stderr.strip())
    except (OSError, subprocess.TimeoutExpired) as exc:
        return CommandResult(127, "", str(exc))


def lsof_output(args: list[str], fallback: str) -> tuple[str, str | None]:
    if not shutil.which("lsof"):
        return "", "lsof not available"
    res = run(["lsof", "-nP", *args], timeout=15)
    if res.code not in (0, 1) or (res.code == 1 and res.stderr and not res.stdout):
        return "", res.stderr or fallback
    return res.stdout, None


def read_status(checklist: Path) -> str:
    try:
        return checklist_status(checklist.read_text())
    except OSError:
        return "unknown"
