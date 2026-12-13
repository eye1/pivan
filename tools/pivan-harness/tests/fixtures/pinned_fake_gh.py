import os
from contextlib import contextmanager
from pathlib import Path
import shutil
from unittest.mock import patch

import managed_tools


def _require_fake(path: Path) -> None:
    if not path.is_absolute() or path.is_symlink() or not path.is_file() or not os.access(path, os.X_OK):
        raise ValueError(f"missing owned fixture provider or not an absolute executable non-symlink: {path}")


@contextmanager
def pinned_fake_gh(fake: Path | str):
    fake = Path(fake)
    _require_fake(fake)
    expected = fake.resolve(strict=True)
    original = managed_tools.write_adapters

    def write_adapters(directory, module, python, root=managed_tools.MANAGED_ROOT):
        _require_fake(fake)
        original(directory, module, python, root=root)
        adapter = directory / "gh"
        adapter.unlink()
        adapter.symlink_to(fake)
        if shutil.which("gh", path=str(directory)) != str(adapter) or adapter.resolve(strict=True) != expected:
            raise RuntimeError(f"gh isolation proof failed for fixture provider: {fake}")

    with patch.object(managed_tools, "write_adapters", write_adapters):
        yield
