import os

import pytest
from task_ready_io import consumed_text


@pytest.mark.parametrize("shape", ["fifo", "symlink", "directory", "oversized"])
def test_consumed_artifacts_fail_closed_without_blocking(tmp_path, shape):
    path = tmp_path / "input"
    if shape == "fifo":
        os.mkfifo(path)
    elif shape == "symlink":
        target = tmp_path / "regular"
        target.write_text("safe text")
        path.symlink_to(target)
    elif shape == "directory":
        path.mkdir()
    else:
        path.write_bytes(b"x" * (1024 * 1024 + 1))
    with pytest.raises(ValueError, match="unsafe"):
        consumed_text(path)
