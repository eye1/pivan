"""Frozen T1255 incident/provider replay. No live queries or implicit green answers."""
import sys

# Every real CLI query first probes fake gh's version. This native-binary-shaped
# response needs no fixture imports/corpus decoding; retain its exact query log.
if __name__ == '__main__' and sys.argv[1:] == ['--version']:
    with open('queries.jsonl', 'a') as stream:
        stream.write('["--version"]\n')
    print('gh version 2.98.0')
    sys.exit(0)

import copy
import gzip
import hashlib
import json
import shlex
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]),
                str(Path(__file__).resolve().parents[2] / "runtime/agent")]
DATA = Path(__file__).with_name("remote_ci_incidents.json.gz")


def load():
    with gzip.open(DATA, "rt") as stream:
        return json.load(stream)


# Two original complementary receipts prove all five incidents (frontend input
# coverage and Rust input coverage). No fields/proofs are synthesized. The full
# 20-candidate search remains in the in-process incident/negative tests; the
# public process boundary need not pay adapter startup for that policy again.
REPLAY_WITNESSES = {'T1223': 37607419177, 'T1239': 37688508869,
                    'T1242': 37743621292, 'T1244': 37683107546, 'T1245': 37743976454}
REPLAY_REPLACEMENTS = {REPLAY_WITNESSES['T1242'], REPLAY_WITNESSES['T1245']}


def process_replay_dataset():
    dataset = load()
    for key, receipt in dataset['responses'].items():
        args = json.loads(key)
        if args[:2] == ['run', 'list'] and '--branch' in args and args[args.index('--branch') + 1] == 'main':
            receipt['data'] = [run for run in receipt['data']
                               if run['databaseId'] in REPLAY_REPLACEMENTS]
    return dataset


LEGACY_MANIFEST_FIELDS = "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt"
CURRENT_MANIFEST_FIELDS = LEGACY_MANIFEST_FIELDS + ",attempt,workflowDatabaseId,event"


def manifest_projection(args, *, current=False):
    """Accept only T1307's exact additive projection; frozen facts stay absent.

    Do not synthesize attempt/version fields from run IDs or successful badges.
    These old captures therefore remain conservative persistent-cache misses.
    """
    args = list(args)
    if args[:2] == ["run", "list"] and args[-2:] in (["--json", LEGACY_MANIFEST_FIELDS], ["--json", CURRENT_MANIFEST_FIELDS]):
        args[-1] = CURRENT_MANIFEST_FIELDS if current else LEGACY_MANIFEST_FIELDS
    return args


def query(args, responses):
    key = json.dumps(manifest_projection(args), separators=(",", ":"))
    receipt = responses.get(key)
    if receipt is None:
        raise RuntimeError("uncaptured provider query: " + key)
    if "error" in receipt:
        raise RuntimeError(receipt["error"])
    return copy.deepcopy(receipt["data"])


def captured_query(args, root=Path('.')):
    """Load only this exact frozen receipt, not the entire corpus per gh process."""
    key = json.dumps(manifest_projection(args), separators=(',', ':'))
    filename = hashlib.sha256(key.encode()).hexdigest() + '.json'
    try:
        entry = json.loads((root / 'responses' / filename).read_text())
    except FileNotFoundError:
        raise RuntimeError('uncaptured provider query: ' + key) from None
    if entry.get('key') != key:
        raise RuntimeError('captured provider query binding mismatch: ' + key)
    return query(args, {key: entry['receipt']})


def setup(root, *, dataset=None):
    from fixtures.task_completion_workspace import make_workspace
    seed = make_workspace(root, run_state="failed", substate="CI failed")
    template = json.loads((seed / "kanban.json").read_text())
    dataset = load() if dataset is None else dataset
    tasks = {}
    for task_id, incident in dataset["contracts"].items():
        task = root / "epics/E0005-pivan" / (task_id + "-incident")
        task.mkdir(parents=True)
        metadata = copy.deepcopy(template)
        metadata.update(copy.deepcopy(incident))
        metadata["scheduler"]["taskPath"] = str(task)
        metadata["handoffEvidence"] = "Sentinel unrelated control: preserve this exact value."
        (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
        (task / "checklist.md").write_text(f"# Task {task_id} — Incident fixture\n\n## Status: ✅ Done\n**Epic:** E0005-pivan\n\n## Phases\n\n### Phase 1 — Fixture\n- [x] Frozen incident.\n\n## Notes\n\nNo workers.\n")
        tasks[task_id] = task
    epic = root / "epics/E0005-pivan"
    (epic / "epic.md").write_text("# Epic — Incident proof replay\n\n**Status:** 🔵 Active — ongoing\n")
    rows = [f"| {key} | [incident]({key}-incident/checklist.md) | ✅ Done |" for key in tasks]
    (epic / "INDEX.md").write_text("# Incident fixtures\n\n| # | Slug | Status |\n|---|---|---|\n" + "\n".join(rows) + "\n")
    (root / ".agents/skills").mkdir(parents=True)
    (root / "responses.json").write_text(json.dumps(dataset["responses"]))
    captures = root / 'responses'
    captures.mkdir()
    for key, receipt in dataset['responses'].items():
        filename = hashlib.sha256(key.encode()).hexdigest() + '.json'
        (captures / filename).write_text(json.dumps({'key': key, 'receipt': receipt}))
    provider = root / ".test-bin/gh"
    provider.parent.mkdir()
    # A frozen provider behaves like a cheap native executable, not another
    # Python/import boundary per query AND version probe (129 of each in replay).
    # Exact positional matching preserves argument binding; unknown queries fail
    # closed. The public CLI's real adapter selection/version checks stay intact.
    lines = ['#!/bin/sh',
             'if [ "$#" -eq 1 ] && [ "$1" = --version ]; then',
             '  printf \'%s\\n\' \'["--version"]\' >> queries.jsonl',
             '  printf \'%s\\n\' \'gh version 2.98.0\'', '  exit 0', 'fi']
    queries = [(key, key, receipt) for key, receipt in dataset['responses'].items()]
    for key, receipt in dataset['responses'].items():
        args = manifest_projection(json.loads(key), current=True)
        query_key = json.dumps(args, separators=(',', ':'))
        if query_key != key:
            queries.append((query_key, key, receipt))
    for query_key, key, receipt in queries:
        args = json.loads(query_key)
        condition = f'[ "$#" -eq {len(args)} ]' + ''.join(
            f' && [ "${{{index}}}" = {shlex.quote(value)} ]'
            for index, value in enumerate(args, 1))
        lines += ['if ' + condition + '; then',
                  '  printf \'%s\\n\' ' + shlex.quote(query_key) + ' >> queries.jsonl']
        if 'error' in receipt:
            lines += ['  printf \'%s\\n\' ' + shlex.quote(receipt['error']) + ' >&2',
                      '  exit 2']
        else:
            # Keep megabytes of tree receipts out of the executable: a shell
            # would otherwise parse the whole corpus on every version probe.
            filename = hashlib.sha256(key.encode()).hexdigest() + '.stdout'
            (captures / filename).write_text(json.dumps(receipt['data']) + '\n')
            lines += ['  exec /bin/cat ' + shlex.quote('responses/' + filename)]
        lines.append('fi')
    lines += ['printf \'%s\\n\' \'uncaptured provider query\' >&2', 'exit 2']
    provider.write_text('\n'.join(lines) + '\n')
    provider.chmod(0o755)
    return tasks


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--setup"]:
        setup(Path(args[1]).resolve(strict=True))
        sys.exit(0)
    if args[:1] == ["--harness"]:
        from fixtures import async_ci_native, captured_process
        request = sys.stdin.read() if args[1:2] == ["app"] else None
        with Path("harness-invocations.jsonl").open("a") as stream:
            stream.write(json.dumps({"source": str(async_ci_native.HARNESS), "argv": args[1:],
                                     "operation": json.loads(request)["operation"] if request else None}) + "\n")
        process = captured_process.run([sys.executable, "-S", str(async_ci_native.__file__), "--cli", *args[1:]],
                                       input=request, cwd=Path.cwd(), env=async_ci_native.environment(Path.cwd()))
        sys.stdout.write(process.stdout)
        sys.stderr.write(process.stderr)
        sys.exit(process.returncode)
    with Path("queries.jsonl").open("a") as stream:
        stream.write(json.dumps(args) + "\n")
    try:
        print(json.dumps(captured_query(args)))
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
