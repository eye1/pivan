from hashlib import sha256
import os
from pathlib import Path

import pytest

from harness_kit import HARNESS_ROOT, build_task, build_workspace, cli, git, init_repository
from task_scratch import task_scratch_path
from task_scratch_import import import_input_images


@pytest.fixture
def image_workspace(tmp_path):
    root = tmp_path.resolve() / "workspace with spaces"
    epic = build_workspace(root, "E0005-fixture")
    task = build_task(epic / "T0001-import")
    init_repository(root)
    (root / ".gitignore").write_text("/scratch.noindex/\n")
    source = tmp_path.resolve() / "Screenshot [from clipboard].PNG"
    source.write_bytes(b"first image fixture")
    return root, task, source


def import_images(root, task, *images):
    return list(import_input_images(str(task), [str(path) for path in images], str(root)))


def test_busy_import_allocates_nothing(image_workspace, monkeypatch):
    import git_mutation_lock as locks
    from harness_kit import FakeClock, held_writer
    root, task, source = image_workspace
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    with held_writer(task), pytest.raises(locks.WriterBusy) as busy:
        import_images(root, task, source)
    assert (busy.value.resource, clock.now) == (locks.TASK, 5)
    assert not task_scratch_path(task).exists()


def test_public_import_reports_resolving_links_and_preserves_partial_success(image_workspace):
    root, task, source = image_workspace
    result = cli(HARNESS_ROOT / "cli.py", "--workspace", root, "task-scratch", "import-input-images", task,
                 "--image", source, "--image", source.with_name("missing.png"), "--json")
    assert result.returncode == 1
    assert len(result.json) == 1
    row = result.json[0]
    dest = Path(row["destination"])
    assert dest.parent == task_scratch_path(task, category="evidence") / "input-images"
    assert (task / row["link"]).resolve(strict=True) == dest
    assert dest.read_bytes() == source.read_bytes()
    assert row == {"source": str(source), "destination": str(dest), "link": row["link"],
                   "size": len(source.read_bytes()), "sha256": sha256(source.read_bytes()).hexdigest()}
    assert not list(dest.parent.glob("image-2*"))


def test_collision_reuses_identical_bytes_or_chooses_a_fresh_name(image_workspace):
    root, task, source = image_workspace
    first, = import_images(root, task, source)
    dest = Path(first["destination"])
    inode = dest.stat().st_ino
    assert import_images(root, task, source) == [first]
    assert dest.stat().st_ino == inode
    source.write_bytes(b"new image fixture")
    second, = import_images(root, task, source)
    assert second["destination"] != first["destination"]
    assert Path(second["destination"]).read_bytes() == source.read_bytes()
    assert dest.read_bytes() == b"first image fixture"
    assert import_images(root, task, source) == [second]


@pytest.mark.parametrize("case, reason", [
    ("leaf symlink", "symlink refused"),
    ("parent symlink", "symlinks are refused"),
    ("traversal", "without traversal"),
    ("fifo", "not a regular file"),
    ("directory", "not a regular file"),
    ("relative task", "absolute, canonical path"),
    ("foreign task", "outside selected workspace"),
])
def test_operator_wording(image_workspace, case, reason):
    root, task, source = image_workspace
    if case == "leaf symlink":
        link = root / "link.png"
        link.symlink_to(source)
        source = link
    elif case == "parent symlink":
        link = root / "link"
        link.symlink_to(source.parent, target_is_directory=True)
        source = link / source.name
    elif case == "traversal":
        source = root / ".." / source.name
    elif case == "fifo":
        source = root / "fifo.png"
        os.mkfifo(source)
    elif case == "directory":
        source = root
    elif case == "relative task":
        task = task.relative_to(root)
    elif case == "foreign task":
        task = root.parent / task.relative_to(root)
    with pytest.raises(ValueError, match=reason):
        import_images(root, task, source)
    assert not list(root.glob("scratch.noindex/*/*/evidence/input-images/*"))


@pytest.mark.parametrize("case, reason", [
    ("tracked", "tracked destination"),
    ("unignored", "not Git-ignored"),
    ("symlink", "symlink refused"),
    ("symlink directory", "input-images"),
])
def test_destination_refusal_preserves_existing_data(image_workspace, case, reason):
    root, task, source = image_workspace
    images = task_scratch_path(task, root, create=True, category="evidence") / "input-images"
    outside = root.parent / "outside"
    outside.mkdir()
    sentinel = outside / "sentinel"
    sentinel.write_bytes(b"preserve")
    if case == "symlink directory":
        images.symlink_to(outside, target_is_directory=True)
    else:
        images.mkdir()
        dest = images / "image-1.png"
        if case == "tracked":
            dest.write_bytes(b"tracked fixture, not image data")
            git(root, "add", "-f", str(dest.relative_to(root)))
        elif case == "unignored":
            (root / ".gitignore").write_text("/scratch.noindex/.pivan-maintenance/\n")
        else:
            dest.symlink_to(sentinel)
    before = {path.name: path.lstat() for path in images.iterdir()}
    with pytest.raises((OSError, ValueError), match=reason):
        import_images(root, task, source)
    assert {path.name: path.lstat() for path in images.iterdir()} == before
    assert sentinel.read_bytes() == b"preserve"
    if case == "tracked":
        assert dest.read_bytes() == b"tracked fixture, not image data"


def test_same_size_readback_mismatch_does_not_replace_or_report_a_copy(image_workspace, monkeypatch):
    root, task, source = image_workspace
    first, = import_images(root, task, source)
    second = source.with_name("second.png")
    second.write_bytes(b"original")
    copied = []
    def corrupt(src, dest):
        data = src.read()
        copied.append((data, dest.write(b"corrupt!")))
    monkeypatch.setattr("scratch_image_files.shutil.copyfileobj", corrupt)
    retained = []
    with pytest.raises(ValueError):
        retained.extend(import_input_images(str(task), [str(source), str(second)], str(root)))
    assert copied == [(b"original", len(b"original"))]
    assert retained == [first]
    first_copy = Path(first["destination"])
    assert list(first_copy.parent.iterdir()) == [first_copy]
    assert first_copy.read_bytes() == source.read_bytes()
