import copy
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import real_ci_incidents
from harness_kit import write_raw
from task_index_sync import sync_progress

DATA = Path(__file__).with_name("current_ci_cohort.json.gz")


def load():
    with gzip.open(DATA, "rt") as stream:
        data = json.load(stream)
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
    tasks = real_ci_incidents.setup(root, dataset=load() if dataset is None else dataset, kind="initiative")
    seed = root / "epics/E9999-fixture/T0999-fixture"
    recorded_kanban = (seed / "kanban.json").read_text()
    real_ci_incidents.build_replay_packet(seed)
    sync_progress(root, seed.parent.name, "T0999", lambda *_: None)
    write_raw(seed / "kanban.json", recorded_kanban)
    return tasks


if __name__ == "__main__":
    if sys.argv[1:2] != ["--setup"]:
        raise ValueError("expected --setup <disposable workspace>")
    setup(Path(sys.argv[2]).resolve(strict=True))
