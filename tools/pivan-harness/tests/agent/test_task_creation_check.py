import pytest

from harness_kit import HARNESS_ROOT, build_task, build_workspace, cli, snapshot, write_raw
from task_creation_check import check_task


CHECK_NAMES = ("checklist", "plan-checklist-lint", "kanban-json-validate", "relative-links")


@pytest.fixture
def packet(tmp_path):
    workspace = tmp_path.resolve() / "selected workspace"
    return build_task(build_workspace(workspace) / "T0999-fixture")


def append(path, text):
    write_raw(path, path.read_text(encoding="utf-8") + text)


def dispatch(task, *options):
    return cli(HARNESS_ROOT / "cli.py", "task-creation-check", task, *options, workspace=task.parents[2])


def test_json_exit_contract_is_read_only_even_when_links_fail(packet):
    workspace = packet.parents[2]
    for suffix, code, passed in (("", 0, (True,) * 4), ("\n[Missing](gone.md)\n", 1, (True, True, True, False))):
        append(packet / "trace.md", suffix)
        before = {path: snapshot(path) for path in (workspace, packet.parent, packet)}
        result = dispatch(packet, "--json")
        assert (result.returncode, result.stderr) == (code, "")
        assert set(result.json) == {"ok", "error", "checks"}
        assert result.json["error"] is None and result.json["ok"] is (code == 0)
        checks = result.json["checks"]
        assert tuple(check["name"] for check in checks) == CHECK_NAMES
        assert tuple(check["passed"] for check in checks) == passed
        assert all(set(check) == {"name", "passed", "diagnostics"} and check["diagnostics"] for check in checks)
        assert {path: snapshot(path) for path in before} == before


def test_creator_can_check_a_complete_packet_before_marking_finalized(packet):
    checklist = packet / "checklist.md"
    checklist.write_text(checklist.read_text().replace("finalized", "creating"))
    before = snapshot(packet)
    assert dispatch(packet, "--json").json["ok"] is True
    strict = cli(HARNESS_ROOT / "cli.py", "kanban-json-validate", packet, "--creation-ready", workspace=packet.parents[2])
    assert strict.returncode == 1
    assert snapshot(packet) == before


@pytest.mark.parametrize("name, file, text, diagnostic", [
    ("checklist", "checklist.md", "## Not allowed after Notes\n", "R11"),
    ("plan-checklist-lint", "plan.md", "\n- Fixture work complete now.\n", "RPL1"),
    ("kanban-json-validate", "kanban.json", "not JSON", "Extra data"),
    ("relative-links", "tech-spec.md", "[Wrong](#missing)\n", "tech-spec.md:1: '#missing'"),
    ("relative-links", "friction.md", "[Wrong](plan.md#missing)\n", "friction.md:1: 'plan.md#missing'"),
])
def test_reports_each_subcheck_failure_without_short_circuit(packet, name, file, text, diagnostic):
    if name == "plan-checklist-lint":
        path = packet / "checklist.md"
        write_raw(path, path.read_text().replace("Fixture work complete.", "Fixture work complete now."))
    path = packet / file
    if not path.exists():
        write_raw(path, "")
    append(path, text)
    results = check_task(packet)
    assert tuple(check.name for check in results) == CHECK_NAMES
    failed, = (check for check in results if not check.passed)
    assert failed.name == name and any(diagnostic in detail for detail in failed.diagnostics)


def test_accepts_absent_optional_files_and_preserves_a_nonblocking_goal_warning(packet):
    (packet / "kanban.json").unlink()
    checklist = packet / "checklist.md"
    write_raw(checklist, checklist.read_text().replace("Fixture task.", " ".join(["word"] * 51)))
    append(packet / "plan.md", "\n[Checklist goal](checklist.md#goal) [Local goal](#goal) [External](https://example.invalid/no.md)\n")
    before = snapshot(packet)
    results = check_task(packet)
    assert all(check.passed for check in results)
    assert results[1].diagnostics[0].startswith("warning:")
    assert snapshot(packet) == before


def test_links_may_not_read_markdown_through_an_outside_symlink(packet):
    outside = write_raw(packet.parents[3] / "outside.md", "# Private\n")
    (packet / "outside.md").symlink_to(outside)
    append(packet / "plan.md", "\n[Outside](outside.md#private)\n")
    results = check_task(packet)
    assert [check.name for check in results if not check.passed] == ["relative-links"]
    assert "outside the workspace" in results[-1].diagnostics[0]


def test_relative_task_resolves_against_the_caller_and_reports_json(packet):
    workspace = packet.parents[2]
    result = cli(HARNESS_ROOT / "cli.py", "task-creation-check", packet.name, "--json", workspace=workspace, cwd=packet.parent)
    assert result.json["error"] is None and result.json["checks"], result.stdout
    missing = cli(HARNESS_ROOT / "cli.py", "task-creation-check", "T0998-absent", "--json", workspace=workspace, cwd=packet.parent)
    assert missing.returncode == 1 and missing.json["ok"] is False
