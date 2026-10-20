"""Minimal renamed T1378 provider capture; no live state or provider effects."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import current_ci_cohort


def load():
    return json.loads(Path(__file__).with_suffix('.json').read_text())


def setup(root, *, dataset=None, sentinels=False):
    data = load() if dataset is None else dataset
    if sentinels:
        data['contracts'].update(data['sentinelContracts'])
    return current_ci_cohort.setup(root, dataset=data)


if __name__ == '__main__':
    if sys.argv[1:2] != ['--setup']:
        raise ValueError('expected --setup <disposable workspace>')
    setup(Path(sys.argv[2]).resolve(strict=True), sentinels=True)
