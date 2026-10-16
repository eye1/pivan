import hashlib
import importlib.util
from pathlib import Path
import time

import pytest

PATH = Path(__file__).parents[2] / "runtime/agent/rh-artifact-folder-backup.py"
spec = importlib.util.spec_from_file_location("folder_backup", PATH)
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


def row(name, content):
    return {"Name": name, "Path": name, "IsDir": False, "Size": len(content), "Hashes": {"md5": hashlib.md5(content).hexdigest()}}


class Drive:
    def __init__(self):
        self.files = {}
        self.calls = []
        self.after_copy = lambda: None

    def run(self, *args):
        self.calls.append(args)
        if args[0] == "listremotes":
            return '[{"name":"drive","type":"drive","source":"file"}]'
        assert args[0] == "copyto"
        assert args[3:] == ("--checksum", "--ignore-times", "--no-traverse")
        assert "--immutable" not in args
        self.files[args[2]] = row(args[2].split("/")[-1], Path(args[1]).read_bytes())
        self.after_copy()
        return ""

    def lookup(self, alias, parts):
        return self.files.get(alias + ":" + "/".join(parts))


def test_recursive_replace_skip_and_remote_only_survives(tmp_path):
    artifacts = tmp_path / "artifacts/build/target/tmp"
    artifacts.mkdir(parents=True)
    (artifacts / "any extension.λ!").write_bytes(b"new")
    (tmp_path / "artifacts/.hidden").write_bytes(b"secret")
    (tmp_path / "artifacts/link").symlink_to(tmp_path / "outside")
    (tmp_path / "outside").write_bytes(b"outside")
    drive = Drive()
    key = "drive:folder/build/target/tmp/any extension.λ!"
    drive.files[key] = row("any extension.λ!", b"old")
    drive.files["drive:folder/remote-only"] = row("remote-only", b"keep")
    result = backup.transfer(tmp_path, "drive:folder", drive)
    assert result == {"verified": 1, "identical": 0, "uploaded": 0, "replaced": 1, "excluded": 2}
    assert backup.transfer(tmp_path, "drive:folder", drive)["identical"] == 1
    assert len([c for c in drive.calls if c[0] == "copyto"]) == 1
    assert "drive:folder/remote-only" in drive.files


def test_missing_empty_artifacts_are_noop_and_root_symlink_refuses(tmp_path):
    drive = Drive()
    assert backup.transfer(tmp_path, "drive:folder", drive)["verified"] == 0
    (tmp_path / "artifacts").mkdir()
    assert backup.transfer(tmp_path, "drive:folder", drive)["verified"] == 0
    (tmp_path / "artifacts").rmdir()
    (tmp_path / "elsewhere").mkdir()
    (tmp_path / "artifacts").symlink_to(tmp_path / "elsewhere")
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert isinstance(failure.value.__cause__, OSError)


@pytest.mark.parametrize("destination", ["drive:", "drive:/root", "drive:../escape", ":drive:folder", "drive:.secret", "drive:folder/../x", "drive:folder//x", "drive:folder:bad", "/local"])
def test_invalid_destination(destination):
    with pytest.raises(backup.BackupError):
        backup.target(destination)


@pytest.mark.parametrize("hashes", [{}, {"md5": "invalid"}, {"MD5": "0" * 32, "md5": "0" * 32}])
def test_unknown_remote_hash_never_authorizes_overwrite(tmp_path, hashes):
    (tmp_path / "artifacts").mkdir()
    (tmp_path / "artifacts/file").write_bytes(b"new")
    drive = Drive()
    drive.files["drive:folder/file"] = {**row("file", b"old"), "Hashes": hashes}
    with pytest.raises(backup.BackupError):
        backup.transfer(tmp_path, "drive:folder", drive)
    assert not any(c[0] == "copyto" for c in drive.calls)


def test_observed_change_after_transfer_retains_effect_without_success(tmp_path):
    (tmp_path / "artifacts").mkdir()
    source = tmp_path / "artifacts/file"
    source.write_bytes(b"before")
    drive = Drive()
    drive.after_copy = lambda: source.write_bytes(b"after")
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert "changed" in str(failure.value.__cause__)
    assert failure.value.counts["uploaded"] == 1
    assert "drive:folder/file" in drive.files


def test_earlier_file_modified_during_later_copy_is_not_current_success(tmp_path):
    (tmp_path / "artifacts").mkdir()
    first = tmp_path / "artifacts/a"
    first.write_bytes(b"a")
    (tmp_path / "artifacts/b").write_bytes(b"b")
    drive = Drive()
    def mutate():
        if "drive:folder/b" in drive.files:
            first.write_bytes(b"changed")
    drive.after_copy = mutate
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert "tree changed" in str(failure.value.__cause__)
    assert failure.value.counts["uploaded"] == 2


def test_local_case_collision_and_fifo_exclusion(tmp_path):
    import os
    root = tmp_path / "artifacts"
    root.mkdir()
    os.mkfifo(root / "fifo")
    counts = {"excluded": 0}
    assert list(backup.selected_files(tmp_path, time.monotonic() + 10, counts)) == []
    assert counts["excluded"] == 1
    (root / "A").write_bytes(b"a")
    (root / "a").write_bytes(b"b")
    if len(list(root.iterdir())) == 3:  # case-sensitive filesystem fixture
        with pytest.raises(backup.BackupError, match="case-colliding"):
            list(backup.selected_files(tmp_path, time.monotonic() + 10, counts))


@pytest.fixture
def process_case(tmp_path, monkeypatch):
    import os
    import subprocess
    import sys
    import json
    import shutil
    root = (tmp_path / "workspace").resolve()
    root.mkdir()
    subprocess.run(["git", "init", str(root)], check=True, capture_output=True)
    (root / ".gitignore").write_text("/artifacts/\n/.pivan/artifact-backup/\n")
    private = root / ".pivan/artifact-backup"
    private.mkdir(parents=True, mode=0o700)
    config = private / "rclone.conf"
    config.write_text("# Pivan artifact folder offline fixture\n")
    config.chmod(0o600)
    (private / "fake-remote.json").write_text(json.dumps({"files": {"folder/remote-only": b"keep".hex()}}))
    binary = tmp_path / "bin"
    binary.mkdir()
    fixture = Path(__file__).parents[1] / "fixtures/artifact_folder_rclone.py"
    fake = binary / "rclone"
    fake.write_text("#!" + sys.executable + "\n" + fixture.read_text().split("\n", 1)[1])
    fake.chmod(0o700)
    monkeypatch.setenv("PATH", str(binary) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("RCLONE_DRIVE_TOKEN", "must-not-be-inherited")
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    (root / "artifacts/build/tmp").mkdir(parents=True)
    (root / "artifacts/build/tmp/file.anything").write_bytes(b"new")
    return root, private


def test_actual_process_replacement_verification_safe_discovery_and_secret_suppression(process_case, capsys):
    import json
    root, private = process_case
    assert backup.main(["--list-remotes"]) == 0
    assert json.loads(capsys.readouterr().out)["result"]["aliases"] == ["fixture-drive"]
    args = ["--destination", "fixture-drive:folder"]
    assert backup.main(args) == 0
    assert json.loads(capsys.readouterr().out)["result"]["uploaded"] == 1
    (root / "artifacts/build/tmp/file.anything").write_bytes(b"edited")
    assert backup.main(args) == 0
    assert json.loads(capsys.readouterr().out)["result"]["replaced"] == 1
    assert backup.main(args) == 0
    assert json.loads(capsys.readouterr().out)["result"]["identical"] == 1
    state = private / "fake-remote.json"
    data = json.loads(state.read_text())
    assert data["files"]["folder/remote-only"] == b"keep".hex()
    data["authFail"] = True
    state.write_text(json.dumps(data))
    assert backup.main(args) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    assert json.loads(output.out)["ok"] is False


@pytest.mark.parametrize("problem", ["duplicate", "missingHash"])
def test_actual_process_ambiguous_or_unknown_verification_refuses(process_case, capsys, problem):
    import json
    _, private = process_case
    path = private / "fake-remote.json"
    value = json.loads(path.read_text())
    value[problem] = True
    value["files"]["folder/build/tmp/file.anything"] = b"old".hex()
    path.write_text(json.dumps(value))
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    assert json.loads(capsys.readouterr().out)["result"]["replaced"] == 0
    assert not any(json.loads(line)[0] == "copyto" for line in (private / "fake-calls.jsonl").read_text().splitlines())


def test_safe_alias_inventory_only():
    drive = Drive()
    drive.run = lambda *args: '[{"name":"safe","type":"drive","source":"file"},{"name":"other","type":"s3","source":"file"},{"name":"env","type":"drive","source":"environment"}]'
    assert backup.aliases(drive) == ["safe"]
