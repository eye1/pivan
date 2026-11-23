"""Corroborated native-copy proof; bulk numbers are injected, never real allocation."""
import json
import os
from pathlib import Path
import struct
import uuid

import pytest

import task_scratch_hygiene as hygiene
from task_scratch_categories import resolve
from test_scratch_hygiene import allocation, cargo, inject_bulk, justification, snapshot


SOURCE = "a" * 40 + ":" + "b" * 64


def executable(build=1):
    commands = (struct.pack("<2I16s4Q4I", 0x19, 72, b"__TEXT", 0x100000000, 4096,
                            0, 512, 7, 5, 0, 0)
                + struct.pack("<2I16s", 0x1b, 24, uuid.UUID(int=build).bytes))
    return (struct.pack("<8I", 0xfeedfacf, 0x100000c, 0, 2, 2, len(commands), 0, 0)
            + commands).ljust(512, b"\0")


def native(parent, index=1, build=1, source=SOURCE, declared=None, copy_path=None):
    run_id = str(uuid.UUID(int=index))
    run = parent / ("native-" + run_id)
    (run / "bin").mkdir(parents=True)
    (run / "bin/app").write_bytes(executable(build))
    (run / ".synthetic-smoke-run").write_text(run_id)
    data = dict(schemaVersion=1, runId=run_id, root=str(run), sourceIdentity=source,
                binarySha256=declared or (f"{build:064x}"))
    if copy_path:
        data["binarySource"] = copy_path
    (run / "receipt.json").write_text(json.dumps(data))
    return run


def native_bulk(monkeypatch):
    original = hygiene.sizes
    monkeypatch.setattr(hygiene, "sizes", lambda info: (61_000_000,) * 2 if info.st_size == 512 else original(info))


def group_justification(report):
    row = report["generatedGroups"][0]
    return json.dumps(dict(task=report["task"], groups=[dict(id=row["id"], snapshot=row["snapshot"],
                           reason="Exact binaries needed for isolated failure reproduction.")]))


@pytest.mark.parametrize("category", [None, "evidence", "disposable", "legacy"])
def test_native_group_positive_placement_and_read_only(allocation, monkeypatch, category):
    root, task, scratch = allocation
    parent = scratch if category is None else resolve(task, "disposable" if category == "legacy" else category, create=True)
    if category == "legacy":
        next(parent.glob(".pivan-category-*")).write_bytes(b"preserve-recovery-v1\n")
    for n in range(1, 4):
        native(parent, n)
    (parent / "screenshot.png").write_bytes(b"png".ljust(512, b"x"))
    (parent / "config.json").write_text("never read this capability token")
    native_bulk(monkeypatch)
    before = snapshot(root)
    report = hygiene.inspect(task)
    assert snapshot(root) == before
    assert report["complete"], report
    assert report["refuseClose"] == (category in (None, "evidence")), report
    group, = report["generatedGroups"]
    assert group["recognizedFiles"] == 3
    assert group["logicalBytes"] == group["allocatedBytes"] == 183_000_000
    assert all(member["path"].endswith("/bin/app") for member in group["members"])
    assert report == hygiene.inspect(task)
    text = hygiene.render(report)
    assert "NOT independently verified" in text and "capability token" not in text
    assert max(map(len, text.splitlines())) <= 220


@pytest.mark.parametrize("name", ["prepared-app", "release-app"])
@pytest.mark.parametrize("linked", [False, True])
def test_preparation_requires_explicit_observed_relationship(allocation, monkeypatch, name, linked):
    _, task, scratch = allocation
    (scratch / name).write_bytes(executable())
    for n in range(1, 3):
        native(scratch, n, copy_path=name if linked else None)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert report["complete"]
    group, = report["generatedGroups"]
    assert group["recognizedFiles"] == (3 if linked else 2)
    assert report["refuseClose"] == linked


def test_categories_builds_and_sparse_allocation_do_not_pool(allocation, monkeypatch):
    _, task, scratch = allocation
    disposable = resolve(task, "disposable", create=True)
    for n in range(1, 3):
        native(scratch, n)
        native(disposable, n)
        native(scratch, n + 10, build=2)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert report["complete"] and not report["refuseClose"]
    assert len(report["generatedGroups"]) == 3
    monkeypatch.setattr(hygiene, "sizes", lambda info: (1024**3, info.st_blocks * 512))
    assert not hygiene.inspect(task)["refuseClose"]


@pytest.mark.parametrize("case", ["ordinary", "magic", "uuid-only", "unsupported", "receipt-only", "missing-marker", "hardlink", "alias"])
def test_unproven_or_legitimate_files_never_prove_bulk(allocation, monkeypatch, case):
    root, task, scratch = allocation
    for n in range(1, 4):
        run = native(scratch, n)
        binary = run / "bin/app"
        if case == "ordinary":
            binary.write_bytes(b"ordinary evidence".ljust(512, b"x"))
        elif case == "magic":
            binary.write_bytes(b"\xcf\xfa\xed\xfe")
        elif case == "uuid-only":
            binary.write_bytes(uuid.UUID(int=1).bytes)
        elif case == "unsupported":
            binary.write_bytes(b"\x7fELF".ljust(512, b"x"))
        elif case == "receipt-only":
            binary.unlink()
        elif case == "missing-marker":
            (run / ".synthetic-smoke-run").unlink()
        elif case == "hardlink":
            os.link(binary, root / f"link-{n}")
        else:
            binary.rename(root / f"binary-{n}")
            binary.symlink_to(root / f"binary-{n}")
    native_bulk(monkeypatch)
    before = snapshot(root)
    report = hygiene.inspect(task)
    assert not report["generatedGroups"] and not report["refuseClose"], report
    assert snapshot(root) == before


@pytest.mark.parametrize("damage", ["json", "oversized", "run", "root", "source", "hash", "marker", "copy-escape", "copy-mismatch", "uuid-collision"])
def test_incoherent_provenance_cannot_refuse(allocation, monkeypatch, damage):
    _, task, scratch = allocation
    for n in range(1, 4):
        run = native(scratch, n)
    receipt = run / "receipt.json"
    data = json.loads(receipt.read_text())
    if damage in ("run", "root", "source", "hash"):
        data[{"run": "runId", "root": "root", "source": "sourceIdentity", "hash": "binarySha256"}[damage]] = "wrong"
    elif damage == "marker":
        (run / ".synthetic-smoke-run").write_text("other")
    elif damage.startswith("copy-"):
        data["binarySource"] = "../../private/prepared-app" if damage == "copy-escape" else "prepared-app"
        (scratch / "prepared-app").write_bytes(executable(2))
    elif damage == "uuid-collision":
        data["binarySha256"] = "c" * 64
    receipt.write_text("{" if damage == "json" else " " * 16385 if damage == "oversized" else json.dumps(data))
    native_bulk(monkeypatch)
    before = snapshot(scratch)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"], report
    assert snapshot(scratch) == before


@pytest.mark.parametrize("damage", ["header", "table", "count", "length", "alignment", "uuid", "duplicate-uuid", "segment", "sections", "no-uuid", "reserved", "entry"])
def test_malformed_supported_structure_is_unknown(allocation, monkeypatch, damage):
    _, task, scratch = allocation
    for n in range(1, 4):
        run = native(scratch, n)
    raw = bytearray(executable())
    if damage == "header":
        raw = raw[:16]
    elif damage == "table":
        struct.pack_into("<I", raw, 20, 2**32 - 1)
    elif damage == "count":
        struct.pack_into("<I", raw, 16, 500)
    elif damage == "length":
        struct.pack_into("<I", raw, 36, 2**32 - 1)
    elif damage == "alignment":
        struct.pack_into("<I", raw, 36, 71)
    elif damage == "uuid":
        raw[112:128] = b"\0" * 16
    elif damage == "duplicate-uuid":
        raw[128:152] = raw[104:128]
        struct.pack_into("<2I", raw, 16, 3, 120)
    elif damage == "segment":
        struct.pack_into("<Q", raw, 80, 2**64 - 1)
    elif damage == "sections":
        struct.pack_into("<I", raw, 96, 1)
    elif damage == "reserved":
        struct.pack_into("<I", raw, 28, 1)
    elif damage == "entry":
        struct.pack_into("<2IQ", raw, 104, 0x80000028, 24, 2**64 - 1)
    else:
        struct.pack_into("<I", raw, 104, 0x20)
    (run / "bin/app").write_bytes(raw)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"], report


@pytest.mark.parametrize("damage", [None, "task", "id", "snapshot", "addition", "removal", "replacement", "category", "metadata", "duplicate", "prefix", "reason", "control-reason", "extra", "empty", "too-many", "oversized"])
def test_exact_group_recovery_and_drift(allocation, monkeypatch, damage):
    _, task, scratch = allocation
    for n in range(1, 5):
        run = native(scratch, n)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    data = json.loads(group_justification(report))
    item = data["groups"][0]
    if damage in ("task", "id", "snapshot"):
        target, key = (data, "task") if damage == "task" else (item, damage)
        target[key] += "-stale"
    elif damage == "addition":
        native(scratch, 5)
    elif damage == "removal":
        (run / "bin/app").unlink()
    elif damage == "replacement":
        binary = run / "bin/app"
        binary.rename(run / "original")
        binary.write_bytes(executable())
    elif damage == "category":
        evidence = resolve(task, "evidence", create=True)
        run.rename(evidence / run.name)
        receipt = evidence / run.name / "receipt.json"
        updated = json.loads(receipt.read_text()); updated["root"] = str(receipt.parent)
        receipt.write_text(json.dumps(updated))
    elif damage == "metadata":
        receipt = run / "receipt.json"
        receipt.write_text(receipt.read_text() + " ")
    elif damage == "duplicate":
        data["groups"].append(item)
    elif damage == "prefix":
        item["id"] = "."
    elif damage == "reason":
        item["reason"] = "too short"
    elif damage == "control-reason":
        item["reason"] += "\u0085"
    elif damage == "extra":
        data["bypass"] = True
    elif damage == "empty":
        data["groups"] = []
    elif damage == "too-many":
        data["groups"] *= 21
    raw = " " * 16385 if damage == "oversized" else json.dumps(data)
    before = snapshot(scratch)
    current = hygiene.inspect(task, recovery_justification=raw)
    assert snapshot(scratch) == before
    assert current["complete"], current
    assert current["justificationStatus"] == ("valid" if damage is None else "invalid"), current
    assert current["refuseClose"] == (damage is not None), current


def test_exact_group_does_not_waive_other_tree_or_group(allocation, monkeypatch):
    _, task, scratch = allocation
    for n in range(1, 4):
        native(scratch, n)
        native(scratch, n + 10, build=2)
    cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    data = json.loads(group_justification(report))
    data["allocations"] = json.loads(justification(report))["allocations"]
    current = hygiene.inspect(task, recovery_justification=json.dumps(data))
    assert current["justificationStatus"] == "valid" and current["refuseClose"]
    assert len([r for r in current["findings"] if r["severity"] == "obvious-misclassification"]) == 1


@pytest.mark.parametrize("limits", [dict(entries=1), dict(directoryEntries=1), dict(depth=0), dict(probeBytes=1),
                                    dict(probeFileBytes=16), dict(seconds=0), dict(findings=0), dict(candidates=0), dict(members=2)])
def test_native_finite_limits_disable_refusal(allocation, monkeypatch, limits):
    _, task, scratch = allocation
    for n in range(1, 4):
        native(scratch, n)
    native_bulk(monkeypatch)
    before = snapshot(scratch)
    report = hygiene.inspect(task, limits=limits)
    assert not report["complete"] and not report["refuseClose"], report
    assert hygiene.exit_code(report) == 3
    assert snapshot(scratch) == before


@pytest.mark.parametrize("count", [36, 129])
def test_incident_sized_members_fit_but_default_member_bound_is_incomplete(allocation, monkeypatch, count):
    _, task, scratch = allocation
    for n in range(1, count + 1):
        native(scratch, n)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert report["complete"] == (count == 36), report
    assert report["refuseClose"] == (count == 36)
    if count == 129:
        assert report["omittedGeneratedGroups"] == 1 and report["omittedMembers"] == count
    else:
        assert report["generatedGroups"][0]["recognizedFiles"] == count
        assert report["omittedLargest"] > 0


def test_unrelated_evidence_is_not_part_of_exact_group_recovery(allocation, monkeypatch):
    _, task, scratch = allocation
    parent = cargo(scratch / "target/debug")
    for n in range(1, 4):
        native(parent, n)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert report["generatedGroups"][0]["recognizedFiles"] == 3
    raw = group_justification(report)
    (parent / "diagnostic.log").write_text("unrelated evidence remains outside the recovery declaration")
    current = hygiene.inspect(task, recovery_justification=raw)
    assert current["justificationStatus"] == "valid" and not current["refuseClose"]
    assert current["generatedGroups"][0]["allocatedBytes"] == 183_000_000


def test_shared_candidate_limit_and_member_limit(allocation, monkeypatch):
    _, task, scratch = allocation
    cargo(scratch / "target/debug")
    for n in range(1, 4):
        native(scratch, n)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task, limits=dict(candidates=1))
    assert not report["complete"] and not report["refuseClose"]
    assert any("candidate-output-limit" in row["detail"] for row in report["findings"])


def test_native_relative_path_output_bound_is_unknown(allocation, monkeypatch):
    _, task, scratch = allocation
    native(scratch)
    # macOS PATH_MAX can be lower than the diagnostic's relative output cap.
    # Construct through descriptors, exactly as the scanner traverses it.
    fd = os.open(scratch, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for _ in range(5):
            name = "x" * 220
            os.mkdir(name, dir_fd=fd)
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
    finally:
        os.close(fd)
    native_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"]
    assert any("relative-path-output-limit" in row["detail"] for row in report["findings"])


def test_native_durable_file_identity_unavailable_is_unknown(allocation, monkeypatch):
    _, task, scratch = allocation
    native(scratch)
    original = hygiene.identities.descriptor
    def descriptor(fd):
        import stat
        if stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("fixture birth identity unavailable")
        return original(fd)
    monkeypatch.setattr(hygiene.identities, "descriptor", descriptor)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"]


@pytest.mark.parametrize("name", ["receipt.json", ".synthetic-smoke-run"])
@pytest.mark.parametrize("kind", ["symlink", "hardlink"])
def test_provenance_aliases_are_not_opened(allocation, monkeypatch, name, kind):
    root, task, scratch = allocation
    for n in range(1, 4):
        run = native(scratch, n)
        path = run / name
        outside = root / f"unread-{n}"
        if kind == "symlink":
            path.rename(outside)
            path.symlink_to(outside)
        else:
            os.link(path, outside)
    native_bulk(monkeypatch)
    before = snapshot(root)
    report = hygiene.inspect(task)
    assert not report["generatedGroups"] and not report["refuseClose"]
    assert snapshot(root) == before


@pytest.mark.parametrize("replacement", ["bin/app", "receipt.json", ".synthetic-smoke-run"])
def test_native_probe_replacement_is_unknown(allocation, monkeypatch, replacement):
    _, task, scratch = allocation
    run = native(scratch)
    original = hygiene.Scan.probe
    def probe(scan, fd, name, info, amount):
        if name == Path(replacement).name:
            path = run / replacement
            path.rename(run / "old")
            path.write_bytes(b"replacement")
        return original(scan, fd, name, info, amount)
    monkeypatch.setattr(hygiene.Scan, "probe", probe)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"]
