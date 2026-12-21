from pathlib import Path

from scripts.check_markdown_links import relative_links, link_target, without_fences

ROOT = Path(__file__).resolve().parents[4]
BRIDGE_RUNBOOK = "docs/dev-bridge.md"


def local_targets(relative):
    text = (ROOT / relative).read_text(encoding="utf-8")
    return {link_target(relative, href.split("#", 1)[0]) for _, href in relative_links(without_fences(text))}


def test_every_scenario_page_is_routed_from_the_runbook_and_links_back():
    pages = sorted(path.relative_to(ROOT).as_posix() for path in (ROOT / "docs/dev-bridge").glob("*.md"))
    assert pages, "The dev bridge runbook has no scenario recipes"
    routed = local_targets(BRIDGE_RUNBOOK)
    for page in pages:
        assert page in routed, f"Contributors cannot find {page} from {BRIDGE_RUNBOOK}"
        assert BRIDGE_RUNBOOK in local_targets(page), f"Contributors cannot get back to the read map from {page}"
