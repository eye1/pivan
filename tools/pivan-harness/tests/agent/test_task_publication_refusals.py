import pytest

from harness_kit import EPIC, create_stub, git, init_repo_with_remote, publication_race_environment, receipts


@pytest.mark.parametrize("mode", [
    "fetch-failed", "ancestry-failed", "deleted", "replaced", "readded", "symlink", "missing-row", "same-path",
    "local-edit", "local-untracked", "local-staged", "local-summary", "local-ignored",
    "retry-staged", "reset-failed", "merge-failed", "rejected",
])
def test_uncertain_recovery_preserves_evidence_without_receipt_or_retry(tmp_path, mode):
    root = tmp_path / "publication refusal with spaces"
    root.mkdir()
    ws, _ = init_repo_with_remote(root)
    result = create_stub(ws, env=publication_race_environment(root, ws, mode))
    assert result.returncode != 0, result.stderr
    assert result.stdout == ""
    original = (root / "attempted").read_text().strip()
    assert git(ws, "rev-parse", "HEAD").stdout.strip() == original
    task = ws / f"epics/{EPIC}/T0001-new-task"
    assert (task / "checklist.md").is_file()
    assert len(list(task.parent.glob("T*-new-task"))) == 1
    assert receipts(root / "channel") == []
    if mode in ("local-edit", "local-staged"):
        assert (task / "trace.md").read_text() == "concurrent task work\n"
    if mode == "local-untracked":
        assert (task / "new-local.txt").read_text() == "concurrent task work\n"
    if mode == "local-staged":
        assert git(ws, "show", ":epics/E9999-test-epic/T0001-new-task/trace.md").stdout == "concurrent task work\n"
    if mode == "retry-staged":
        assert git(ws, "show", ":unrelated-staged.txt").stdout == "concurrent staged work\n"
    if mode == "local-summary":
        assert (task.parent / "INDEX.md").read_text() == "concurrent summary work\n"
    if mode == "local-ignored":
        assert (task / "note.private").read_text() == "concurrent ignored work\n"


def test_operator_wording(tmp_path):
    root = tmp_path / "publication refusal with spaces"
    root.mkdir()
    ws, _ = init_repo_with_remote(root)
    result = create_stub(ws, env=publication_race_environment(root, ws, "reset-failed"))
    assert result.returncode != 0
    assert "helper files retained for inspection" in result.stderr
    assert "no new reservation" in result.stderr
