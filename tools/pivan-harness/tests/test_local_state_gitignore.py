"""Scaffold ignores local authority without hiding or rewriting retained evidence."""
from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

SCAFFOLD = Path(__file__).resolve().parents[3] / "src-tauri/workspace-scaffold"
ASSOCIATIONS = ".pivan/task-id-associations.json"
RUNTIME = (
    "artifacts/E0005/T0001/output.pdf",
    ".pivan/artifact-backup/rclone.conf",
    ".pivan/task-successors/ledger.json",
    ".pivan/task-successors/owner.lock",
    ".pivan/task-successors/run-1/context.json",
    ".pivan/task-successors/run-1/request.json",
    ".pivan/task-successors/run-1/completion.json",
    ".pivan/kanban-start-claims/E0005-test--T0001-test",
)
VISIBLE = (
    ASSOCIATIONS,
    ".pivan/other.json",
    ".pivan/artifact-backup-notes/readme.md",
    "artifacts-notes/readme.md",
    "nested/artifacts/output.pdf",
    "nested/.pivan/artifact-backup/rclone.conf",
    ".pivan/task-successors-backup/ledger.json",
    ".pivan/kanban-start-claims-backup/claim",
    "nested/.pivan/task-successors/ledger.json",
    "nested/.pivan/kanban-start-claims/claim",
)


@pytest.mark.parametrize("tracked_associations", [False, True])
def test_scaffold_ignores_only_local_runtime_and_preserves_bytes(
    tmp_path, monkeypatch, tracked_associations,
):
    # Do not inherit the operator's global ignore rules, templates or signing.
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", "/dev/null")

    def git(*args, check=True):
        return subprocess.run(
            ["git", "-C", str(tmp_path), *args],
            capture_output=True, text=True, check=check,
        )

    git("init", "--template=", "--initial-branch=main")
    contents = {path: (path + "\nretained\x00bytes\n").encode() for path in (*RUNTIME, *VISIBLE)}
    for path, data in contents.items():
        destination = tmp_path / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
    if tracked_associations:
        git("add", "--", ASSOCIATIONS)
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "-m", "Retain migration evidence")
    tracked_before = git("ls-files").stdout
    status_before = git("status", "--porcelain", "--untracked-files=all").stdout
    assert all(path in status_before for path in RUNTIME)

    (tmp_path / ".gitignore").write_bytes((SCAFFOLD / ".gitignore").read_bytes())
    # Also protect newly written arbitrary names below both already-existing trees.
    for tree in ("task-successors", "kanban-start-claims"):
        path = f".pivan/{tree}/future/arbitrary evidence.bin"
        destination = tmp_path / path
        destination.parent.mkdir(parents=True)
        contents[path] = b"future retained bytes\x00\xff"
        destination.write_bytes(contents[path])
        result = git("check-ignore", "-v", "--no-index", "--", path)
        assert f"/.pivan/{tree}/\t{path}" in result.stdout

    for path in RUNTIME:
        result = git("check-ignore", "-v", "--no-index", "--", path)
        rule = "/artifacts/" if path.startswith("artifacts/") else f"/.pivan/{path.split('/')[1]}/"
        assert f"{rule}\t{path}" in result.stdout
    for path in VISIBLE:
        result = git("check-ignore", "-v", "--no-index", "--", path, check=False)
        assert result.returncode == 1, result.stdout + result.stderr
        assert not result.stdout

    status = git("status", "--porcelain", "--untracked-files=all").stdout.splitlines()
    expected = {"?? .gitignore", *(f"?? {path}" for path in VISIBLE)}
    if tracked_associations:
        expected.remove(f"?? {ASSOCIATIONS}")
    assert set(status) == expected
    assert git("ls-files").stdout == tracked_before
    assert tracked_before == (ASSOCIATIONS + "\n" if tracked_associations else "")
    assert git("diff", "--exit-code").returncode == 0
    assert {path: (tmp_path / path).read_bytes() for path in contents} == contents
