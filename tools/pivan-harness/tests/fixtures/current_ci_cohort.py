"""T1265 exact four-obligation capture; no live/provider decision substitution."""
import copy
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import real_ci_incidents

DATA = Path(__file__).with_name("current_ci_cohort.json.gz")


def load():
    with gzip.open(DATA, "rt") as stream:
        data = json.load(stream)
    # T1608: supplemental reconstructed provider envelopes, NOT new captures.
    # The frozen zero-job cancellation predates canonical-workflow/attempt-jobs
    # reads. Keep the capture bytes unchanged; explicitly supply those bindings
    # for this replay rather than weakening production's positive proof.
    prefix = "repos/eye1/pivan/actions"
    responses = data["responses"]
    def key(endpoint):
        return json.dumps(["api", endpoint], separators=(",", ":"))
    raw = responses[key(prefix + "/runs/37759808450")]["data"]
    responses[key(prefix + f"/workflows/{raw['workflow_id']}")] = {"data": {
        "id": raw["workflow_id"], "name": raw["name"], "path": raw["path"]}}
    responses[key(prefix + "/runs/37759808450/attempts/1/jobs?per_page=100")] = copy.deepcopy(
        responses[key(prefix + "/runs/37759808450/jobs?per_page=100")])
    return data


def setup(root, *, dataset=None):
    tasks = real_ci_incidents.setup(root, dataset=load() if dataset is None else dataset)
    # The dev app runs ordinary workspace validation on startup. Use a complete
    # disposable packet/catalog, not malformed navigation unrelated to CI proof.
    all_tasks = [*tasks.items(), ("T0999", root / "epics/E9999-fixture/T0999-fixture")]
    for task_id, task in all_tasks:
        (task / "checklist.md").write_text(
            f"# Task {task_id} — Incident fixture\n\n## Status: ✅ Done\n"
            f"**Epic:** {'E9999-fixture' if task_id == 'T0999' else 'E0005-pivan'}\n"
            "**Created by:** tester\n**Created at:** 2026-06-19T12:00:00Z\n\n"
            "## Goal\n\nFrozen source-only replay.\n\n## Phases\n\n"
            "### Phase 1 — Fixture\n- [x] Frozen incident.\n\n## Notes\n\nNo workers.\n")
        (task / "plan.md").write_text("# Plan\n\nReplay frozen CI inputs without workers or provider mutations.\n")
        (task / "trace.md").write_text("# Trace\n\nDisposable replay fixture; no live state.\n")
    epic = root / "epics/E0005-pivan"
    rows = [f"| {key} | [incident]({key}-incident/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |" for key in tasks]
    (epic / "INDEX.md").write_text("# Incident fixtures\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n" + "\n".join(rows) + "\n")
    for name in ("E0005-pivan", "E9999-fixture"):
        (root / "epics" / name / "epic.md").write_text("# Epic — Replay fixture\n\n**Status:** ✅ Done\n")
    (root / "epics/E9999-fixture/INDEX.md").write_text(
        "# Seed fixture\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n"
        "| T0999 | [fixture](T0999-fixture/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |\n")
    (root / "README.md").write_text(
        "# Fixture\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n"
        "| [E9999-fixture](epics/E9999-fixture/INDEX.md) | ■■■■■■■■■■ 100% | ✅ Done | 1 done |\n"
        f"| [E0005-pivan](epics/E0005-pivan/INDEX.md) | ■■■■■■■■■■ 100% | ✅ Done | {len(tasks)} done |\n")
    return tasks


if __name__ == "__main__":
    if sys.argv[1:2] != ["--setup"]:
        raise ValueError("expected --setup <disposable workspace>")
    setup(Path(sys.argv[2]).resolve(strict=True))
