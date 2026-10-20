"""Invoke the generated fake provider, including legacy list-shaped PR catalogs."""
import json
import os
import subprocess
import sys

import pytest
from fixtures import async_ci_native


def lookup(root, selector):
    return subprocess.run([str(root / ".test-bin/gh"), "pr", "view", str(selector),
                           "--repo", "example-org/repohub-gui", "--json", "number,url"],
                          cwd=root, capture_output=True, text=True, timeout=10)


@pytest.mark.parametrize("shape", ["list", "map"])
@pytest.mark.parametrize("number", [12, 13])
def test_lookup_selects_exact_original_or_correction_pr(tmp_path, shape, number):
    async_ci_native.setup(tmp_path)
    original = json.loads((tmp_path / "pr.json").read_text())
    correction = {**original, "number": 13, "url": original["url"].replace("/12", "/13")}
    # Reverse list order: a default/first-entry selection must never pass.
    catalog = [correction, original] if shape == "list" else {"12": original, "13": correction}
    (tmp_path / "prs.json").write_text(json.dumps(catalog))
    result = lookup(tmp_path, number)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == (original if number == 12 else correction)


@pytest.mark.parametrize("shape", ["list", "map", "duplicates-list", "duplicates-map", "wrong-key", "wrong-number", "malformed"])
def test_explicit_collection_refuses_missing_or_ambiguous_identity(tmp_path, shape):
    async_ci_native.setup(tmp_path)
    original = json.loads((tmp_path / "pr.json").read_text())
    catalogs = {
        "list": [original],
        "map": {"12": original},
        "duplicates-list": [original, original],
        "duplicates-map": {"12": original, "13": original},
        "wrong-key": {"99": original},
        "wrong-number": {"12": {**original, "number": 13}},
        "malformed": None,
    }
    (tmp_path / "prs.json").write_text(json.dumps(catalogs[shape]))
    result = lookup(tmp_path, 99 if shape in {"list", "map"} else 12)
    assert result.returncode != 0
    assert "expected exactly one matching PR" in result.stderr
    assert not result.stdout.strip()  # Existing pr.json cannot hide bad collection proof.


@pytest.mark.parametrize("condition", ["missing", "symlink", "nonexecutable"])
def test_provider_domain_entry_never_falls_back_to_ambient_gh(tmp_path, condition):
    ambient = tmp_path / "ambient"
    ambient.mkdir()
    gh = ambient / "gh"
    gh.write_text('#!/bin/sh\n: > "$AMBIENT_GH_MARKER"\necho "gh version 2.98.0"\n')
    gh.chmod(0o755)
    provider = tmp_path / ".test-bin/gh"
    provider.parent.mkdir()
    if condition == "symlink":
        provider.symlink_to(gh)
    elif condition == "nonexecutable":
        provider.write_text(gh.read_text())
        provider.chmod(0o644)
    marker = tmp_path / "ambient-was-used"
    env = async_ci_native.environment(tmp_path)
    env.update(PATH=str(ambient) + os.pathsep + env["PATH"], AMBIENT_GH_MARKER=str(marker))
    result = subprocess.run([sys.executable, "-I", "-S", str(async_ci_native.__file__),
                             "--provider-cli", "--help"], cwd=tmp_path, env=env,
                            capture_output=True, text=True, timeout=20)
    assert result.returncode != 0
    assert "missing owned fixture provider" in result.stderr
    assert not marker.exists()


def test_single_pr_file_fallback_remains_compatible(tmp_path):
    async_ci_native.setup(tmp_path)
    result = lookup(tmp_path, 12)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == json.loads((tmp_path / "pr.json").read_text())
