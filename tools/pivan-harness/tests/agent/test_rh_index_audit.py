import pytest
from harness_kit import AGENT, cli


@pytest.fixture
def workspace(tmp_path):
    epic = tmp_path / "epics/E9999-demo"
    task = epic / "T0001-one"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n## Phases\n- [x] A\n- [ ] B\n")
    index = epic / "INDEX.md"
    index.write_text(
        "| # | Slug | Progress | Status |\n|---|---|---|---|\n"
        "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🟡 In progress |\n"
    )
    return tmp_path, task, index


def run(root, *args):
    return cli(AGENT / "rh-index-audit.py", "--root", root, *args, cwd=root)


@pytest.mark.parametrize("options, code", [
    ([], 0), (["--strict-active-progress"], 1), (["--scope"], 0),
])
def test_active_warning_and_strict_exit(workspace, options, code):
    root, _, index = workspace
    original = index.read_bytes()
    result = run(root, *options)
    assert result.returncode == code
    assert index.read_bytes() == original


def test_repair_through_the_script(workspace):
    root, task, index = workspace
    original_checklist = (task / "checklist.md").read_bytes()
    assert run(root, "--epic", "E9999", "--repair").returncode == 0
    assert "■■■■■□□□□□  50%" in index.read_text()
    assert (task / "checklist.md").read_bytes() == original_checklist
    assert run(root, "--scope", task, "--strict-active-progress").returncode == 0


@pytest.mark.parametrize("options, detail", [
    (["--epic", "E9998"], "No epic matches --epic 'E9998'"),
    (["--epic", "E9999", "--scope"], "choose either --epic or --scope, not both"),
    (["--scope", ""], "empty --scope value"),
])
def test_operator_wording(workspace, options, detail):
    root, _, _ = workspace
    result = run(root, *options)
    assert result.returncode == 1
    assert result.stderr == f"ERROR: {detail}\n"
