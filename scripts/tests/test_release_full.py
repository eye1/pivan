"""Prospective note promotion, preserving genuine fragments and historical bytes."""
import argparse

import pytest

from scripts import release_full as release


@pytest.mark.parametrize("required", [True, False])
def test_notes_keep_genuine_tooling_migration_and_optional_markers(tmp_path, required):
    fragments = tmp_path / "release-notes/unreleased"
    fragments.mkdir(parents=True)
    historical = tmp_path / "release-notes/releases/1.2.2.md"
    historical.parent.mkdir()
    old = "## 1.2.2 — 2026-01-01\n\n- Historical T0998 — Cut Pivan.\n"
    historical.write_text(old)
    genuine = fragments / "T1648-tooling.md"
    genuine.write_text(
        f"---\ntask: T1648\ncategory: Changed\nrelease_note_required: {str(required).lower()}\n---\n"
        "- T1648 — Release tooling now verifies artifacts.\n  - Risk/Migration: use the new verifier.\n")
    optional = fragments / "T0997-no-note.md"
    optional.write_text("---\ntask: T0997\ncategory: Internal\nrelease_note_required: false\n---\n")
    assert release.promote_release_notes(tmp_path, "1.2.3", "T0998", "2026-11-06") == int(required)
    archive = release.release_file_path(tmp_path, "1.2.3").read_text()
    body = release.release_body(tmp_path, "1.2.3", "Install.pkg", "abc", "App self-signed; installer unsigned.")
    for text in (archive, body):
        assert "T0998" not in text
        assert "Cut Pivan" not in text
        assert "T0997" not in text
        if required:
            assert "T1648 — Release tooling" in text
            assert "Risk/Migration: use the new verifier." in text
        else:
            assert "No release-note changes in this version." in text
    assert historical.read_text() == old
    assert optional.exists()
    assert genuine.exists() != required
    assert "[1.2.3 — 2026-11-06]" in (tmp_path / "RELEASE_NOTES.md").read_text()


def test_no_fragments_still_has_readable_version_notes_and_body(tmp_path):
    assert release.promote_release_notes(tmp_path, "1.2.3", "T0998", "2026-11-06") == 0
    body = release.release_body(tmp_path, "1.2.3", "Install.pkg", "abc", "Installer unsigned.")
    assert "## 1.2.3 — 2026-11-06" in body
    assert "No release-note changes" in body
    assert "T0998" not in body


def test_task_id_validation_precedes_effects():
    with pytest.raises(release.ReleaseError, match="canonical ID"):
        release.command_cut(argparse.Namespace(task="bad"))
