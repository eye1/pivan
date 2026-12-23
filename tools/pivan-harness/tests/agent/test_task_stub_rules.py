import json
from pathlib import Path

import pytest

from checklist_goal import goal_text
from kanban_classification import classification_issue
import task_stub_rules as rules


@pytest.mark.parametrize("slug,allowed", [
    ("z", True), ("9-c", True), ("-a", False), ("a-", False), ("a--b", False),
    ("Bad_Slug", False), ("", False), ("a/b", False),
])
def test_reservation_slug(slug, allowed):
    if not allowed:
        with pytest.raises(rules.ReservationError):
            rules.validate_slug(slug)
    else:
        assert rules.validate_slug(slug) == slug


@pytest.mark.parametrize("ids,expected", [
    (set(), "T0001"), ({"T0001", "T0120", "T0010"}, "T0121"), ({"T9999"}, None),
    ({"T0001"}, "T0002"), ({"T0099"}, "T0100"), ({"T0100"}, "T0101"),
    ({"T0999"}, "T1000"), ({"T1000"}, "T1001"), ({"T9998"}, "T9999"),
])
def test_next_id(ids, expected):
    if expected is None:
        with pytest.raises(rules.ReservationError):
            rules.next_task_id(ids)
    else:
        assert rules.next_task_id(ids) == expected


def test_duplicate_index_rows_keep_their_original_line_numbers():
    rows = rules.index_rows_by_id("# INDEX\n| T0001 | first |\n| T0000 | invalid |\n | T0001 | duplicate |\n| T0002 | other |")
    duplicates = rules.duplicate_ids(rows)
    assert duplicates == {"T0001": [2, 4]}


@pytest.mark.parametrize("title,classification,model,version", [
    ("  New | task  ", {"workType": " test ", "area": "Harness"}, "x/y", "0.5.16"),
    ("New task", {"workType": "test", "area": "Harness"}, None, None),
    ("New task", {"workType": "test", "area": " "}, None, None),
])
def test_render_stub_preserves_stub_content_and_provenance(title, classification, model, version):
    def render():
        return rules.render_stub_files("T0001", title, "new-task", "A | B", "2026-01-02T03:04:05Z", "E9999-test",
                                       "../INDEX.md", "target/checklist.md", "target", "target/checklist.md",
                                       classification=classification, planner_model=model, created_with_pivan_version=version)

    if not classification["area"].strip():
        with pytest.raises(rules.StubError):
            rules.require_classification(classification_issue(classification))
        return
    files = render()
    assert list(files) == ["plan.md", "checklist.md", "trace.md", "kanban.json"]
    escaped = title.strip().replace("|", "\\|")
    assert f"# Task T0001 — {escaped}\n← [E9999-test](../INDEX.md)" in files["checklist.md"]
    assert "**Created by:** A \\| B\n**Created at:** 2026-01-02T03:04:05Z\n" in files["checklist.md"]
    assert "**Task creation state:** creating" in files["checklist.md"]
    assert "pivan-harness plan-checklist-lint target" in files["plan.md"]
    assert files["trace.md"] == f"← [checklist](checklist.md)\n\n# Trace — {escaped}\n"
    metadata = json.loads(files["kanban.json"])
    assert metadata["classification"] == classification
    assert (metadata["currentLane"], metadata["substate"]) == ("Intake", "Ready")
    assert (metadata["plannerModel"], metadata["createdWithPivanVersion"]) == (model, version)


@pytest.mark.parametrize("brief,expected", [
    ("  Show billing | history for José.  ", r"Show billing \| history for José."),
    ("## Phases stay distinct from the task brief.", r"\## Phases stay distinct from the task brief."),
])
def test_render_brief_changes_only_the_checklist_goal(brief, expected):
    def render(**options):
        return rules.render_stub_files("T0001", "New task", "new-task", "Author", "2026-01-02T03:04:05Z",
                                       "E9999-test", "../INDEX.md", "target/checklist.md", "target", "target/checklist.md",
                                       classification={"workType": "test", "area": "Harness"}, **options)

    legacy = ("Task stub for `new-task`. Expand this section with the real task goal before work begins; "
              "local creation is not publication or Start authority.")
    default = render()
    assert goal_text(default["checklist.md"]).strip() == legacy
    assert render(brief=brief) == {**default, "checklist.md": default["checklist.md"].replace(legacy, expected)}


@pytest.mark.parametrize("path,kind", [
    ("README.md", "operational"), ("epics/E9999-test/INDEX.md", "operational"),
    ("epics/E9999-test/epic.md", "status-diff"), ("epics/E9999-test/T0001-task/plan.md", "operational"),
    ("epics/E9999-test/T0001-task/src.py", "unsafe"), ("other/E9999-test/epic.md", "unsafe"),
])
def test_publication_path_kind(path, kind):
    assert rules.publication_path_kind(path) == kind


@pytest.mark.parametrize("changed", [None, "**Created by:** Changed", "**Created at:** Changed", "# Task T0002 — Fixture"])
def test_retained_identity_requires_original_creator_time_and_id(changed):
    lines = ["# Task T0001 — Fixture", "**Created by:** Fixture", "**Created at:** 2026-01-02T03:04:05Z"]
    original = "\n".join(lines)
    if changed:
        index = next(i for i, line in enumerate(lines) if line.split(":")[0].split("T0001")[0] in changed)
        lines[index] = changed
        with pytest.raises(rules.StubError):
            rules.require_retained_checklist(original, "\n".join(lines), "T0001")
    else:
        rules.require_retained_checklist(original, original, "T0001")


@pytest.mark.parametrize("rows,unique", [(0, False), (1, True), (2, False)])
def test_retained_task_requires_one_generated_row(rows, unique):
    assert rules.has_unique_index_row("| slug (T0001-task/checklist.md) |\n" * rows, "T0001-task") is unique


PATH_POLICY = json.loads((Path(__file__).resolve().parents[1] / "fixtures/git-sync-path-policy-v1.json").read_text())
UNPUSHED_KIND = {"state": "operational", "status-only": "status-diff", "authored": "unsafe", "other": "unsafe"}


@pytest.mark.parametrize("case", PATH_POLICY["cases"], ids=lambda case: case["path"])
def test_publication_path_kind_follows_the_shared_app_policy(case):
    assert rules.publication_path_kind(case["path"]) == UNPUSHED_KIND[case["class"]]
