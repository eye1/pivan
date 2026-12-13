import sys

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

TESTS = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(TESTS), str(TESTS / "agent"), str(TESTS.parent / "runtime/agent")]
from harness_kit import build_epic, build_task, write_raw
from task_index_sync import sync_progress

DATA = Path(__file__).with_name("remote_ci_incidents.json.gz")


def load():
    with gzip.open(DATA, "rt") as stream:
        return json.load(stream)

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
    key = json.dumps(manifest_projection(args), separators=(',', ':'))
    filename = hashlib.sha256(key.encode()).hexdigest() + '.json'
    try:
        entry = json.loads((root / 'responses' / filename).read_text())
    except FileNotFoundError:
        raise RuntimeError('uncaptured provider query: ' + key) from None
    if entry.get('key') != key:
        raise RuntimeError('captured provider query binding mismatch: ' + key)
    return query(args, {key: entry['receipt']})


def build_replay_packet(task):
    return build_task(task, title="Incident fixture", status="✅ Done", items=(("x", "Frozen incident."),),
                      goal="Frozen source-only replay.", notes="No workers.")


def setup(root, *, dataset=None, kind="ongoing"):
    from fixtures.task_completion_workspace import make_workspace
    seed = make_workspace(root, run_state="failed", substate="CI failed")
    template = json.loads((seed / "kanban.json").read_text())
    epic = build_epic(root, "E0005-pivan", title="Incident proof replay", kind=kind)
    dataset = load() if dataset is None else dataset
    tasks = {task_id: build_replay_packet(epic / (task_id + "-incident")) for task_id in dataset["contracts"]}
    if tasks:
        sync_progress(root, epic.name, next(iter(tasks)), lambda *_: None)
    for task_id, incident in dataset["contracts"].items():
        task = tasks[task_id]
        metadata = copy.deepcopy(template)
        metadata.update(copy.deepcopy(incident))
        metadata["scheduler"]["taskPath"] = str(task)
        metadata["handoffEvidence"] = "Sentinel unrelated control: preserve this exact value."
        write_raw(task / "kanban.json", json.dumps(metadata, indent=2) + "\n")
    (root / ".agents/skills").mkdir(parents=True)
    (root / "responses.json").write_text(json.dumps(dataset["responses"]))
    captures = root / 'responses'
    captures.mkdir()
    for key, receipt in dataset['responses'].items():
        filename = hashlib.sha256(key.encode()).hexdigest() + '.json'
        (captures / filename).write_text(json.dumps({'key': key, 'receipt': receipt}))
    provider = root / ".test-bin/gh"
    provider.parent.mkdir()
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
