"""Portable navigation/interface contracts, not editorial policy snapshots."""

import re
import shlex
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest

ROOT = Path(__file__).resolve().parents[4]
BRIDGE_RUNBOOK = "docs/dev-bridge.md"
# Every page in the directory is enrolled; a new scenario page needs no edit here.
BRIDGE_PAGES = tuple(sorted(path.relative_to(ROOT).as_posix()
                            for path in (ROOT / "docs/dev-bridge").glob("*.md")))
DOCS = (
    "README.md", "SETUP.md", "docs/pivan-overview.md",
    "docs/development-testing.md", BRIDGE_RUNBOOK, *BRIDGE_PAGES,
    "docs/pivan-harness-cli.md", "docs/bundled-harness-skills.md",
    "docs/components-overview.md", "docs/task-scratch.md",
    "docs/frontend-reset-recovery.md", "docs/release-notes.md",
)
# The read tool returns at most 51,200 bytes per call. The runbook is read before every
# app smoke, so it keeps wide headroom; a scenario page only has to fit one read.
RUNBOOK_BYTE_LIMIT = 30_000
SCENARIO_PAGE_BYTE_LIMIT = 48_000


def prose(text):
    return re.sub(r"^(`{3,})[^\n]*\n.*?^\1`*\s*$", "", text, flags=re.M | re.S)


def anchors(text):
    """GitHub-style ATX heading IDs and explicit compatibility anchor aliases."""
    counts = {}
    result = set(re.findall(r'''<a\s+id=["']([^"']+)["']\s*></a>''', prose(text)))
    for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", prose(text), re.M):
        heading = re.sub(r"\[([^]]+)\]\([^)]*\)", r"\1", heading)
        slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
        count = counts.get(slug, 0)
        counts[slug] = count + 1
        result.add(f"{slug}-{count}" if count else slug)
    return result


def local_links(path):
    """Yield (href, resolved target, fragment) for each repository-local link in prose."""
    for href in re.findall(r"\[[^]\n]*\]\(([^)\s]+)\)", prose(path.read_text())):
        url = urlsplit(href)
        if url.scheme or url.netloc:
            continue  # Portable test: no personal workspace, installed app or network.
        target = (path.parent / unquote(url.path)).resolve() if url.path else path
        yield href, target, unquote(url.fragment)


def assert_resolves(relative, href, target, fragment):
    assert target.is_relative_to(ROOT), (relative, href)
    assert target.exists(), (relative, href)
    if fragment and target.suffix == ".md":
        assert fragment in anchors(target.read_text()), (relative, href)


def oversize(relative, size, limit):
    """Return the failure message for a guide over its byte limit, else None."""
    if size <= limit:
        return None
    return (f"{relative} is {size:,} bytes; the limit is {limit:,}. Keep the common smoke path in "
            f"{BRIDGE_RUNBOOK} and move task-specific recipes to a scenario page under "
            "docs/dev-bridge/ (or a new one), linked from the runbook's Scenario pages list.")


@pytest.mark.parametrize("relative", DOCS)
def test_contributor_owner_local_navigation_resolves(relative):
    for href, target, fragment in local_links(ROOT / relative):
        assert_resolves(relative, href, target, fragment)


def test_bridge_runbook_and_scenario_pages_each_fit_one_read():
    assert BRIDGE_PAGES, "scenario pages unexpectedly missing"
    limits = {BRIDGE_RUNBOOK: RUNBOOK_BYTE_LIMIT, **dict.fromkeys(BRIDGE_PAGES, SCENARIO_PAGE_BYTE_LIMIT)}
    problems = [oversize(relative, (ROOT / relative).stat().st_size, limit)
                for relative, limit in limits.items()]
    assert not any(problems), "\n".join(filter(None, problems))


def test_bridge_size_guard_passes_at_the_limit_and_explains_one_byte_over():
    assert oversize(BRIDGE_RUNBOOK, RUNBOOK_BYTE_LIMIT, RUNBOOK_BYTE_LIMIT) is None
    message = oversize(BRIDGE_RUNBOOK, RUNBOOK_BYTE_LIMIT + 1, RUNBOOK_BYTE_LIMIT)
    for part in (BRIDGE_RUNBOOK, f"{RUNBOOK_BYTE_LIMIT + 1:,} bytes", f"limit is {RUNBOOK_BYTE_LIMIT:,}",
                 "scenario page", "docs/dev-bridge/"):
        assert part in message


def test_every_scenario_page_is_routed_from_the_runbook_and_links_back():
    runbook = ROOT / BRIDGE_RUNBOOK
    routed = {target for _, target, _ in local_links(runbook)}
    for relative in BRIDGE_PAGES:
        page = ROOT / relative
        assert page in routed, f"{relative} is not linked from {BRIDGE_RUNBOOK}"
        assert runbook in {target for _, target, _ in local_links(page)}, relative


def test_every_maintained_link_into_the_bridge_guide_resolves():
    # Sections moved between the runbook and its pages must not strand a consumer.
    guide = {ROOT / relative for relative in (BRIDGE_RUNBOOK, *BRIDGE_PAGES)}
    consumers = 0
    for path in [ROOT / "README.md", ROOT / "SETUP.md", *(ROOT / "docs").rglob("*.md")]:
        for href, target, fragment in local_links(path):
            if target in guide and path not in guide:
                consumers += 1
                assert_resolves(path.relative_to(ROOT).as_posix(), href, target, fragment)
    assert consumers, "no maintained document links to the bridge guide"


def test_retired_workflow_has_no_active_document_consumers():
    retired = "agent-task-workflow.md"
    assert not (ROOT / "docs" / retired).exists()
    for path in [ROOT / "README.md", ROOT / "SETUP.md", *(ROOT / "docs").rglob("*.md")]:
        assert retired not in path.read_text(), path.relative_to(ROOT)


def test_documented_smoke_helper_options_match_source_interface(tmp_path):
    # Preserve the old handoff test's useful interface check without freezing prose/order.
    text = (ROOT / "docs/pivan-harness-cli.md").read_text()
    example = next(line for line in text.splitlines()
                   if line.startswith('`pivan-harness smoke-evidence --source-worktree '))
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


def test_navigation_checker_recognizes_real_aliases_but_not_archived_markdown():
    text = ('<a id="old-contract-t0123"></a>\n\n## Current contract\n'
            '````markdown\n<a id="not-a-route"></a>\n# Old heading\n'
            '[Archived link](missing.md)\n```sh\nexample\n```\n````\n')
    assert anchors(text) == {"old-contract-t0123", "current-contract"}
    assert "missing.md" not in prose(text)
    assert "not-a-route" not in prose(text)
