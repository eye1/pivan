from pathlib import PurePosixPath

import pytest

import storage_classification_rules as classification
import storage_report_rules as report


@pytest.mark.parametrize("state, reason", [
    pytest.param("nonterminal", "owner task is not Done or Cancelled", id="active"),
    pytest.param("retained", "inside the retention window until expiry", id="retained"),
    pytest.param("eligible", None, id="expired"),
])
def test_owner_window(state, reason):
    at = None if state == "nonterminal" else "expiry"
    decision = {"state": state} if at is None else {"state": state, "eligibleAt": at}
    kept = {"verdict": "kept", "reasons": [reason]} if reason else None
    assert classification.owner_window(decision) == (kept, at)


@pytest.mark.parametrize("clean, pushed, merged, expected, reason", [
    pytest.param(False, True, "base contains HEAD", "kept", "uncommitted or untracked changes", id="dirty"),
    pytest.param(None, True, "base contains HEAD", "kept", "Git status unavailable", id="unreadable"),
    pytest.param(True, True, None, "kept", "pushed but not proven merged; worktree-only removal needs merged proof",
                 id="pushed-not-merged"),
    pytest.param(True, False, "gh unavailable", "kept", "no pushed or merged proof (gh unavailable)", id="no-proof"),
    pytest.param(True, False, "base contains HEAD", "candidate",
                 "closed owner past the worktree window; clean; base contains HEAD", id="base"),
    pytest.param(True, False, "merged PR #42", "candidate",
                 "closed owner past the worktree window; clean; merged PR #42", id="provider"),
])
def test_worktree_verdict(clean, pushed, merged, expected, reason):
    facts = {"clean": clean, "pushed": pushed, "merged": merged}
    assert classification.worktree_verdict(None, "expiry", facts) == {
        "verdict": expected, "reasons": [reason], "eligibleAt": "expiry",
    }


@pytest.mark.parametrize("kind, links, repos, reason", [
    pytest.param("worktree", 1, 1, None, id="worktree-only-removal-owns-check"),
    pytest.param("task-scratch", 1, 1, "contains a linked Git worktree (.git file); never removed here",
                 id="linked-worktree-even-in-task-scratch"),
    pytest.param("artifact", 0, 1, "contains a Git repository (.git directory); never removed here",
                 id="repository-outside-task-scratch"),
    pytest.param("task-scratch", 0, 1, None, id="repository-in-task-scratch"),
    pytest.param("scratch-bulk", 0, 1, None, id="repository-in-scratch-bulk"),
    pytest.param("unowned-scratch", 0, 0, None, id="no-descendants"),
])
def test_protected_descendants(kind, links, repos, reason):
    assert classification.protected_descendant(kind, worktree_links=links, repositories=repos) == reason


@pytest.mark.parametrize("path, expected, reason", [
    pytest.param("README.md", "kept", "artifacts/README.md is never removed", id="index"),
    pytest.param("skills/charts", "kept", "shared resource listed in artifacts/README.md", id="entry"),
    pytest.param("skills/charts/SKILL.md", "kept", "shared resource listed in artifacts/README.md", id="child"),
    pytest.param("skills", "kept", "contains a shared resource listed in artifacts/README.md", id="ancestor"),
    pytest.param("E0005/T0001", "candidate", "artifact: removable only when named exactly; never counted in gain",
                 id="unlisted"),
])
def test_artifact_verdict(path, expected, reason):
    workspace = PurePosixPath("/workspace")
    root = workspace / "artifacts"
    listed = classification.listed_artifacts(workspace, "Stored skill: `artifacts/skills/charts/`.")
    assert classification.artifact_verdict(root / path, root, listed) == {"verdict": expected, "reasons": [reason]}


def test_users_under_ignores_prefix_siblings_and_deduplicates_numeric_pids():
    paths = sorted([("/data/out", "42"), ("/data/out/file", "42"), ("/data/out/sub", "7"),
                    ("/data/output/file", "8"), ("/other", "9")])
    assert classification.users_under("/data/out", paths, {"42": "holder"}) == [
        {"pid": 7, "command": ""}, {"pid": 42, "command": "holder"},
    ]


@pytest.mark.parametrize("tracked, reason", [
    pytest.param(None, "scheduler retention view unavailable", id="view-unavailable"),
    pytest.param({}, "scheduler retention does not track this worktree", id="untracked"),
    pytest.param({"/one": {"state": "skipped", "reason": "missing receipt"}},
                 "scheduler retention will not remove it: missing receipt", id="skipped"),
    pytest.param({"/one": {"state": "failed"}}, "scheduler retention will not remove it: unknown reason", id="failed"),
    pytest.param({"/one": {"state": "retained"}}, None, id="retained"),
])
def test_closed_untracked_rows(tracked, reason):
    owner = {"status": "✅ Done", "task": "T0001-example"}
    row = {"path": "/one", "kind": "worktree", "owner": owner, "allocatedBytes": 1, "verdict": "kept"}
    active = {**row, "path": "/active", "owner": {"status": "🟡 In progress"}}
    assert report.closed_untracked([active, row], tracked) == ([{
        "path": "/one", "owner": owner, "allocatedBytes": 1, "verdict": "kept", "reason": reason,
    }] if reason else [])


def summary_row(path, size, *, category="otherScratch", verdict="candidate", shared=None, complete=True):
    return {"path": path, "category": category, "allocatedBytes": size, "verdict": verdict,
            "shared": shared or {}, "complete": complete}


@pytest.mark.parametrize("pin, expected_gain", [
    pytest.param(None, 70, id="count-candidate-inode-once"),
    pytest.param("candidate", 30, id="artifact-pins-inode-and-adds-no-gain"),
    pytest.param("kept", 30, id="kept-item-pins-inode"),
])
def test_summary_gain_top_and_counts(pin, expected_gain):
    inode = {(1, 2): 40}
    rows = [summary_row("first", 55, shared=inode), summary_row("second", 55, shared=inode, complete=False),
            summary_row("small-kept", 5, verdict="kept"), summary_row("large-kept", 10, verdict="kept")]
    if pin == "candidate":
        rows.append(summary_row("pin", 42, category="artifacts", shared=inode))
    elif pin == "kept":
        rows.append(summary_row("pin", 42, category="otherScratch", verdict="kept", shared=inode))
    order = ("artifacts", "otherScratch")
    categories = report.summarize(rows, 1, order, {name: name for name in order})
    assert tuple(categories) == order
    artifacts, scratch = categories.values()
    assert artifacts["gainBytes"] == 0 and artifacts["candidateCount"] == (pin == "candidate")
    assert scratch["gainBytes"] == expected_gain and not scratch["gainComplete"]
    assert scratch["candidateCount"] == 2 and scratch["keptCount"] == 2 + (pin == "kept")
    assert scratch["candidates"] == [report.public(rows[0])]
    assert [row["path"] for row in scratch["keptLarge"]] == ["pin" if pin == "kept" else "large-kept"]
    assert "shared" not in scratch["candidates"][0]


@pytest.mark.parametrize("allocated_bytes, size", [
    (0, "0 B"),
    (999, "999 B"),
    (1_000, "1.0 kB"),
    (1_000_000, "1.0 MB"),
    (40_000_000_000, "40.0 GB"),
    (37 * 1024 ** 3, "39.7 GB"),
    (1_000_000_000_000, "1.0 TB"),
])
def test_render_uses_decimal_units_and_marks_lower_bounds(allocated_bytes, size):
    item = summary_row("/out", allocated_bytes, complete=False)
    categories = report.summarize([item], 1, ["otherScratch"], {"otherScratch": "Other scratches"})
    result = report.render({"generatedAt": "timestamp", "elapsedSeconds": 0.1, "gainBytes": allocated_bytes,
                            "categories": categories, "closedUntrackedWorktrees": [], "incomplete": [item],
                            "notes": [], "allocatedBytesNote": "allocated", "excluded": "excluded"})
    assert f"Potential gain: {size} " in result
    assert f"Other scratches: {size} in 1 items, 1 candidates, gain {size} (lower bound)" in result
    assert f"{size}+" in result
    assert "Incomplete measurements: 1 (sizes marked + are lower bounds)" in result
