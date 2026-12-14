from contextlib import ExitStack
import os
import re

from git_probe import require_ignored_untracked, require_worktree_root
from scratch_image_files import (absolute_path, copy_exclusive, existing_fingerprint, fingerprint,
                                 input_directory, open_directory, open_regular, verify_visible_copy)
from task_scratch import task_scratch_path, task_workspace
from task_scratch_categories import scratch_lease


def import_input_images(raw_task, images, workspace):
    task = absolute_path(raw_task)
    root = task_workspace(task, workspace)
    require_worktree_root(root)
    evidence = task_scratch_path(task, root, create=True, category="evidence")
    directory = evidence / "input-images"
    with scratch_lease(task, root, operation="image import"), input_directory(task, root) as dest_fd:
        for index, raw_source in enumerate(images, start=1):
            try:
                source = absolute_path(raw_source)
                with open_directory(source.parent) as source_fd, open_regular(source_fd, source.name) as stream:
                    expected, _ = fingerprint(stream, source_fd, source.name)
                    destination = _retain(root, directory, dest_fd, source, stream, index, expected)
            except (OSError, ValueError) as exc:
                raise ValueError(f"image {index}, source {raw_source!r}: {exc}") from exc
            size, digest = expected
            yield dict(source=raw_source, destination=str(destination), link=os.path.relpath(destination, task),
                       size=size, sha256=digest)


def _retain(root, directory, dest_fd, source, stream, index, expected):
    suffix = source.suffix.lower()
    suffix = suffix if re.fullmatch(r"\.[a-z0-9]{1,10}", suffix) else ""
    for variant in range(1, 101):
        tag = f"-{variant}" if variant > 1 else ""
        dest = directory / f"image-{index}{tag}{suffix}"
        require_ignored_untracked(root, dest)
        with ExitStack() as stack:
            created = None
            try:
                actual, readback = existing_fingerprint(dest_fd, dest.name)
            except FileNotFoundError:
                try:
                    created = stack.enter_context(copy_exclusive(stream, dest_fd, dest.name))
                except FileExistsError:
                    pass
                actual, readback = existing_fingerprint(dest_fd, dest.name)
            if created is not None and (not os.path.samestat(created, readback) or actual != expected):
                raise ValueError(f"size or SHA-256 readback mismatch: {dest}")
            if actual == expected:
                require_ignored_untracked(root, dest)
                verify_visible_copy(directory, dest_fd, dest.name, readback)
                return dest
    raise ValueError(f"too many filename collisions for image {index} in {directory}")
