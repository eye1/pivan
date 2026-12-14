import pytest

from task_link_rules import heading_anchors, link_destinations, relative_target


@pytest.mark.parametrize("text, links", [
    pytest.param("[epic](../INDEX.md) · [jump](#goal)", [(1, "../INDEX.md"), (1, "#goal")], id="inline"),
    pytest.param('[file](<a b.md> "Title") ![img](chart(1).png)', [(1, "a b.md"), (1, "chart(1).png")], id="destinations"),
    pytest.param("[plan][Other] [other][] [OTHER]\n\n[other]: plan.md#goal", [(1, "plan.md#goal")] * 3, id="references"),
    pytest.param("[spare]: never-used.md\n[plain text]", [], id="unused-definition"),
    pytest.param("~~~md\n[example](no.md)\n~~~\n`[code](no.md)` <!-- [hidden](no.md) -->\n[real](yes.md)",
                 [(5, "yes.md")], id="literal-examples"),
    pytest.param(r"\[escaped](no.md) [with `code`](plan.md)", [(1, "plan.md")], id="escaped-and-code-label"),
    pytest.param("+ [x] [spec](tech-spec.md)\n\n[x]: not-a-link.md", [(1, "tech-spec.md")], id="checklist-marker"),
])
def test_link_destinations(text, links):
    assert list(link_destinations(text)) == links


@pytest.mark.parametrize("destination,target", [
    ("https://example.invalid/no.md#missing", None),
    ("//example.invalid/no.md", None),
    ("mailto:example@example.invalid", None),
    ("/root-relative.md", None),
    ("./plan%20name.md?view=1#caf%C3%A9", ("./plan name.md", "café")),
    ("#goal", ("", "goal")),
    (r"name\(2\).md", ("name(2).md", "")),
])
def test_relative_target(destination, target):
    assert relative_target(destination) == target


def test_heading_anchors_ignore_examples_and_keep_slug_collisions_distinct():
    text = """# Goal
# Goal-1
## Goal ##
## *Hello*, [`v2`](plan.md) — Café!
### _Named_ flag_name
Setext title
------------
```md
# Not a heading
```
<!--
# Hidden
-->
"""
    assert heading_anchors(text) == {"goal", "goal-1", "goal-2", "hello-v2--café", "named-flag_name", "setext-title"}
