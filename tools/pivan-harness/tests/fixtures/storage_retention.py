"""Owned T1645 native/app fixture: real scratch effect, optional injected refusal.

Never accepts a live workspace: the parent must have the exclusive fixture marker.
No worktree/origin sweep or provider request is made.
"""
import argparse
import json
import os
from pathlib import Path
import sys
from datetime import datetime, timedelta, timezone

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
import task_retention as retention  # noqa: E402
from task_scratch_categories import resolve  # noqa: E402
from task_resource_fence import admission, maintenance  # noqa: E402


def run(root, action, advance_hours=0):
    root = Path(root).resolve(strict=True)
    if not (root.parent / ".t1645-storage-fixture").is_file() or root.name != "workspace":
        raise ValueError("exclusive synthetic storage fixture required")
    task = root / "epics/E0005-test/T0001-task"
    scratch = root / "tmp/E0005/T0001"
    if action == "prepare":
        task.mkdir(parents=True, exist_ok=True)
        (root / ".agents/skills").mkdir(parents=True, exist_ok=True)
        (root / "README.md").write_text("Synthetic storage smoke only\n")
        (root / "AGENTS.md").write_text("No workers or live resources\n")
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** "
            + retention.iso(datetime.now(timezone.utc) - timedelta(hours=7)) + "\n")
        disposable = resolve(task, "disposable", create=True, workspace=root)
        (disposable / "nested").mkdir()
        (disposable / "nested/gone").write_bytes(b"x" * 32768)
        (disposable / "nested/keep").write_bytes(b"y" * 8192)
        evidence = resolve(task, "evidence", create=True, workspace=root)
        (evidence / "keep").write_bytes(b"z" * 16384)
        return {"prepared": True}
    now = datetime.now(timezone.utc) + timedelta(hours=advance_hours)
    with admission(root) as root_fd, maintenance(root) as fd:
        ledger = retention.read_ledger(root)
        rows, _ = retention.inspect(root, now, ledger)
        row = next(r for r in rows if r.get("category") == "disposable")
        assert row["state"] == "eligible", row
        if action == "refused":
            row["categoryProof"] = {}  # refuse before any effect
        elif action in ("partial", "lost"):
            safety = retention.legacy_safety()
            original = safety.remove_tree_at

            def partial(parent, name, device, **kwargs):
                # Real descriptor-relative removal, then a deterministic later
                # refusal/lost reply. Both enclosing directory inodes survive.
                child = os.open(name, retention.DIRECTORY_FLAGS, dir_fd=parent)
                try:
                    nested = os.open("nested", retention.DIRECTORY_FLAGS, dir_fd=child)
                    try:
                        original(nested, "gone", device)
                    finally:
                        os.close(nested)
                finally:
                    os.close(child)
                if action == "lost":
                    os._exit(23)
                raise ValueError("injected later protected-entry refusal after nested mutation")

            safety.remove_tree_at = partial
        elif action not in ("success", "hold"):
            raise ValueError("unknown fixture action")
        retention.apply_candidate(root, root_fd, fd, ledger, row, None, now, None, None)
        # A caller can assert storage before unrelated sweep work completes.
        print(json.dumps(row), flush=True)
        if action == "hold":
            sys.stdin.readline()
        return None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace")
    parser.add_argument("action", choices=("prepare", "success", "hold", "partial", "refused", "lost"))
    parser.add_argument("--advance-hours", type=int, choices=range(9), default=0,
                        help="synthetic eligibility clock only; never changes native storage cadence")
    args = parser.parse_args()
    result = run(args.workspace, args.action, args.advance_hours)
    if result is not None:
        print(json.dumps(result))
