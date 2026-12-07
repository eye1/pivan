import json
import os
from pathlib import Path
import stat
import subprocess
import sys

import pytest

import task_scratch_hygiene as hygiene
from task_scratch_categories import resolve, verify, receipt_name
from task_scratch import task_scratch_path


@pytest.fixture
def allocation(tmp_path):
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    scratch = task_scratch_path(task, create=True)
    return tmp_path, task, scratch


def cargo(base):
    (base / "deps").mkdir(parents=True)
    (base / ".fingerprint").mkdir()
    for n in range(3):
        (base / "deps" / f"libexample-{n:016x}.rlib").write_bytes(b"!<arch>\n" + b"fixture-object" * 20)
    return base


def node(base):
    base.mkdir(parents=True)
    packages = {}
    for name in ("one", "two", "@scope/three"):
        package = base / name
        package.mkdir(parents=True)
        (package / "package.json").write_text(json.dumps(dict(name=name, version="1.2.3")))
        (package / "index.js").write_text("module.exports = 'installed fixture';\n")
        packages["node_modules/" + name] = dict(version="1.2.3")
    (base / ".package-lock.json").write_text(json.dumps(dict(lockfileVersion=3, packages=packages)))
    return base


def make_advisory_bulk(parent):
    paths = (parent / "rust-tools", parent / "python-tools", parent / "Staged.app")
    home, venv, app = paths
    (home / "registry").mkdir(parents=True)
    (home / ".package-cache").touch()
    venv.mkdir()
    (venv / "pyvenv.cfg").write_text("home = fixture")
    (app / "Contents/build").mkdir(parents=True)
    (app / "Contents/build/binary").write_bytes(b"fixture")
    return paths


def placement_findings(report):
    return {row["path"]: row for row in report["findings"] if row["code"] == "rebuildable-bulk-outside-disposable"}


@pytest.mark.parametrize("category", [None, "evidence", "disposable"])
def test_recognized_bulk_placement_is_topmost_and_advisory(allocation, category):
    _, task, scratch = allocation
    parent = resolve(task, category, create=True) if category else scratch
    paths = make_advisory_bulk(parent)
    before = snapshot(scratch)
    report = hygiene.inspect(task)
    assert snapshot(scratch) == before
    assert hygiene.exit_code(report) == 0 and not report["refuseClose"]
    findings = placement_findings(report)
    assert set(findings) == ({str(p.relative_to(scratch)) for p in paths} if category != "disposable" else set())
    for path in paths if category != "disposable" else ():
        entry = findings[str(path.relative_to(scratch))]
        allocated = sum(f.stat().st_blocks * 512 for f in path.rglob("*") if f.is_file())
        assert entry["severity"] == "warning" and f"{allocated} allocated bytes" in entry["detail"]
    assert {row["classification"] for row in report["allocations"]} == {
        f"verified-{category}" if category else "default-unclassified"
    }


def test_placement_warnings_cannot_exhaust_required_finding_budget(allocation, monkeypatch):
    _, task, scratch = allocation
    make_advisory_bulk(scratch)
    advisory = hygiene.inspect(task, limits={"findings": 1})
    assert advisory["complete"] and hygiene.exit_code(advisory) == 0
    assert len(placement_findings(advisory)) == 1 and advisory["omittedFindings"] == 2

    cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    monkeypatch.setattr(hygiene, "ATTENTION", float("inf"))
    guarded = hygiene.inspect(task, limits={"findings": 1})
    assert guarded["complete"] and hygiene.exit_code(guarded) == 2
    assert not placement_findings(guarded) and guarded["omittedFindings"] == 4


def test_incomplete_placement_warning_reports_visited_lower_bound(allocation):
    _, task, scratch = allocation
    make_advisory_bulk(scratch)
    report = hygiene.inspect(task, limits={"entries": 2})
    assert hygiene.exit_code(report) == 3 and not report["refuseClose"]
    assert "visited lower bound" in placement_findings(report)["Staged.app"]["detail"]


def inject_bulk(monkeypatch):
    original = hygiene.sizes
    def measured(info):
        return (64 * 1024 * 1024,) * 2 if info.st_size else original(info)
    monkeypatch.setattr(hygiene, "sizes", measured)


def snapshot(root):
    result = {}
    for path in sorted(root.rglob("*")):
        info = path.lstat()
        result[str(path.relative_to(root))] = (info.st_ino, info.st_mode, info.st_size,
                                               info.st_mtime_ns, info.st_ctime_ns,
                                               path.read_bytes() if stat.S_ISREG(info.st_mode) else None)
    return result


@pytest.mark.parametrize("producer", [cargo, node])
@pytest.mark.parametrize("category", [None, "evidence", "disposable", "hold", "broken"])
def test_positive_generated_content_and_classification(allocation, monkeypatch, producer, category):
    root, task, scratch = allocation
    parent = scratch
    if category:
        parent = resolve(task, "disposable" if category in ("hold", "broken") else category, create=True)
    producer(parent / ("target/debug" if producer is cargo else "node_modules"))
    if category == "hold":
        proof = verify(task, "disposable")
        (parent / (".pivan-category-" + proof["marker"]["name"])).write_bytes(b"preserve-recovery-v1\n")
    if category == "broken":
        (root / "scratch.noindex/.pivan-maintenance" / receipt_name(task, "disposable")).write_text("malformed")
    inject_bulk(monkeypatch)
    before = snapshot(root)
    report = hygiene.inspect(task, root)
    assert snapshot(root) == before
    assert report["refuseClose"] == (category in (None, "evidence")), report
    assert len(report["generatedTrees"]) == 1, report
    assert report["generatedTrees"][0]["recognizedFiles"] == 3
    if category == "hold":
        assert report["generatedTrees"][0]["classification"] == "verified-disposable"
        assert any(r["code"] == "legacy-recovery-marker" and "no retention effect" in r["detail"] for r in report["findings"])
    if category == "broken":
        assert hygiene.exit_code(report) == 3
    elif category in (None, "evidence"):
        assert hygiene.exit_code(report) == 2
    else:
        assert hygiene.exit_code(report) == 0


@pytest.mark.parametrize("producer", [cargo, node])
def test_small_real_generated_fixtures_are_warning_only(allocation, producer):
    root, task, scratch = allocation
    producer(scratch / ("target/debug" if producer is cargo else "node_modules"))
    report = hygiene.inspect(task)
    assert report["complete"] and not report["refuseClose"], report
    assert report["generatedTrees"][0]["allocatedBytes"] < hygiene.SUBSTANTIAL


@pytest.mark.parametrize("name", ["target", "node_modules", "fixtures", "reproduction", "evidence"])
def test_source_manifests_legitimate_evidence_names_and_size_never_prove_bulk(allocation, monkeypatch, name):
    _, task, scratch = allocation
    target = scratch / name
    target.mkdir()
    for filename, text in (("Cargo.toml", "[package]\nname='source'"), ("Cargo.lock", "version=3"),
                           ("package.json", '{"name":"source","version":"1"}'), ("source.js", "console.log('source')"),
                           ("recovery.log", "important recovery input"), ("fixture.data", "fixture")):
        (target / filename).write_text(text)
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert not report["refuseClose"] and not report["generatedTrees"], report


def justification(report, reason="Preserve exact compiled outputs for failure reproduction."):
    tree = report["generatedTrees"][0]
    return json.dumps(dict(task=report["task"], allocations=[{**{key: tree[key] for key in ("path", "identity", "snapshot")}, "reason": reason}]))


@pytest.mark.parametrize("damage", [None, "task", "identity", "snapshot", "prefix", "reason", "extra", "duplicate", "malformed", "oversized"])
def test_exact_current_recovery_binding(allocation, monkeypatch, damage):
    _, task, scratch = allocation
    tree = cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    raw = justification(report)
    data = json.loads(raw)
    item = data["allocations"][0]
    if damage == "task":
        data["task"] += "-foreign"
    elif damage == "identity":
        item["identity"][1] += 1
    elif damage == "snapshot":
        (tree / "deps/new-input").write_text("new")
    elif damage == "prefix":
        item["path"] = "."
    elif damage == "reason":
        item["reason"] = " " * 50
    elif damage == "extra":
        item["bypass"] = True
    elif damage == "duplicate":
        data["allocations"].append(item)
    raw = "{" if damage == "malformed" else " " * 16385 if damage == "oversized" else json.dumps(data)
    before = snapshot(scratch)
    current = hygiene.inspect(task, recovery_justification=raw)
    assert snapshot(scratch) == before
    assert current["refuseClose"] == (damage is not None), current
    assert current["complete"], current
    assert current["justificationStatus"] == ("valid" if damage is None else "invalid")
    if damage is None:
        assert current["generatedTrees"][0]["recoveryReason"]
        assert current["generatedTrees"][0]["purposeProvenance"] == "invocation-scoped declaration"
    else:
        assert any(r["code"] == "justification-unknown" for r in current["findings"])


def test_justification_does_not_waive_other_tree(allocation, monkeypatch):
    _, task, scratch = allocation
    cargo(scratch / "one/debug")
    cargo(scratch / "two/debug")
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    current = hygiene.inspect(task, recovery_justification=justification(report))
    assert current["refuseClose"]
    assert len([r for r in current["findings"] if r["severity"] == "obvious-misclassification"]) == 1


def test_sparse_logical_size_is_not_generated_allocation(allocation, monkeypatch):
    _, task, scratch = allocation
    cargo(scratch / "target/debug")
    original = hygiene.sizes
    monkeypatch.setattr(hygiene, "sizes", lambda info: (1024**3, original(info)[1]))
    report = hygiene.inspect(task)
    assert report["complete"] and not report["refuseClose"]


def test_alias_special_and_external_hardlink_never_probed(allocation, monkeypatch):
    root, task, scratch = allocation
    outside = root / "outside"
    outside.mkdir()
    (outside / "sentinel").write_text("private")
    (scratch / "source-worktree").symlink_to(outside, target_is_directory=True)
    (scratch / "dangling").symlink_to(root / "missing")
    os.mkfifo(scratch / "pipe")
    (scratch / "deps").mkdir()
    (scratch / "incremental").mkdir()
    original = outside / "libsecret-123456789abcdef0.rlib"
    original.write_bytes(b"!<arch>\nprivate")
    os.link(original, scratch / "deps" / original.name)
    os.link(original, scratch / "second-link")
    before = snapshot(root)
    report = hygiene.inspect(task)
    assert report["complete"] and not report["generatedTrees"]
    assert report["excluded"] == dict(aliases=2, special=1, hardlinks=2)
    assert len(report["largest"]) == 1
    assert snapshot(root) == before


@pytest.mark.parametrize("limit", [dict(entries=1), dict(directoryEntries=1), dict(depth=0),
                                   dict(probeBytes=1), dict(seconds=0), dict(findings=0), dict(candidates=0)])
def test_finite_limits_never_refuse_or_claim_complete(allocation, monkeypatch, limit):
    _, task, scratch = allocation
    cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    before = snapshot(scratch)
    report = hygiene.inspect(task, limits=limit)
    assert not report["complete"] and not report["refuseClose"], report
    assert hygiene.exit_code(report) == 3
    assert snapshot(scratch) == before


def test_absent_root_and_unsafe_task_allocate_nothing(allocation):
    root, task, scratch = allocation
    scratch.rmdir()
    before = snapshot(root)
    report = hygiene.inspect(task, root)
    assert report["scope"] == "absent" and report["complete"]
    assert snapshot(root) == before
    assert hygiene.inspect(root / "elsewhere/T0999-fixture", root)["scope"] == "unknown"


@pytest.mark.parametrize("kind", ["root-alias", "mount", "permission", "replacement", "bad-marker"])
def test_unsafe_scope_or_proof_is_nonblocking_unknown(allocation, monkeypatch, kind):
    root, task, scratch = allocation
    cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    if kind == "root-alias":
        scratch.rename(root / "original")
        scratch.symlink_to(root / "original", target_is_directory=True)
    elif kind == "mount":
        original = hygiene.mount_identity
        monkeypatch.setattr(hygiene, "mount_identity", lambda fd: original(fd) + (os.fstat(fd).st_ino == scratch.stat().st_ino))
    elif kind == "permission":
        monkeypatch.setattr(hygiene.Scan, "walk", lambda *a: (_ for _ in ()).throw(PermissionError("fixture denied")))
    elif kind == "replacement":
        original = hygiene.Scan.probe
        def replace(scan, fd, name, info, amount):
            if name.endswith(".rlib"):
                os.rename(name, "original", src_dir_fd=fd, dst_dir_fd=fd)
                handle = os.open(name, os.O_WRONLY | os.O_CREAT, dir_fd=fd, mode=0o600)
                os.close(handle)
            return original(scan, fd, name, info, amount)
        monkeypatch.setattr(hygiene.Scan, "probe", replace)
    else:
        allocation = resolve(task, "disposable", create=True)
        marker = next(allocation.glob(".pivan-category-*"))
        marker.write_text("forged-hold")
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"], report


def test_deterministic_json_bounded_text_no_content_leak(allocation):
    _, task, scratch = allocation
    for name in ("z", "b", "a", "\x1b[31mnot-a-command"):
        (scratch / name).write_text("secret log content")
    first = hygiene.inspect(task)
    assert first == hygiene.inspect(task)
    assert [r["path"] for r in first["largest"]] == sorted(r["path"] for r in first["largest"])
    rendered = hygiene.render(first)
    assert "secret log content" not in rendered and "\x1b" not in rendered
    assert max(map(len, rendered.splitlines())) <= 220
    assert len(first["largest"]) <= 20


@pytest.mark.parametrize("damage", ["missing", "foreign", "stale", "marker-alias", "marker-hardlink", "receipt-alias"])
def test_category_proof_damage_is_unknown_not_refusal(allocation, monkeypatch, damage):
    root, task, scratch = allocation
    target = resolve(task, "disposable", create=True)
    cargo(target / "target/debug")
    receipt = root / "scratch.noindex/.pivan-maintenance" / receipt_name(task, "disposable")
    data = json.loads(receipt.read_text())
    marker = target / (".pivan-category-" + data["marker"]["name"])
    if damage == "missing":
        receipt.unlink()
    elif damage == "foreign":
        data["paths"]["task"] += "-other"
        receipt.write_text(json.dumps(data))
    elif damage == "stale":
        target.rename(scratch / "original")
        target.mkdir(mode=0o700)
    elif damage == "marker-alias":
        marker.unlink()
        marker.symlink_to(root / "unread-outside-marker")
    elif damage == "marker-hardlink":
        os.link(marker, scratch / "marker-link")
    else:
        receipt.rename(root / "unread-outside-receipt")
        receipt.symlink_to(root / "unread-outside-receipt")
    inject_bulk(monkeypatch)
    before = snapshot(root)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"], report
    assert snapshot(root) == before


@pytest.mark.parametrize("damage", ["lock", "manifests", "payload"])
def test_node_names_and_incidental_manifests_are_insufficient(allocation, monkeypatch, damage):
    _, task, scratch = allocation
    base = node(scratch / "node_modules")
    if damage == "lock":
        (base / ".package-lock.json").unlink()
    elif damage == "manifests":
        (base / "one/package.json").write_text('{"name":"other","version":"1.2.3"}')
    else:
        for payload in base.rglob("*.js"):
            payload.write_text(" ")
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert not report["generatedTrees"] and not report["refuseClose"]


def test_changed_earlier_file_is_detected_by_metadata_stabilization(allocation, monkeypatch):
    _, task, scratch = allocation
    base = cargo(scratch / "target/debug")
    original = hygiene.Scan.recheck
    changed = False
    def recheck(scan, fd, *args):
        nonlocal changed
        if not changed:
            changed = True
            next((base / "deps").iterdir()).write_bytes(b"replaced content after scanning")
        return original(scan, fd, *args)
    monkeypatch.setattr(hygiene.Scan, "recheck", recheck)
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert not report["complete"] and not report["refuseClose"]


def test_attention_size_is_warning_and_largest_omissions_are_explicit(allocation, monkeypatch):
    _, task, _ = allocation
    target = resolve(task, "disposable", create=True)
    for index in range(25):
        (target / f"data-{index:02}").write_text("ordinary data, not generated proof")
    inject_bulk(monkeypatch)
    report = hygiene.inspect(task)
    assert report["complete"] and not report["refuseClose"]
    assert any(row["code"] == "task-attention" for row in report["findings"])
    assert report["omittedLargest"] == 6
    assert len(report["largest"]) == 20


def test_source_native_cli_is_read_only_and_rejects_mutation_flags(allocation):
    root, task, scratch = allocation
    cargo(scratch / "target/debug")
    source = Path(__file__).resolve().parents[4]
    cli = source / "tools/pivan-harness/runtime/agent/rh-task-scratch.py"
    environment = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(root)}
    before = snapshot(root)
    result = subprocess.run([sys.executable, str(cli), "hygiene", str(task), "--json"], env=environment, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["generatedTrees"][0]["kind"] == "cargo"
    assert snapshot(root) == before
    result = subprocess.run([sys.executable, str(cli), "hygiene", str(task), "--create"], env=environment, capture_output=True, text=True)
    assert result.returncode != 0
    assert snapshot(root) == before
