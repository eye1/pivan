"""Disposable retention seeds must be quiescent before independent byte copies."""
import shutil
import subprocess


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True,
                          capture_output=True, text=True).stdout.strip()


def snapshot(root):
    return {path.relative_to(root): path.read_bytes()
            for path in root.rglob("*") if path.is_file()}


def test_all_retention_seeds_keep_real_maintenance_synchronous(workspace_seed, repository_seed, tmp_path):
    for index, root in enumerate((workspace_seed, *repository_seed)):
        for option in ("gc.autoDetach", "maintenance.autoDetach"):
            assert git(root, "config", "--local", "--get", option) == "false"
        # Actual automatic maintenance remains supported, not mocked or disabled.
        # Only copies mutate, never the session seed itself.
        copied = tmp_path / f"copy-{index}"
        shutil.copytree(root, copied)
        git(copied, "maintenance", "run", "--auto")
        objects = copied / ("objects" if root.name.endswith(".git") else ".git/objects")
        assert not (objects / "maintenance.lock").exists()


def test_copied_seed_mutation_cannot_change_seed_or_sibling(workspace_seed, tmp_path):
    before = snapshot(workspace_seed)
    first, sibling = tmp_path / "first", tmp_path / "sibling"
    shutil.copytree(workspace_seed, first)
    shutil.copytree(workspace_seed, sibling)
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        assert git(first, "config", "--local", "--get", option) == "false"
    for path in (workspace_seed / ".git/objects").rglob("*"):
        if path.is_file():
            relative = path.relative_to(workspace_seed)
            assert not path.samefile(first / relative)
            assert not path.samefile(sibling / relative)
    (first / "new-input.md").write_text("one independent fixture mutation\n")
    git(first, "add", ".")
    git(first, "commit", "-m", "independent copy")
    git(first, "maintenance", "run", "--auto")
    assert snapshot(workspace_seed) == before
    assert snapshot(sibling) == before
    assert git(first, "rev-parse", "HEAD") != git(workspace_seed, "rev-parse", "HEAD")
