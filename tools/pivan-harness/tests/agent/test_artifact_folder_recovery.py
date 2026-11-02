"""Offline recovery boundaries; no credential store/network/browser is accessed."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest

SOURCE = Path(__file__).parents[2] / "runtime/agent/rh-artifact-folder-backup.py"
spec = importlib.util.spec_from_file_location("folder_recovery", SOURCE)
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
CONFIG = b'''# Preserve this comment and all unrelated bytes.
[fixture-drive]
type = drive
scope = drive
team_drive =
token = {"access_token":"SYNTHETIC-before","refresh_token":"SYNTHETIC-refresh","expiry":"2020-01-01T00:00:00Z"}
[other]
type = drive
root_folder_id = keep-original
token = {"access_token":"SYNTHETIC-other"}
'''


@pytest.fixture
def case(tmp_path, monkeypatch):
    root = (tmp_path / "workspace").resolve()
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    (root / ".gitignore").write_text("/.pivan/artifact-backup/\n/artifacts/\n")
    (root / "artifacts").mkdir()
    (root / "artifacts/file").write_bytes(b"synthetic artifact")
    private = root / ".pivan/artifact-backup"
    private.mkdir(parents=True, mode=0o700)
    (private / "rclone.conf").write_bytes(CONFIG)
    (private / "rclone.conf").chmod(0o600)
    state = tmp_path / "fixture"
    state.mkdir()
    (state / "state.json").write_text("{}")
    binary = tmp_path / "bin"
    binary.mkdir()
    fixture = Path(__file__).parents[1] / "fixtures/artifact_recovery_rclone.py"
    executable = binary / "rclone"
    executable.write_text("#!" + sys.executable + "\n" + fixture.read_text().split("\n", 1)[1])
    executable.chmod(0o700)
    operation = (tmp_path / "operation").resolve()
    operation.mkdir(mode=0o700)
    monkeypatch.setenv("PATH", str(binary) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("RCLONE_CONFIG", "must-not-be-inherited")
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    monkeypatch.setenv("PIVAN_ARTIFACT_RECOVERY_FIXTURE", str(state))
    return root, operation, state


def request(case, action):
    root, operation, _ = case
    return backup.recovery(root, SimpleNamespace(destination="fixture-drive:folder", recovery_directory=str(operation), recovery=action))


def options(case, **values):
    (case[2] / "state.json").write_text(json.dumps(values))


@pytest.mark.parametrize("message,expected", [
    (b"couldn't fetch token: invalid_grant\n", True),
    (b"ERROR: couldn't fetch token: oauth2: \"invalid_grant\" \"Bad Request\"\n", True),
    (b"invalid_grant: filename only\n", False),
    (b"401 Unauthorized\n403 Permission denied\n", False),
    (b"couldn't fetch token: invalid_grantish\n", False),
    (b"couldn't fetch token: network timeout invalid_grant\n", False),
    (b"couldn't fetch token: invalid_grant", False),
    (b"\xff couldn't fetch token: invalid_grant\n", False),
    (b"x" * 8193 + b"couldn't fetch token: invalid_grant\n", False),
])
def test_ephemeral_auth_evidence_at_every_stream_split(message, expected):
    for split in range(min(len(message) + 1, 100)):
        evidence = backup.AuthEvidence()
        evidence.feed(message[:split])
        evidence.feed(message[split:])
        assert evidence.rejected is expected
        assert len(evidence.pending) <= 8192


def test_real_failure_is_classified_without_exposing_provider_bytes(case, capsys):
    options(case, authFail=True)
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    assert "oauth.invalid" not in output.out + output.err
    assert json.loads(output.out)["diagnostic"] == {"code":"authentication-rejected", "stage":"comparison"}


def test_oversized_stderr_overrides_earlier_auth_evidence_without_leaking(case, capsys):
    options(case, stderrOversized=True)
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    assert json.loads(output.out)["diagnostic"] == {"code":"capacity", "stage":"comparison"}


def test_unsafe_operation_directory_and_config_capacity_are_not_bypassed(case, capsys):
    case[1].chmod(0o755)
    with pytest.raises(backup.BackupError):
        request(case, "prepare")
    config = case[0] / ".pivan/artifact-backup/rclone.conf"
    config.write_bytes(b"#" * (1024 * 1024 + 1))
    assert backup.main(["--list-remotes"]) == 1
    assert json.loads(capsys.readouterr().out)["diagnostic"] == {"code":"capacity", "stage":"configuration"}


def test_other_remote_token_changes_are_not_merged(case):
    request(case, "prepare")
    request(case, "authenticate")
    snapshot = case[1] / "rclone.conf"
    snapshot.write_bytes(snapshot.read_bytes().replace(b"SYNTHETIC-other", b"SYNTHETIC-foreign"))
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG


@pytest.mark.parametrize("token", ['{\n  "access_token":"SYNTHETIC-new",\n  "refresh_token":"SYNTHETIC-refresh"\n  }', '{"access_token":"SYNTHETIC-new"}'])
def test_unsupported_multiline_or_lost_refresh_token_never_rewrites_config(case, token):
    request(case, "prepare")
    request(case, "authenticate")
    snapshot = case[1] / "rclone.conf"
    lines = snapshot.read_text().splitlines(keepends=True)
    lines = ["token = " + token + "\n" if "SYNTHETIC-refreshed" in line else line for line in lines]
    snapshot.write_text("".join(lines))
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG


def test_malformed_config_parser_never_echoes_credential_lines(case, capsys):
    config = case[0] / ".pivan/artifact-backup/rclone.conf"
    config.write_bytes(b"[fixture-drive]\nSECRET-credential-line\n")
    assert backup.main(["--recovery", "prepare", "--destination", "fixture-drive:folder", "--recovery-directory", str(case[1])]) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    assert json.loads(output.out)["diagnostic"] == {"code":"configuration", "stage":"configuration"}


def test_supported_complete_save_then_fresh_read_only_verification(case):
    assert request(case, "prepare") == {"prepared":True}
    assert request(case, "authenticate") == {"completed":True}
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG
    options(case, rotate=True)
    assert request(case, "finish") == {"accessVerified":True}
    actual = (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes()
    assert actual == CONFIG.replace(b"SYNTHETIC-before", b"SYNTHETIC-rotated")
    calls = [json.loads(line) for line in (case[2] / "calls.jsonl").read_text().splitlines()]
    assert any(call[:3] == ["config", "reconnect", "fixture-drive:"] for call in calls)
    assert any(call[:3] == ["lsjson", "fixture-drive:folder", "--stat"] for call in calls)
    assert not any(call[0] in ("copyto", "mkdir", "sync", "delete", "purge") for call in calls)
    # Verification processes use a fresh config pin, not the auth pin.
    assert all(call[call.index("--config") + 1] != str(case[1] / "rclone.conf") for call in calls if call[0] == "lsjson")
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize("problem", ["cancel", "unfinished", "changeSettings"])
def test_cancel_nonzero_unfinished_and_changed_settings_do_not_save(case, problem):
    request(case, "prepare")
    options(case, **{problem:True})
    if problem == "changeSettings":
        request(case, "authenticate")
    else:
        with pytest.raises(backup.BackupError):
            request(case, "authenticate")
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG


@pytest.mark.parametrize("problem", ["authFail", "networkFail", "notDirectory", "duplicate", "missing"])
def test_saved_credentials_are_not_backup_success_or_rollback_when_access_fails(case, problem):
    request(case, "prepare")
    request(case, "authenticate")
    options(case, **{problem:True})
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG.replace(b"SYNTHETIC-before", b"SYNTHETIC-refreshed")


@pytest.mark.parametrize("change", ["edit", "replace", "symlink", "permissions", "ancestor"])
def test_identity_content_and_permissions_races_refuse_stale_save(case, change):
    request(case, "prepare")
    request(case, "authenticate")
    config = case[0] / ".pivan/artifact-backup/rclone.conf"
    if change == "edit":
        config.write_bytes(CONFIG + b"# unrelated edit\n")
    elif change == "replace":
        replacement = config.with_suffix(".replacement")
        replacement.write_bytes(CONFIG)
        replacement.chmod(0o600)
        replacement.replace(config)
    elif change == "symlink":
        config.rename(config.with_suffix(".original"))
        config.symlink_to(config.with_suffix(".original"))
    elif change == "permissions":
        config.chmod(0o644)
    else:
        parent = config.parent
        parent.rename(parent.with_name("old"))
        parent.mkdir(mode=0o700)
        config.write_bytes(CONFIG)
        config.chmod(0o600)
    retained = config.read_bytes()
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    assert config.read_bytes() == retained


def test_no_browser_success_shortcut_and_wrong_binding_refuse(case):
    request(case, "prepare")
    with pytest.raises(backup.BackupError):
        request(case, "finish")
    root, directory, _ = case
    with pytest.raises(backup.BackupError):
        backup.recovery(root, SimpleNamespace(destination="fixture-drive:other", recovery_directory=str(directory), recovery="finish"))


@pytest.mark.parametrize("version", ["rclone v1.70.0", "rclone v1.76.0", "", "unknown"])
def test_unsupported_reconnect_version_fails_closed(case, version):
    options(case, version=version)
    with pytest.raises(backup.BackupError):
        request(case, "prepare")


def test_absent_shared_drive_key_is_preserved_when_supported_finish_adds_empty(case):
    config = case[0] / ".pivan/artifact-backup/rclone.conf"
    before = CONFIG.replace(b"team_drive =\n", b"")
    config.write_bytes(before)
    request(case, "prepare")
    request(case, "authenticate")
    pin = case[1] / "rclone.conf"
    pin.write_bytes(pin.read_bytes().replace(b"scope = drive\n", b"scope = drive\nteam_drive =\n"))
    assert request(case, "finish") == {"accessVerified":True}
    assert config.read_bytes() == before.replace(b"SYNTHETIC-before", b"SYNTHETIC-refreshed")


def test_private_auth_timeout_does_not_create_completion_receipt(case, monkeypatch):
    request(case, "prepare")
    run = backup.legacy.subprocess.run
    def timeout(args, **kwargs):
        if args[1:3] == ["config", "reconnect"]:
            raise subprocess.TimeoutExpired(args, 900)
        return run(args, **kwargs)
    monkeypatch.setattr(backup.legacy.subprocess, "run", timeout)
    with pytest.raises(subprocess.TimeoutExpired):
        request(case, "authenticate")
    assert not (case[1] / "completed").exists()
    assert (case[0] / ".pivan/artifact-backup/rclone.conf").read_bytes() == CONFIG


def test_ordinary_rotation_is_persisted_without_touching_other_settings(case):
    root = case[0]
    config = root / ".pivan/artifact-backup/rclone.conf"
    config.write_bytes(CONFIG.replace(b"SYNTHETIC-before", b"SYNTHETIC-refreshed"))
    options(case, rotate=True)
    with backup.client_for(root, "fixture-drive") as client:
        client.run("lsjson", "fixture-drive:folder", "--stat")
        client.run("lsjson", "fixture-drive:folder", "--stat")
    assert config.read_bytes() == CONFIG.replace(b"SYNTHETIC-before", b"SYNTHETIC-rotated")
