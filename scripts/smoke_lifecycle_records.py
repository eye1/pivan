#!/usr/bin/env python3
"""Disposable real-app lifecycle storage, legacy consumption and exact Git sync.

Only the existing completion fixture substitutes provider transport. Native
Start/settlement, source helpers, migration, watcher, preferences and Git execute.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

REPO = Path(__file__).resolve().parent.parent
NAMES = ("delivery-facts.json", "close-operation.json", "closure.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bridge-port", type=int, required=True)
    args = parser.parse_args()
    root = args.scratch.resolve()
    if root.exists():
        raise ValueError("Smoke scratch child must be fresh")
    sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/fixtures"))
    from task_completion_fixture import setup
    from smoke_task_completion import run_bridge
    setup(root)
    workspace = root / "scenario/ws"
    tasks = [Path(value) for value in json.loads((root / "tasks.json").read_text())]
    env = {key: value for key, value in os.environ.items() if key not in
           ("PIVAN_TASK_PATH", "PI_SESSION_FILE", "PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL", "BASH_ENV", "ENV")}
    env["PIVAN_DEV_BRIDGE_PORT"] = str(args.bridge_port)
    launcher = REPO / "scripts/launch_dev_smoke.sh"
    run_dir = root / args.instance

    def run(argv, *, cwd=REPO, name="command"):
        with (root / (name + ".log")).open("w") as stream:
            result = subprocess.run(argv, cwd=cwd, env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=300)
        if result.returncode:
            raise RuntimeError(f"{name} failed ({result.returncode}); retained log: {root / (name + '.log')}")

    def git(*argv):
        return subprocess.run(["git", "-C", str(workspace), *argv], env=env, text=True, capture_output=True, timeout=20, check=True).stdout.strip()

    def wait(predicate, label):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            if predicate():
                return
            time.sleep(.2)
        raise RuntimeError("Timed out: " + label)

    def bridge(*argv):
        return run_bridge(root, env, *argv)

    def set_sync(enabled):
        bridge("wait-for-selector", 'button[aria-label="App Settings"]', "10000")
        bridge("click-selector", 'button[aria-label="App Settings"]')
        bridge("wait-for-selector", 'input[aria-label="Automatic workspace Git sync"]:not(:disabled)', "10000")
        checked = run_bridge(root, env, "assert-selector", 'input[aria-label="Automatic workspace Git sync"]:checked', required=False).get("ok") is True
        if checked != enabled:
            bridge("click-selector", 'input[aria-label="Automatic workspace Git sync"]')
        bridge("wait-for-text", "Saved: On." if enabled else "Saved: Off.", "10000", '[role="dialog"]')
        bridge("click-selector", '[role="dialog"] .artifact-actions.modal-actions button')

    started = False
    try:
        run([str(launcher), "start", "--scratch", str(root), "--workspace", str(workspace),
             "--instance", args.instance, "--port", str(args.port), "--bridge-port", str(args.bridge_port),
             "--source-harness", "--rpc-fixture", "task-completion", "--native-git-sync"], name="launch")
        started = True
        # A preselected disposable root may get upgrade migration's On choice.
        # Establish Off through actual controls before the completion fixture.
        set_sync(False)
        run([sys.executable, str(REPO / "scripts/smoke_task_completion.py"), str(root), "--port", str(args.bridge_port)], name="completion")
        # Durable Done intentionally preserves scheduler history; it is not
        # physical worker settlement. Keep the native legacy case intact and
        # create a separate never-started standalone archival migration fixture.
        legacy = tasks[1]
        assert all((legacy / name).is_file() for name in NAMES)
        assert not any((legacy / "state" / name).exists() for name in NAMES)
        for task in (tasks[0], tasks[2]):
            assert (task / "state/closure.json").is_file()
            assert not (task / "closure.json").exists()
        unknown = legacy / "state/unknown.json"
        unknown.parent.mkdir(exist_ok=True)
        unknown.write_text("unrelated unknown state preserved\n")
        report = legacy / "content/report.md"
        report.parent.mkdir(exist_ok=True)
        report.write_text("unrelated report preserved\n")
        authored = workspace / "authored.md"
        authored.write_text("unrelated staged content preserved\n")
        git("add", "--", "authored.md")
        index = git("ls-files", "--stage", "--", "authored.md")
        from task_ready_fixture import finalize as ready_fixture
        archive = tasks[0].parent / "T0020-archival-legacy"
        archive.mkdir()
        ready_fixture(archive)
        checklist = archive / "checklist.md"
        checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress") + "\n## Phases\n\n### Phase 1 — Disposable textual archive\n\n- [x] Verify source helper closure and exact-file persistence.\n")
        metadata = json.loads((tasks[-1] / "kanban.json").read_text())
        metadata.update(scheduler=None, currentLane="QA", substate="Working", repositories=[])
        (archive / "kanban.json").write_text(json.dumps(metadata))
        facts = root / "archival-facts-input.json"
        facts.write_text(json.dumps({"repositories":{}, "noSource":"Standalone disposable textual archive: source checklist/finalizer and real native Git snapshot evidence; no source repo, visual behavior, release fragment or worker/launch grant."}))
        cli = [sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace)]
        run(cli + ["lock", str(archive / ".lock")], name="archive-lock")
        run(cli + ["task-delivery", "record", str(archive), "--facts-file", str(facts)], name="archive-facts")
        (archive / "state/delivery-facts.json").rename(archive / "delivery-facts.json")
        run(cli + ["task-finalize", str(archive), "--close-authorized"], name="archive-close")
        assert json.loads((archive / "kanban.json").read_text())["scheduler"] is None
        original_head = git("rev-parse", "HEAD")
        set_sync(True)

        def first_synced():
            # Both canonical and legacy receipts must be backed by the actual
            # app-owned remote commit, never merely staged or narrated.
            if git("rev-parse", "HEAD") == original_head:
                return False
            for task in [*tasks[:3], archive]:
                directory = task if task in (legacy, archive) else task / "state"
                path = (directory / "closure.json").relative_to(workspace).as_posix()
                if subprocess.run(["git", "-C", str(workspace), "cat-file", "-e", "origin/main:" + path], env=env, capture_output=True, timeout=20).returncode:
                    return False
            return git("rev-parse", "HEAD") == git("rev-parse", "origin/main")

        wait(first_synced, "native app persists canonical and legacy closed snapshots")
        first_head = git("rev-parse", "HEAD")
        assert git("ls-files", "--stage", "--", "authored.md") == index
        assert git("diff", "--cached", "--name-only") == "authored.md"
        assert not git("ls-files", "--", str(unknown.relative_to(workspace)), str(report.relative_to(workspace)))
        records = {name: (archive / name).read_bytes() for name in NAMES}
        run(cli + ["task-delivery", "migrate", str(archive)], name="migration")
        assert records == {name: (archive / "state" / name).read_bytes() for name in NAMES}
        assert not any((archive / name).exists() for name in NAMES)

        def migrated_synced():
            if git("rev-parse", "HEAD") == first_head:
                return False
            tracked = git("ls-tree", "-r", "--name-only", "origin/main").splitlines()
            prefix = archive.relative_to(workspace).as_posix()
            return all(prefix + "/state/" + name in tracked and prefix + "/" + name not in tracked for name in NAMES) and git("rev-parse", "HEAD") == git("rev-parse", "origin/main")

        # Exercise the actual Pi lifecycle flush rather than waiting out the
        # ordinary cleanup cooldown. This fourth disposable fixture is started
        # through the real visible Start/confirmation controls, not a launch API.
        bridge("click-selector", 'button[aria-label="Open Kanban board"]')
        bridge("wait-for-selector", '.kanban-card-main[title*="T0004"]', "10000")
        bridge("click-selector", '.kanban-card:has(.kanban-card-main[title*="T0004"]) .kanban-card-actions button:last-child')
        bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
        if not run_bridge(root, env, "assert-selector", '.kanban-start-stay-choice input:checked', required=False).get("ok"):
            bridge("click-selector", '.kanban-start-stay-choice input')
        bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
        wait(lambda: json.loads((tasks[3] / "kanban.json").read_text()).get("substate") == "Complete", "fourth disposable lifecycle completes")
        wait(migrated_synced, "native app publishes coherent migration additions/removals")
        assert git("ls-files", "--stage", "--", "authored.md") == index
        assert unknown.read_text() == "unrelated unknown state preserved\n"
        assert report.read_text() == "unrelated report preserved\n"
        assert authored.read_text() == "unrelated staged content preserved\n"
        assert not git("ls-files", "--", str(unknown.relative_to(workspace)), str(report.relative_to(workspace)))
        receipt = json.loads((run_dir / "receipt.json").read_text())
        marker_path = run_dir / "harness-invocation.json"
        marker = json.loads(marker_path.read_text())
        assert marker["kind"] == "app" and marker["parentPid"] == receipt["appPid"]
        (root / "native-source-dispatch.json").write_text(json.dumps(marker, indent=2))
        result = {"result":"passed", "sourceHarnessNativeInvocation":True, "nativeSuccessor":True,
                  "freshStateLayout":True, "legacyRootConsumptionAndSync":True, "bytePreservingMigration":True,
                  "exactNativeSync":True, "unrelatedIndexAndArtifactsPreserved":True, "manualFixtureFlush":4,
                  "firstSnapshot":first_head, "migrationSnapshot":git("rev-parse", "HEAD"),
                  "screenshots":json.loads((root / "smoke-result.json").read_text())["screenshots"]}
        (root / "lifecycle-smoke-result.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result))
    finally:
        if started or (run_dir / "receipt.json").exists():
            run([str(launcher), "stop", "--run-dir", str(run_dir)], name="stop")


if __name__ == "__main__":
    main()
