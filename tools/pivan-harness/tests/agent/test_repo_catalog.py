import json
from pathlib import Path
import subprocess
import sys

import pytest
import repo_catalog
from saved_ci_fixtures import router

AGENT = Path(repo_catalog.__file__).parent
FIXTURES = Path(__file__).parents[1] / "fixtures/repo_catalogs"


@pytest.mark.parametrize("evidence", [[], ["[private observation](trace.md)"]])
def test_verifier_refuses_removed_target_evidence(tmp_path, evidence):
    value = json.loads((FIXTURES / "E0005.json").read_text())
    value["ciTargets"][0]["evidence"] = evidence
    path = tmp_path / "repos.json"
    path.write_text(json.dumps(value))
    result = subprocess.run(
        [sys.executable, str(AGENT / "rh-repo-catalog.py"), "verify", str(path)],
        capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert not result.stdout and result.stderr.startswith(f"{path}:1:")
    assert path.read_text() == json.dumps(value)

def test_verifier_cli_and_file_failures(tmp_path):
    path = tmp_path / "repos.json"
    command = [sys.executable, str(AGENT / "rh-repo-catalog.py"), "verify", str(path)]
    assert "cannot read" in repo_catalog.verify_file(path)[0]
    path.write_text(json.dumps(router()))
    before = path.read_bytes()
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 0 and not result.stdout and path.read_bytes() == before
    path.write_text('{"unknown": "private raw content"}')
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 1 and "private raw content" not in result.stderr
    path.write_bytes(b"\xff")
    assert "cannot read" in repo_catalog.verify_file(path)[0]
