"""Schema rejection, legacy-reader compatibility and read-only CLI contracts."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest

import repo_catalog
import repo_ci_expectations
from saved_ci_fixtures import record

AGENT = Path(repo_catalog.__file__).parent
TITLE = "# Repo catalog — E0005 Fixture\n"
REPO = """
## Repositories

### fixture

| Field | Value |
| --- | --- |
| **Repo** | `fixture` |
| **Path** | `${PIVAN_REPOSITORIES_ROOT}/fixture` |
| **Remote** | example/fixture private |
| **Base** | `main` |
| **Protected** | `main` |
| **Docs** | [README](https://example.test/README.md) |
"""
TARGETS = """
## CI targets

| # | Repository/base | Profile | Target | Measure | Set by | Set on | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | example/fixture / main | push | ≤ 5 min | creation → verdict; p90; dated first-attempt window in evidence | owner | 2026-11-19 | [task](T0001-fixture/trace.md) |
"""


def ci(value=None):
    return "\n## Saved repository CI setup\n\n```pivan-ci-expectations\n" + json.dumps(
        dict(schemaVersion=1, repositories=[value or record()])) + "\n```\n"


@pytest.mark.parametrize("text", [TITLE, TITLE + REPO, TITLE + ci(), TITLE + REPO +
    "\n## References\n\n- [reference](../E0001-fixture/repos.md)\n" + ci() + TARGETS])
def test_valid_shapes(text):
    assert repo_catalog.verify(text, "catalog.md") == []


@pytest.mark.parametrize("text,reason", [
    ("# Catalog\n", "expected # Repo catalog"),
    (TITLE + "prose\n", "outside catalog"),
    (TITLE + "<a id='extra'></a>\n", "outside catalog"),
    (TITLE + "## Commands\nrun tests\n", "unknown section"),
    (TITLE + TARGETS + REPO, "misordered section"),
    (TITLE + REPO + REPO, "duplicate"),
    (TITLE + REPO.replace("### fixture", "### pivan-workspace"), "implicit workspace"),
    (TITLE + REPO.replace("`fixture`", "`wrong`"), "match subsection"),
    (TITLE + REPO.replace("| **Protected** | `main` |\n", ""), "required ordered fields"),
    (TITLE + REPO.replace("**Path**", "**Commands**"), "required ordered fields"),
    (TITLE + REPO.replace("`${PIVAN_REPOSITORIES_ROOT}/fixture`", "`relative/path`"), "absolute path"),
    (TITLE + REPO.replace("| **Base** | `main` |", "| **Base** | main |"), "backticked branch"),
    (TITLE + REPO.replace("[README](https://example.test/README.md)", "Read README first"), "links only"),
    (TITLE + REPO.replace("example/fixture private", "x" * 201), "200 visible"),
    (TITLE + "## References\n\n- [link](README.md) prose\n", "one link per bullet"),
    (TITLE + TARGETS.replace("| 1 |", "| 2 |"), "consecutive"),
    (TITLE + TARGETS.replace("2026-11-19", "2026-02-30"), "real YYYY-MM-DD"),
    (TITLE + TARGETS.replace("[task](T0001-fixture/trace.md)", "no link"), "Evidence must link"),
    (TITLE + TARGETS.replace("Repository/base", "Repo"), "expected table columns"),
    (TITLE + TARGETS + "paragraph\n", "table cells"),
    (TITLE + "```pivan-ci-expectations\n{}\n```\n", "outside catalog"),
    (TITLE + ci().replace('"schemaVersion": 1', '"schemaVersion": 3'), "unsupported CI setup schema"),
    (TITLE + ci().replace('"hostedCi": true', '"hostedCi": false'), "CI yes requires"),
    (TITLE + ci() + ci(), "duplicate"),
    (TITLE + ci() + "prose\n", "exactly one"),
    (TITLE + ci().replace("```pivan-ci-expectations", "```json"), "exactly one"),
    (TITLE + ci().replace('"checks": [', '"checks": [null,'), "unsupported CI check"),
])
def test_rejections(text, reason):
    diagnostics = repo_catalog.verify(text, "catalog.md")
    assert any(reason in item for item in diagnostics), diagnostics
    assert all(item.startswith("catalog.md:") for item in diagnostics)


def test_compact_catalog_verifier_and_monitor_names():
    value = record()
    value = {key: value[key] for key in ('repository', 'base', 'hostedCi', 'checks', 'origin')}
    text = TITLE + REPO + ci(value).replace('"schemaVersion": 1', '"schemaVersion": 2')
    assert repo_catalog.verify(text, 'catalog.md') == []
    from branch_health_references import catalog_names
    assert catalog_names(text) == {'fixture': {'example/fixture'}}


def test_visible_cap_excludes_link_destinations_and_counts_text():
    long_link = "[" + "x" * 200 + "](https://example.test/" + "a" * 1000 + ")"
    assert repo_catalog.verify(TITLE + REPO.replace("[README](https://example.test/README.md)", long_link), "x") == []
    assert repo_catalog.verify(TITLE + REPO.replace("[README](https://example.test/README.md)", long_link.replace("[x", "[xx", 1)), "x")


def test_diagnostics_bounded_and_read_errors(tmp_path):
    assert len(repo_catalog.verify(TITLE + "bad\n" * 100, "x")) == 21
    path = tmp_path / "missing.md"
    assert "cannot read" in repo_catalog.verify_file(path)[0]
    path.write_bytes(b"\xff")
    assert "cannot read" in repo_catalog.verify_file(path)[0]


def test_legacy_consumers_unchanged(tmp_path):
    text = TITLE + REPO + ci()
    path = tmp_path / "repos.md"
    path.write_text(text)
    spec = importlib.util.spec_from_file_location("source_setup_catalog_test", AGENT / "rh-task-source-setup.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.repos_from_catalog(tmp_path) == ["fixture"]
    from branch_health_references import catalog_names
    assert catalog_names(text) == {"fixture": {"example/fixture"}}
    assert repo_ci_expectations.parse(text, "example/fixture", "main") == record()


def test_cli_exit_codes_silence_multiple_paths_and_no_writes(tmp_path):
    good, bad = tmp_path / "good.md", tmp_path / "bad.md"
    good.write_text(TITLE + REPO)
    bad.write_text(TITLE + "prose\n")
    before = {p: p.read_bytes() for p in (good, bad)}
    def run(*args):
        return subprocess.run([sys.executable, str(AGENT / "rh-repo-catalog.py"), *map(str, args)], capture_output=True, text=True)
    success = run("verify", good)
    assert (success.returncode, success.stdout, success.stderr) == (0, "", "")
    invalid = run("verify", good, bad)
    assert invalid.returncode == 1 and str(bad) + ":2:" in invalid.stderr
    assert run("verify").returncode == 2
    assert before == {p: p.read_bytes() for p in before}
