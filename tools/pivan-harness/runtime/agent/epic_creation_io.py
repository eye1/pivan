import os
import shutil
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from epic_creation_rules import EpicError, normalize_body


@dataclass
class CommandResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run(workspace: Path, args: list[str], *, check: bool = True) -> CommandResult:
    proc = subprocess.run(args, cwd=workspace, text=True, capture_output=True, check=False, timeout=120)
    result = CommandResult(args=args, returncode=proc.returncode, stdout=proc.stdout, stderr=proc.stderr)
    if check and proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()
        raise EpicError(f"command failed ({proc.returncode}): {' '.join(args)}\n{detail}")
    return result


def read_body_file(path_text: str, label: str) -> str:
    path = Path(path_text).expanduser()
    if not path.is_absolute():
        path = (Path.cwd() / path).resolve()
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise EpicError(f"{label} file must be valid UTF-8: {path}") from exc
    except OSError as exc:
        raise EpicError(f"could not read {label} file: {path}: {exc}") from exc
    return normalize_body(text, label, path)


def created_date() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def remove_epic(epic_dir: Path | None) -> None:
    if epic_dir and epic_dir.exists():
        shutil.rmtree(epic_dir, ignore_errors=True)


def workspace_root() -> Path:
    return Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()


def redirected_git_key() -> str | None:
    return next((key for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE") if os.environ.get(key)), None)
