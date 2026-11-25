"""Connected public-CLI fixtures: exact local/remote Git effects, no service mocks."""
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from fixture_git import copy_repository_layout

PACKAGE = Path(__file__).resolve().parents[2]


def git(root, *args, check=True):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=check)
    return result.stdout.strip()


def initialize_repository(directory):
    root, remote = directory / "selected workspace", directory / "origin.git"
    root.mkdir()
    git(root, "init", "-b", "main")
    git(root, "init", "--bare", str(remote))
    git(remote, "symbolic-ref", "HEAD", "refs/heads/main")
    git(root, "config", "user.email", "fixture@example.invalid")
    git(root, "config", "user.name", "Fixture")
    (root / "epics/E0005-example/content").mkdir(parents=True)
    for name, content in {"AGENTS.md": "# Rules\n", "README.md": "# Index\n", ".gitignore": ".pivan-state-log/\nartifacts/\n",
                          "epics/E0005-example/content/reference.md": "original\n",
                          "epics/E0005-example/content/.gitkeep": "", "unrelated.md": "base\n"}.items():
        (root / name).write_text(content)
    git(root, "add", ".")
    git(root, "commit", "-m", "initial")
    git(root, "remote", "add", "origin", str(remote))
    git(root, "push", "-u", "origin", "main")
    return root, remote


@pytest.fixture
def repository(tmp_path):
    if not copy_repository_layout(tmp_path, key="workspace-operational-publish", build=initialize_repository):
        return initialize_repository(tmp_path)
    root, remote = tmp_path / "selected workspace", tmp_path / "origin.git"
    # Only the initial committed history is reused. Every tested publication
    # still operates on separate local and bare repositories via the normal CLI.
    git(root, "remote", "set-url", "origin", str(remote))
    return root, remote


def invoke(root, *args, package=PACKAGE, env=None):
    environment = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and not k.startswith("PIVAN_")}
    environment.update(env or {})
    result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(root),
                             "workspace-publish", *args], env=environment, capture_output=True, text=True)
    assert result.stdout, (result.returncode, result.stderr)
    return result, json.loads(result.stdout)


REF = "epics/E0005-example/content/reference.md"
KEEP = "epics/E0005-example/content/.gitkeep"


@pytest.mark.parametrize("copied", [False, True])
def test_selected_publication_preserves_staging_and_bytes_and_noop(repository, tmp_path, copied):
    root, remote = repository
    package = PACKAGE
    if copied:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    (root / REF).write_text("partially staged\n")
    git(root, "add", "--", REF)
    (root / REF).write_text("approved whole working file\n")
    (root / KEEP).unlink()
    (root / "unrelated.md").write_text("foreign staged\n")
    git(root, "add", "unrelated.md")
    (root / "unrelated.md").write_text("foreign unstaged\n")
    (root / "untracked.md").write_text("foreign new\n")
    before = git(root, "ls-files", "--stage", "--", "unrelated.md")
    result, data = invoke(root, "--message", "Approved maintenance", "--path", REF, "--path", KEEP, package=package)
    assert result.returncode == 0, data
    assert data["state"] == "published" and data["localCreated"] and data["indexReconciled"]
    commit = data["commit"]
    assert git(remote, "rev-parse", "refs/heads/main").decode() == commit
    assert git(remote, "show", f"{commit}:{REF}") == b"approved whole working file"
    assert set(git(root, "diff-tree", "--no-commit-id", "--name-only", "-r", commit).decode().splitlines()) == {REF, KEEP}
    assert git(root, "ls-files", "--stage", "--", "unrelated.md") == before
    assert (root / "unrelated.md").read_text() == "foreign unstaged\n"
    assert (root / "untracked.md").read_text() == "foreign new\n"
    assert data["operationIds"]
    again, noop = invoke(root, "--message", "Repeat", "--path", REF, "--path", KEEP, package=package)
    assert again.returncode == 0 and noop["state"] == "no-op", noop
    assert noop["pathProvenance"] == [
        {"path": path, "commit": commit, "subject": "Approved maintenance", "remoteConfirmed": True}
        for path in (REF, KEEP)
    ]
    assert git(root, "rev-parse", "HEAD").decode() == commit
    observed, observation = invoke(root, "--observe", commit, package=package)
    assert observed.returncode == 0 and observation["state"] == "published"


def test_rejected_push_observe_and_exact_resume_without_duplicate(repository):
    root, remote = repository
    hook = remote / "hooks/pre-receive"
    hook.write_text("#!/bin/sh\necho fixture-rejection >&2\nexit 1\n")
    hook.chmod(0o700)
    parent = git(root, "rev-parse", "HEAD")
    (root / REF).write_text("approved\n")
    result, pending = invoke(root, "--message", "Approved", "--path", REF)
    assert result.returncode == 3 and pending["state"] == "pending", pending
    assert "fixture-rejection" in pending["failure"]
    commit = pending["commit"]
    assert git(root, "rev-parse", "HEAD").decode() == commit
    assert git(remote, "rev-parse", "refs/heads/main") == parent
    _, observation = invoke(root, "--observe", commit)
    assert observation["state"] == "pending" and not observation["pushAttempted"]
    _, duplicate = invoke(root, "--message", "Do not duplicate", "--path", REF)
    assert duplicate["state"] == "refused" and git(root, "rev-parse", "HEAD").decode() == commit
    hook.unlink()
    resumed, recovery = invoke(root, "--resume", commit, "--path", REF)
    assert resumed.returncode == 0 and recovery["state"] == "published", recovery
    assert not recovery["localCreated"]
    assert git(root, "rev-list", "--count", f"{parent.decode()}..HEAD") == b"1"
    assert git(remote, "rev-parse", "refs/heads/main").decode() == commit


def test_supplied_package_publishes_exact_files_with_modes_and_isolation(repository):
    """T1767: an installed-as-supplied skill (Markdown, script, dependency metadata) is publishable."""
    root, remote = repository
    package = ".agents/skills/supplied-skill"
    files = {f"{package}/SKILL.md": "---\nname: supplied-skill\n---\n",
             f"{package}/scripts/tool.py": "#!/usr/bin/env python3\nprint('supplied')\n",
             f"{package}/scripts/requirements.txt": "example==1.0\n"}
    for name, content in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(content)
    script = f"{package}/scripts/tool.py"
    (root / script).chmod(0o755)
    (root / f"{package}/LICENSE").write_text("not selected\n")
    (root / "unrelated.md").write_text("foreign staged\n")
    git(root, "add", "unrelated.md")
    before = git(root, "ls-files", "--stage", "--", "unrelated.md")
    arguments = [value for name in files for value in ("--path", name)]
    result, data = invoke(root, "--message", "Install supplied skill", *arguments)
    assert result.returncode == 0 and data["state"] == "published", data
    commit = data["commit"]
    assert git(remote, "rev-parse", "refs/heads/main").decode() == commit
    tree = git(remote, "ls-tree", "-r", commit, "--", package).decode().splitlines()
    assert {row.split("\t")[1]: row.split()[0] for row in tree} == {
        name: "100755" if name == script else "100644" for name in files}
    assert git(remote, "show", f"{commit}:{script}").decode() == files[script].strip()
    # Unselected package bytes and foreign staging stay local and untouched.
    assert git(root, "status", "--porcelain", "--", f"{package}/LICENSE").decode().startswith("??")
    assert git(root, "ls-files", "--stage", "--", "unrelated.md") == before


@pytest.mark.parametrize("name", ["-leading.md", ":(glob)*.md", "space ü.md"])
def test_literal_odd_paths(repository, name):
    root, remote = repository
    (root / name).write_text("approved\n")
    result, data = invoke(root, "--message", "Literal", "--path=" + name)
    assert result.returncode == 0, data
    assert git(remote, "show", f"main:{name}") == b"approved"


def test_noop_reports_each_path_history_without_effects(repository):
    root, remote = repository
    literal = ":(glob)*.md"
    (root / REF).write_text("first\n")
    git(root, "add", "--", REF)
    git(root, "commit", "-m", "first change")
    first = git(root, "rev-parse", "HEAD").decode()
    (root / literal).write_text("literal\n")
    git(root, "--literal-pathspecs", "add", "--", literal)
    git(root, "commit", "-m", "literal change")
    second = git(root, "rev-parse", "HEAD").decode()
    (root / "unrelated.md").write_text("later\n")
    git(root, "add", "unrelated.md")
    git(root, "commit", "-m", "unrelated head")
    git(root, "push", "origin", "main")
    (root / "unrelated.md").write_text("foreign staged\n")
    git(root, "add", "unrelated.md")
    (root / "unrelated.md").write_text("foreign working\n")
    index = (root / ".git/index").read_bytes()
    head = git(root, "rev-parse", "HEAD")
    before = (root / REF).read_bytes(), (root / literal).read_bytes(), (root / "unrelated.md").read_bytes()
    paths = [REF, literal, "never-existed.md"]
    arguments = [value for path in paths for value in ("--path=" + path,)]
    for _ in range(2):
        result, data = invoke(root, "--message", "No change", *arguments)
        assert result.returncode == 0 and data["state"] == "no-op", data
        assert data["commit"] is None and not any(data[key] for key in ("localCreated", "pushAttempted", "indexReconciled"))
        assert data["pathProvenance"] == [
            {"path": REF, "commit": first, "subject": "first change", "remoteConfirmed": True},
            {"path": literal, "commit": second, "subject": "literal change", "remoteConfirmed": True},
            {"path": "never-existed.md", "commit": None, "subject": None, "remoteConfirmed": None},
        ]
        for text in (REF, literal, first, second, "first change", "literal change", "confirmed on origin/main", "history unavailable"):
            assert text in data["nextAction"]
        assert git(root, "rev-parse", "HEAD") == head == git(remote, "rev-parse", "refs/heads/main")
        assert (root / ".git/index").read_bytes() == index
        assert ((root / REF).read_bytes(), (root / literal).read_bytes(), (root / "unrelated.md").read_bytes()) == before


@pytest.mark.parametrize("kind", ["ahead", "merge", "wrong", "detached", "busy-index", "busy-native", "symlink", "nested", "ignored", "hidden", "rename"])
def test_unsafe_states_refuse_without_commit(repository, kind):
    root, remote = repository
    path = REF
    owner = None
    if kind == "ahead":
        (root / "unrelated.md").write_text("unpublished ancestor\n")
        git(root, "add", ".")
        git(root, "commit", "-m", "unrelated")
    elif kind == "merge":
        (root / ".git/MERGE_HEAD").write_bytes(git(root, "rev-parse", "HEAD") + b"\n")
    elif kind == "wrong":
        git(root, "checkout", "-b", "feature")
    elif kind == "detached":
        git(root, "checkout", "--detach")
    elif kind == "busy-index":
        (root / ".git/index.lock").write_text("foreign")
    elif kind == "busy-native":
        owner = (root / ".git/pivan-creation-mutation.lock").open("w")
        fcntl.flock(owner, fcntl.LOCK_EX | fcntl.LOCK_NB)
    elif kind == "symlink":
        (root / "alias").symlink_to(root / "epics", target_is_directory=True)
        path = "alias/E0005-example/content/reference.md"
    elif kind == "nested":
        (root / "nested").mkdir()
        git(root / "nested", "init")
        (root / "nested/file.md").write_text("other repository\n")
        path = "nested/file.md"
    elif kind == "ignored":
        (root / "artifacts").mkdir()
        (root / "artifacts/file.md").write_text("local-only\n")
        path = "artifacts/file.md"
    elif kind == "hidden":
        git(root, "update-index", "--assume-unchanged", REF)
    elif kind == "rename":
        git(root, "mv", REF, "renamed.md")
        path = "renamed.md"
    before = git(root, "rev-parse", "HEAD")
    if kind != "rename":
        (root / REF).write_text("approved edit\n")
    try:
        result, data = invoke(root, "--message", "Approved", "--path", path)
        assert result.returncode == 3 and data["state"] == "refused", data
        assert git(root, "rev-parse", "HEAD") == before
        if kind == "busy-index":
            assert (root / ".git/index.lock").read_text() == "foreign"
    finally:
        if owner:
            owner.close()


def test_precommit_failure_preserves_real_index(repository):
    root, _ = repository
    hook = root / ".git/hooks/pre-commit"
    hook.write_text("#!/bin/sh\necho precommit-rejected >&2\nexit 1\n")
    hook.chmod(0o700)
    (root / REF).write_text("approved\n")
    before = (root / ".git/index").read_bytes()
    head = git(root, "rev-parse", "HEAD")
    _, data = invoke(root, "--message", "Approved", "--path", REF)
    assert data["state"] == "refused" and "precommit-rejected" in data["failure"], data
    assert git(root, "rev-parse", "HEAD") == head
    assert (root / ".git/index").read_bytes() == before
    assert not (root / ".git/index.lock").exists()
