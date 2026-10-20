"""Copied fixture seeds never share mutable Git files, refs, origins or checkouts."""
from pathlib import Path
import shutil
import subprocess

from fixture_git import copy_repository_seed


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True,
                          text=True, check=True).stdout.strip()


def test_configured_empty_repository_copies_do_not_share_identity_or_refs(tmp_path):
    first, second = tmp_path / "first", tmp_path / "second"
    for root in (first, second):
        root.mkdir()
        assert copy_repository_seed(root, name="Seed fixture", email="seed@example.invalid", synchronous=True)
    assert (first / ".git/config").stat().st_ino != (second / ".git/config").stat().st_ino
    git(first, "config", "user.name", "Changed only first")
    (first / "file").write_text("only first\n")
    git(first, "add", "file")
    git(first, "commit", "-qm", "first only")
    assert git(second, "config", "user.name") == "Seed fixture"
    assert git(second, "symbolic-ref", "HEAD") == "refs/heads/main"
    assert not (second / ".git/refs/heads/main").exists()
    assert git(second, "config", "maintenance.autoDetach") == "false"
    assert not (second / ".git/objects/info/alternates").exists()


def test_seed_copies_have_independent_objects_origins_and_worktrees(tmp_path, repository_seed):
    primary_seed, remote_seed = repository_seed
    seed_refs = git(primary_seed, "show-ref")
    seed_remote_refs = git(remote_seed, "show-ref")
    copies = []
    for name in ("first", "second"):
        root = tmp_path / name
        root.mkdir()
        primary, remote, checkout = root / "primary", root / "remote.git", root / "checkout"
        shutil.copytree(primary_seed, primary)
        shutil.copytree(remote_seed, remote)
        git(primary, "remote", "set-url", "origin", str(remote))
        git(primary, "worktree", "add", str(checkout), "t0001-feature")
        copies.append((primary, remote, checkout))
    first, first_remote, checkout = copies[0]
    second, second_remote, second_checkout = copies[1]
    assert Path(git(checkout, "rev-parse", "--git-common-dir")).resolve() == (first / ".git").resolve()
    assert git(first, "remote", "get-url", "origin") != git(second, "remote", "get-url", "origin")
    object_file = next(p for p in (primary_seed / ".git/objects").glob("??/*") if p.is_file())
    relative = object_file.relative_to(primary_seed)
    assert len({p.stat().st_ino for p in (object_file, first / relative, second / relative)}) == 3
    assert not (first / ".git/objects/info/alternates").exists()
    (checkout / "source.txt").write_text("only first copy changes\n")
    git(checkout, "commit", "-am", "independent mutation")
    git(checkout, "push", "origin", "t0001-feature")
    assert (second_checkout / "source.txt").read_text() == "delivered feature\n"
    assert git(second, "show-ref") == git(primary_seed, "show-ref") == seed_refs
    assert git(second_remote, "show-ref") == git(remote_seed, "show-ref") == seed_remote_refs
    assert git(first_remote, "rev-parse", "t0001-feature") != git(second_remote, "rev-parse", "t0001-feature")
