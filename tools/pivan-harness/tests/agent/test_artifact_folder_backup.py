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


class Drive(backup.legacy.Rclone):
    def __init__(self):
        self.files = {}
        self.calls = []
        self.after_copy = lambda: None

    def run(self, *args):
        self.calls.append(args)
        if args[0] == "listremotes":
            return '[{"name":"drive","type":"drive","source":"file"}]'
        if args[0] == "lsjson":
            import json
            prefix = args[1] + ("" if args[1].endswith(":") else "/")
            rows = {}
            for path, value in self.files.items():
                if path.startswith(prefix):
                    relative = path[len(prefix):]
                    name = relative.split("/")[0]
                    rows[name] = {"Name": name, "Path": name, "IsDir": True} if "/" in relative else value
            return json.dumps(list(rows.values()))
        assert args[0] == "copyto"
        assert args[3:] == ("--checksum", "--ignore-times", "--no-traverse")
        assert "--immutable" not in args
        self.files[args[2]] = row(args[2].split("/")[-1], Path(args[1]).read_bytes())
        self.after_copy()
        return ""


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
    assert isinstance(failure.value.__cause__.__cause__, OSError)
    assert failure.value.diagnostic == {"code": "local-input", "stage": "selection"}
    assert failure.value.counts["uploaded"] == 0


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
    assert failure.value.diagnostic == {"code": "local-mutation", "stage": "selection"}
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


@pytest.mark.parametrize("problem,code,stage", [
    ("authFail", "remote-operation", "comparison"),
    ("oversized", "capacity", "comparison"),
    ("duplicate", "verification", "comparison"),
    ("missingHash", "verification", "comparison"),
    ("emptyVersion", "dependency", "dependency"),
])
def test_process_failure_diagnostic_is_curated_and_recovery_is_verified(process_case, capsys, problem, code, stage):
    import json
    _, private = process_case
    state = private / "fake-remote.json"
    data = json.loads(state.read_text())
    data[problem] = True
    data["files"]["folder/build/tmp/file.anything"] = b"old".hex()
    state.write_text(json.dumps(data))
    args = ["--destination", "fixture-drive:folder"]
    assert backup.main(args) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    payload = json.loads(output.out)
    assert payload["diagnostic"] == {"code": code, "stage": stage}
    assert payload["ok"] is False
    data.pop(problem)
    state.write_text(json.dumps(data))
    assert backup.main(args) == 0
    assert json.loads(capsys.readouterr().out)["result"]["verified"] == 1


def test_actual_helper_does_not_duplicate_native_cadence(process_case, capsys):
    import json
    root, private = process_case
    args = ["--destination", "fixture-drive:folder"]
    assert backup.main(args) == 0
    assert json.loads(capsys.readouterr().out)["result"]["uploaded"] == 1
    (root / "artifacts/build/tmp/file.anything").write_bytes(b"new queued work")
    assert backup.main(args) == 0
    result = json.loads(capsys.readouterr().out)["result"]
    assert not result.get("deferred")
    assert result["verified"] == result["replaced"] == 1
    assert json.loads((private / "fake-remote.json").read_text())["files"]["folder/build/tmp/file.anything"] == b"new queued work".hex()


def test_safe_alias_inventory_only():
    drive = Drive()
    drive.run = lambda *args: '[{"name":"safe","type":"drive","source":"file"},{"name":"other","type":"s3","source":"file"},{"name":"env","type":"drive","source":"environment"}]'
    assert backup.aliases(drive) == ["safe"]


def process_run(root, private):
    """Exercise the real subprocess seam and retain only this run's commands."""
    import json
    log = private / "fake-calls.jsonl"
    log.write_text("")
    with backup.client_for(root) as client:
        result = backup.transfer(root, "fixture-drive:folder", client)
    return result, [json.loads(line) for line in log.read_text().splitlines()]


@pytest.fixture
def content_io(monkeypatch):
    """Count real identity reads/writes, excluding the separate private config pin."""
    counts = {"reads": 0, "read_bytes": 0, "snapshot_bytes": 0}
    identity = backup.legacy.identity

    class Reader:
        def __init__(self, source):
            self.source = source
        def fileno(self):
            return self.source.fileno()
        def read(self, length):
            block = self.source.read(length)
            counts["read_bytes"] += len(block)
            return block

    class Writer:
        def __init__(self, destination):
            self.destination = destination
        def write(self, block):
            counts["snapshot_bytes"] += len(block)
            return self.destination.write(block)

    def measured(source, destination=None):
        counts["reads"] += 1
        return identity(Reader(source), Writer(destination) if destination is not None else None)

    monkeypatch.setattr(backup.legacy, "identity", measured)
    return counts


@pytest.mark.parametrize("nested,count,directories,content", [(True, 27, 15, b"old"), (False, 96, 3, b"old"), (False, 1, 3, b"x" * (8 * 1024 * 1024))], ids=["nested27", "same96", "large8MiB"])
def test_process_inventory_scales_by_directory_pass_not_file(process_case, content_io, nested, count, directories, content):
    import collections
    import json
    root, private = process_case
    (root / "artifacts/build/tmp/file.anything").unlink()
    names = [f"E0005/T{t:04}/dir{d}/file{f}.bin" for t in range(1, 4) for d in range(3) for f in range(3)] if nested else [f"same/file{i:03}.bin" for i in range(count)]
    for name in names:
        path = root / "artifacts" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def run(copies, identical, uploaded=0, replaced=0, selected=count):
        for key in content_io:
            content_io[key] = 0
        result, calls = process_run(root, private)
        assert content_io == dict(reads=3 * selected + copies, read_bytes=(3 * selected + copies) * len(content), snapshot_bytes=copies * len(content))
        listings = collections.Counter(c[1] for c in calls if c[0] == "lsjson")
        assert sum(listings.values()) <= 2 * directories
        assert max(listings.values()) <= 2
        assert len([c for c in calls if c[0] == "copyto"]) == copies
        assert result == dict(verified=selected, identical=identical, uploaded=uploaded, replaced=replaced, excluded=0)
        return sum(listings.values())

    # Missing components are cached during comparison, but must be re-read after
    # all copies. First upload therefore needs fewer comparison directories.
    assert run(count, 0, uploaded=count) == directories + 2
    for _ in range(2):
        assert run(0, count) == 2 * directories
    (root / "artifacts" / names[0]).write_bytes(b"y" * len(content))  # same size, new MD5
    assert run(1, count - 1, replaced=1) == 2 * directories
    new = (root / "artifacts" / names[0]).with_name("new.λ!.bin")
    new.write_bytes(content)
    assert run(1, count, uploaded=1, selected=count + 1) == 2 * directories
    new.unlink()
    assert run(0, count) == 2 * directories
    files = json.loads((private / "fake-remote.json").read_text())["files"]
    assert files["folder/remote-only"] == b"keep".hex()
    assert "folder/" + str(new.relative_to(root / "artifacts")) in files


@pytest.mark.parametrize("problem", ["duplicate", "caseCollision", "missingHash", "multipleHash", "wrongHash"])
def test_process_final_inventory_is_fresh_after_effects(process_case, capsys, problem):
    import json
    _, private = process_case
    state = private / "fake-remote.json"
    data = json.loads(state.read_text())
    data["afterCopy"] = [problem]
    state.write_text(json.dumps(data))
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    result = json.loads(capsys.readouterr().out)
    assert result["ok"] is False
    assert result["result"]["uploaded"] == 1
    assert result["result"]["verified"] == 0
    assert result["diagnostic"] == {"code": "verification", "stage": "verification"}
    assert "folder/build/tmp/file.anything" in json.loads(state.read_text())["files"]


def test_process_partial_copy_failure_retains_known_effects(process_case, capsys):
    import json
    root, private = process_case
    (root / "artifacts/z").write_bytes(b"second")
    state = private / "fake-remote.json"
    data = json.loads(state.read_text())
    data["failCopy"] = 2
    state.write_text(json.dumps(data))
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    result = json.loads(capsys.readouterr().out)
    assert result["result"] == dict(verified=0, identical=0, uploaded=1, replaced=0, excluded=0)
    assert result["diagnostic"] == {"code": "remote-operation", "stage": "copy"}
    files = json.loads(state.read_text())["files"]
    assert "folder/build/tmp/file.anything" in files
    assert "folder/z" not in files


@pytest.mark.parametrize("existing", [None, b"old", b"before"])
def test_mutation_between_hash_and_pre_effect_check_refuses_copy(tmp_path, existing):
    (tmp_path / "artifacts").mkdir()
    source = tmp_path / "artifacts/file"
    source.write_bytes(b"before")
    drive = Drive()
    if existing is not None:
        drive.files["drive:folder/file"] = row("file", existing)
    listing = drive.listing
    def mutate(remote):
        source.write_bytes(b"mutate")
        return listing(remote)
    drive.listing = mutate
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert "changed" in str(failure.value.__cause__)
    assert failure.value.counts == dict(verified=0, identical=0, uploaded=0, replaced=0, excluded=0)
    assert not any(c[0] == "copyto" for c in drive.calls)


def test_mutation_during_lazy_snapshot_refuses_before_effect(tmp_path, monkeypatch):
    (tmp_path / "artifacts").mkdir()
    source = tmp_path / "artifacts/file"
    source.write_bytes(b"before")
    identity = backup.legacy.identity
    class MutatingDestination:
        def __init__(self, destination):
            self.destination = destination
        def write(self, block):
            self.destination.write(block)
            source.write_bytes(b"different-length")
    def mutate(stream, destination=None):
        return identity(stream, MutatingDestination(destination) if destination is not None else None)
    monkeypatch.setattr(backup.legacy, "identity", mutate)
    drive = Drive()
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert "changed while reading" in str(failure.value.__cause__)
    assert failure.value.counts["uploaded"] == 0
    assert not any(c[0] == "copyto" for c in drive.calls)


def test_inventory_rejects_nondirectory_ancestor_before_copy(tmp_path):
    (tmp_path / "artifacts/sub").mkdir(parents=True)
    (tmp_path / "artifacts/sub/file").write_bytes(b"new")
    drive = Drive()
    drive.files["drive:folder/sub"] = row("sub", b"not a directory")
    with pytest.raises(backup.PartialTransferError) as failure:
        backup.transfer(tmp_path, "drive:folder", drive)
    assert "ancestor" in str(failure.value.__cause__)
    assert not any(c[0] == "copyto" for c in drive.calls)


def test_inventory_capacity_is_finite_and_cached_rows_do_not_relist():
    drive = Drive()
    inventory = backup.FolderInventory(drive)
    assert inventory.listing("drive:") == {}
    assert inventory.listing("drive:") == {}
    assert len(drive.calls) == 1
    inventory.bytes = 16 * 1024 * 1024
    with pytest.raises(backup.BackupError, match="capacity"):
        inventory.listing("drive:folder")


def test_process_listing_output_capacity_refuses_without_copy(process_case, capsys):
    import json
    _, private = process_case
    state = private / "fake-remote.json"
    data = json.loads(state.read_text())
    data["oversized"] = True
    state.write_text(json.dumps(data))
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    output = capsys.readouterr()
    assert len(output.out) < 1000
    assert json.loads(output.out)["result"]["uploaded"] == 0
    assert not any(json.loads(line)[0] == "copyto" for line in (private / "fake-calls.jsonl").read_text().splitlines())


def test_folder_process_timeout_is_bounded_and_redacted(monkeypatch):
    import io
    class Process:
        stdout = io.BytesIO()
        stderr = io.BytesIO(b"SECRET-provider-error")
        killed = False
        def wait(self, timeout=None):
            if timeout is not None:
                assert timeout == 300
                raise backup.legacy.subprocess.TimeoutExpired("rclone", timeout)
            return 1
        def kill(self):
            self.killed = True
    process = Process()
    monkeypatch.setattr(backup.legacy.subprocess, "Popen", lambda *a, **kw: process)
    client = object.__new__(backup.FolderRclone)
    client.executable, client.config, client.environment = "rclone", Path("fixture.conf"), {}
    with pytest.raises(backup.BackupError, match="timed out") as failure:
        client.run("lsjson", "drive:")
    assert process.killed
    assert "SECRET" not in str(failure.value)
    assert failure.value.code == "timeout"


def test_configuration_and_dependency_diagnostics_do_not_disclose_secrets(process_case, capsys, monkeypatch):
    import json
    _, private = process_case
    config = private / "rclone.conf"
    config.write_text("SECRET-private-config")
    config.chmod(0o644)
    assert backup.main(["--list-remotes"]) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    assert json.loads(output.out)["diagnostic"] == {"code": "configuration", "stage": "configuration"}
    config.chmod(0o600)
    monkeypatch.setattr(backup.legacy.shutil, "which", lambda _: None)
    assert backup.main(["--list-remotes"]) == 1
    assert json.loads(capsys.readouterr().out)["diagnostic"] == {"code": "dependency", "stage": "dependency"}


def test_confirmed_copy_counts_survive_later_credential_persistence_refusal(process_case, capsys, monkeypatch):
    import json
    _, private = process_case
    persist = backup.credentials.Pin.persist
    def refuse_after_copy(pin, remote):
        calls = [json.loads(line) for line in (private / "fake-calls.jsonl").read_text().splitlines()]
        if calls and calls[-1][0] == "copyto":
            raise OSError("SECRET-synthetic-credential-save-failure")
        return persist(pin, remote)
    monkeypatch.setattr(backup.credentials.Pin, "persist", refuse_after_copy)
    assert backup.main(["--destination", "fixture-drive:folder"]) == 1
    output = capsys.readouterr()
    assert "SECRET" not in output.out + output.err
    value = json.loads(output.out)
    assert value["result"]["uploaded"] == 1
    assert value["result"]["verified"] == 0
    assert value["diagnostic"] == {"code":"configuration", "stage":"configuration"}


def test_traversal_depth_and_deadline_refuse(tmp_path):
    (tmp_path / "artifacts").mkdir()
    (tmp_path / "artifacts/file").write_bytes(b"new")
    with pytest.raises(backup.BackupError, match="deadline"):
        list(backup.selected_files(tmp_path, time.monotonic() - 1, {"excluded": 0}))
    with pytest.raises(backup.BackupError, match="depth"):
        list(backup.walk(-1, ("deep",) * 129, time.monotonic() + 10, {"excluded": 0}))
