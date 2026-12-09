import argparse
import hashlib
import json
from pathlib import Path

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


ASSET = "Install.Pivan_1.2.3_aarch64.pkg"
TAG = "v1.2.3"
REPO = "eye1/pivan"
PAYLOAD = b"verified package"
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()
SIDECAR = ASSET + ".sha256"
SIDECAR_BYTES = f"{DIGEST}  {ASSET}\n".encode("ascii")


def latest_release():
    return {
        "tag_name": TAG,
        "html_url": f"https://github.com/{REPO}/releases/tag/{TAG}",
        "assets": [{"name": ASSET, "state": "uploaded", "digest": f"sha256:{DIGEST}"},
                   {"name": SIDECAR, "state": "uploaded"}],
    }


def test_publish_attaches_both_files_and_records_verified_sidecar(tmp_path, monkeypatch):
    package = tmp_path / ASSET
    package.write_bytes(PAYLOAD)
    (tmp_path / "package.json").write_text('{"version": "1.2.3"}')
    release.promote_release_notes(tmp_path, "1.2.3", "T0998", "2026-11-06")
    monkeypatch.setattr(release, "repo_root", lambda: tmp_path)
    monkeypatch.setattr(release, "package_release", lambda root, args: package)
    monkeypatch.setattr(release, "package_asset_name", lambda version: ASSET)
    commands = []
    head = "a" * 40

    def fake_run(args, *, cwd, capture=False):
        assert cwd == tmp_path
        commands.append(args[:3])
        if args == ["git", "branch", "--show-current"]:
            return "main\n"
        if args == ["git", "status", "--porcelain"]:
            return ""
        if args == ["git", "rev-parse", "HEAD"]:
            return head + "\n"
        if args[:2] in (["git", "tag"], ["git", "push"]):
            return ""
        if args[:3] == ["gh", "release", "create"]:
            assert args[3:5] == [TAG, str(package)]
            sidecar = Path(args[5])
            assert sidecar.name == SIDECAR
            assert sidecar.read_bytes() == SIDECAR_BYTES
            assert args[args.index("--target") + 1] == head
            return ""
        if args == ["gh", "api", f"repos/{REPO}/releases/latest"]:
            return json.dumps(latest_release())
        if args[:3] == ["gh", "release", "download"]:
            assert args[3] == TAG
            assert args[args.index("--pattern") + 1] == SIDECAR
            Path(args[args.index("--output") + 1]).write_bytes(SIDECAR_BYTES)
            return ""
        pytest.fail(f"unexpected command: {args}")

    monkeypatch.setattr(release, "run", fake_run)
    summary_path = tmp_path / "summary.json"
    assert release.main(["publish", "--version", "1.2.3", "--execute", "--no-sign",
                         "--summary-json", str(summary_path)]) == 0
    assert commands[-3:] == [["gh", "release", "create"],
                              ["gh", "api", f"repos/{REPO}/releases/latest"],
                              ["gh", "release", "download"]]
    summary = json.loads(summary_path.read_text())
    assert summary["sha256"] == DIGEST
    assert summary["checksum_asset_name"] == SIDECAR
    assert Path(summary["checksum_asset_path"]).read_bytes() == SIDECAR_BYTES


@pytest.mark.parametrize("problem, message", [
    ("missing", "expected one uploaded asset"),
    ("digest", "published PKG digest"),
    ("contents", "does not match the verified PKG"),
    ("latest", "latest release is"),
])
def test_publish_verification_rejects_bad_release(tmp_path, monkeypatch, problem, message):
    latest = latest_release()
    if problem == "missing":
        latest["assets"].pop()
    elif problem == "digest":
        latest["assets"][0]["digest"] = "sha256:" + "0" * 64
    elif problem == "latest":
        latest["tag_name"] = "v9.0.0"

    def fake_run(args, *, cwd, capture=False):
        if args == ["gh", "api", f"repos/{REPO}/releases/latest"]:
            return json.dumps(latest)
        assert problem == "contents"
        assert args[:4] == ["gh", "release", "download", TAG]
        Path(args[args.index("--output") + 1]).write_bytes(SIDECAR_BYTES + b"extra\n")
        return ""

    monkeypatch.setattr(release, "run", fake_run)
    with pytest.raises(release.ReleaseError, match=message):
        release.verify_published_assets(tmp_path, REPO, TAG, ASSET, DIGEST)


@pytest.mark.parametrize("asset, digest", [("../a.pkg", DIGEST), (ASSET, DIGEST.upper())])
def test_sidecar_rejects_noncanonical_values(asset, digest):
    with pytest.raises(release.ReleaseError):
        release.sha256_sidecar_text(asset, digest)
