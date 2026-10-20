"""Sanitized T1373 same-run attempt replay, never a live incident mutation."""
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import current_ci_cohort


def load():
    with gzip.open(Path(__file__).with_name("successful_reruns.json.gz"), "rt") as stream:
        return json.load(stream)


def setup(root, *, sentinels=False):
    data = load()
    if sentinels:
        data["contracts"]["T1372"]["remoteCi"]["activeRequests"].append(data["unrelatedRequest"])
        data["contracts"]["T0998"] = data["sentinelContract"]
    return current_ci_cohort.setup(root, dataset=data)


if __name__ == "__main__":
    if sys.argv[1:2] not in (["--setup"], ["--setup-smoke"]):
        raise ValueError("expected --setup[ -smoke] <disposable workspace>")
    setup(Path(sys.argv[2]).resolve(strict=True), sentinels=sys.argv[1] == "--setup-smoke")
