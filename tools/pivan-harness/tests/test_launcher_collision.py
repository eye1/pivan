from __future__ import annotations

import subprocess
from pathlib import Path


PACKAGE = Path(__file__).resolve().parents[1]
CHECK = PACKAGE / "check-launcher-collision.sh"


def run(path: Path):
    return subprocess.run(
        ["/bin/bash", str(CHECK), str(path)],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def test_missing_launcher_is_safe(tmp_path: Path):
    assert run(tmp_path / "missing").returncode == 0


def test_pivan_owned_launcher_is_upgrade_safe(tmp_path: Path):
    launcher = tmp_path / "pivan-harness"
    launcher.write_text("#!/bin/bash\n# PIVAN-HARNESS-LAUNCHER — managed\n")

    assert run(launcher).returncode == 0


def test_foreign_launcher_is_refused(tmp_path: Path):
    launcher = tmp_path / "pivan-harness"
    launcher.write_text("#!/bin/bash\necho foreign\n")
    result = run(launcher)

    assert result.returncode == 1
    assert launcher.read_text() == "#!/bin/bash\necho foreign\n"


def test_operator_wording(tmp_path: Path):
    launcher = tmp_path / "pivan-harness"
    launcher.write_text("#!/bin/bash\necho foreign\n")
    assert "refusing to replace non-Pivan path" in run(launcher).stderr
