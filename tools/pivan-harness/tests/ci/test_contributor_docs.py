"""Portable navigation/interface contracts, not editorial policy snapshots."""

import re
import shlex
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest

ROOT = Path(__file__).resolve().parents[4]
DOCS = (
    "README.md", "SETUP.md", "docs/pivan-overview.md",
    "docs/development-testing.md", "docs/dev-bridge.md",
    "docs/pivan-harness-cli.md", "docs/bundled-harness-skills.md",
    "docs/components-overview.md", "docs/task-scratch.md",
    "docs/frontend-reset-recovery.md", "docs/release-notes.md",
)


def prose(text):
    return re.sub(r"^```[^\n]*\n.*?^```\s*$", "", text, flags=re.M | re.S)


def anchors(text):
    """GitHub-style ATX heading IDs, including duplicate heading suffixes."""
    counts = {}
    result = set()
    for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", prose(text), re.M):
        heading = re.sub(r"\[([^]]+)\]\([^)]*\)", r"\1", heading)
        slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
        count = counts.get(slug, 0)
        counts[slug] = count + 1
        result.add(f"{slug}-{count}" if count else slug)
    return result


@pytest.mark.parametrize("relative", DOCS)
def test_contributor_owner_local_navigation_resolves(relative):
    path = ROOT / relative
    for href in re.findall(r"\[[^]\n]*\]\(([^)\s]+)\)", prose(path.read_text())):
        url = urlsplit(href)
        if url.scheme or url.netloc:
            continue  # Portable test: no personal workspace, installed app or network.
        target = (path.parent / unquote(url.path)).resolve() if url.path else path
        assert target.is_relative_to(ROOT), (relative, href)
        assert target.exists(), (relative, href)
        if url.fragment and target.suffix == ".md":
            assert unquote(url.fragment) in anchors(target.read_text()), (relative, href)


def test_retired_workflow_has_no_active_document_consumers():
    retired = "agent-task-workflow.md"
    assert not (ROOT / "docs" / retired).exists()
    for path in [ROOT / "README.md", ROOT / "SETUP.md", *(ROOT / "docs").rglob("*.md")]:
        assert retired not in path.read_text(), path.relative_to(ROOT)


def test_documented_smoke_helper_options_match_source_interface(tmp_path):
    # Preserve the old handoff test's useful interface check without freezing prose/order.
    text = (ROOT / "docs/pivan-harness-cli.md").read_text()
    example = next(line for line in text.splitlines()
                   if line.startswith('`pivan-harness pr-smoke-assets --source-worktree '))
    argv = shlex.split(example.strip("`"))
    (tmp_path / "README.md").write_text("# Fixture\n")
    (tmp_path / "AGENTS.md").write_text("# Fixture guidance\n")
    (tmp_path / "epics").mkdir()
    result = subprocess.run(
        [sys.executable, str(ROOT / "tools/pivan-harness/cli.py"),
         "--workspace", str(tmp_path), argv[1], "--help"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    for option in argv[2:]:
        if option.startswith("--"):
            assert option in result.stdout, option


def test_navigation_checker_detects_fragment_and_duplicate_heading_ids():
    assert anchors("# Alpha `beta`\n## Alpha beta\n```md\n# Not a heading\n```\n") == {"alpha-beta", "alpha-beta-1"}
    assert "missing" not in anchors("## Present\n")
