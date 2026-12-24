from contextlib import contextmanager
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import select
import shlex
import shutil
import subprocess
import sys
import textwrap

HARNESS_ROOT = Path(__file__).resolve().parents[2]
AGENT = HARNESS_ROOT / "runtime/agent"
if str(AGENT) not in sys.path:
    sys.path.insert(0, str(AGENT))

if __package__:
    from . import harness_test_world as _world
    from .fixture_environment import SHELL_STARTUP_ENV_KEYS, ambient_session_env_keys
else:
    import harness_test_world as _world
    from fixture_environment import SHELL_STARTUP_ENV_KEYS, ambient_session_env_keys

EPIC = _world.EPIC
KINDS = _world.KINDS
add_metadata_history = _world.add_metadata_history
build_epic = _world.build_epic
build_task = _world.build_task
build_workspace = _world.build_workspace
pull_request_record = _world.pull_request_record
repo_catalog_data = _world.repo_catalog_data
repository_record = _world.repository_record
saved_ci_record = _world.saved_ci_record
scheduler_record = _world.scheduler_record
snapshot = _world.snapshot
task_metadata = _world.task_metadata
workspace_markers = _world.workspace_markers
write_kanban = _world.write_kanban
write_raw = _world.write_raw
write_repo_catalog = _world.write_repo_catalog

CLASSIFICATION = ["--work-type", "  Fixture change  ", "--area", "Kanban & CI"]
STUB_SCRIPTS = """atomic_write rh-create-task-stub kanban_classification git_mutation_lock task_ids caller_paths
task_stub_rules task_stub_files task_stub_git task_stub_reservation task_stub_publication task_stub_reconcile task_create_input
scratch_layout task_scratch checklist_progress checklist_rules checklist_dependencies rh-checklist rh-sync-progress pr_delivery_feedback
task_index_rules task_index_checklist task_index_sync task_index_output
kanban_writer kanban_transition_rules kanban_schema kanban_schema_runtime kanban_terminal_verification
rh-kanban-json-validate kanban_validation kanban_validation_files kanban_validation_rules""".split()
PUBLICATION_RACE_COMMANDS = ("push", "fetch", "merge-base", "reset", "merge")


def isolated_env(overrides=None, *, workspace=None, bin_dir=None, drop_prefixes=()):
    ambient = set(ambient_session_env_keys(os.environ))
    env = {key: value for key, value in os.environ.items() if key not in ambient and not key.startswith(drop_prefixes)}
    if bin_dir is not None:
        env["PATH"] = str(bin_dir) + os.pathsep + env.get("PATH", os.defpath)
    env.update(overrides or {})
    return _child_env(env, workspace)


def _child_env(env, workspace):
    result = {key: value for key, value in env.items() if key not in SHELL_STARTUP_ENV_KEYS}
    result.setdefault("PATH", os.defpath)
    if workspace is not None:
        result["PIVAN_WORKSPACE_ROOT"] = str(Path(workspace).resolve())
    return result


def run(args, cwd=None, check=False, env=None, *, workspace=None, timeout=None, input=None):
    child_env = isolated_env(workspace=workspace) if env is None else _child_env(env, workspace)
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, check=check,
                          env=child_env, timeout=timeout, input=input)


def git(cwd, *args, check=True, env=None):
    return run(["git", *args], cwd=cwd, check=check, env=env)


def cli(*argv, cwd=None, env=None, workspace=None, timeout=None):
    result = run([sys.executable, *map(str, argv)], cwd=cwd, env=env, workspace=workspace, timeout=timeout)
    try:
        result.json = json.loads(result.stdout)
    except ValueError:
        result.json = None
    return result


def head(repo, ref="HEAD"):
    return git(repo, "rev-parse", ref).stdout.strip()


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@contextmanager
def held_writer(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield fd
    finally:
        os.close(fd)


@contextmanager
def git_mutation_holder(common, anchor):
    program = ("import sys; sys.path.insert(0, sys.argv[1]); from git_mutation_lock import git_mutation\n"
               "with git_mutation(sys.argv[2], anchor=sys.argv[3]):\n"
               " print('held', flush=True); sys.stdin.readline()")
    with subprocess.Popen([sys.executable, "-c", program, str(AGENT), str(common), str(anchor)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=isolated_env()) as child:
        try:
            assert select.select([child.stdout], [], [], 60)[0] and child.stdout.readline().strip() == "held"
            yield child
        finally:
            if child.poll() is None:
                try:
                    child.communicate(timeout=60)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate(timeout=60)
                    raise


class FakeClock:
    def __init__(self):
        self.now = 0.0
        self.delays = []

    def monotonic(self):
        return self.now

    def sleep(self, delay):
        self.delays.append(delay)
        self.now += delay


LOCK_CLOCK_INJECTION = '''\
import atexit, importlib.machinery, os, sys
class _Clock:
    now = 0.0
    def monotonic(self):
        return self.now
    def sleep(self, delay):
        self.now += delay
class _Finder:
    def find_spec(self, name, path, target=None):
        if name != "git_mutation_lock":
            return None
        sys.meta_path.remove(self)
        spec = importlib.machinery.PathFinder.find_spec(name, path)
        load = spec.loader.exec_module
        def exec_module(module):
            load(module)
            clock = module.time = _Clock()
            def record():
                with open(os.environ["LOCK_CLOCK_LOG"], "a") as log:
                    log.write(f"{clock.now!r}\\n")
            atexit.register(record)
        spec.loader.exec_module = exec_module
        return spec
sys.meta_path.insert(0, _Finder())
'''


def lock_clock_env(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "sitecustomize.py").write_text(LOCK_CLOCK_INJECTION)
    inherited = os.environ.get("PYTHONPATH")
    return {"PYTHONPATH": os.pathsep.join(filter(None, (str(directory), inherited))),
            "LOCK_CLOCK_LOG": str(directory / "waits")}


def lock_clock_waits(directory):
    log = Path(directory) / "waits"
    return [wait for wait in map(float, log.read_text().splitlines()) if wait] if log.exists() else []


def executable(path, body, interpreter="sh"):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"#!/bin/{interpreter}\n{body}")
    path.chmod(0o755)
    return path


def recording_proxy(directory, name, body, log, fields=()):
    extra = "".join(f' "${{{field}:-}}"' for field in fields)
    return executable(Path(directory) / name, f"printf '%s\\0' \"$#\"{extra} \"$@\" >> {shlex.quote(str(log))}\n{body}", "bash")


def fake_gh(directory, body, log):
    return recording_proxy(directory, "gh", body, log)


def pinned_cli_driver(path, fake, *prefix):
    imports = [str(HARNESS_ROOT), str(HARNESS_ROOT / "tests")]
    return write_raw(path, f"import sys\nsys.path[:0] = {imports!r}\n"
                     "import cli, managed_tools\nfrom fixtures.fixture_git_cli import once_selected_git\n"
                     "from fixtures.pinned_fake_gh import pinned_fake_gh\n"
                     f"with once_selected_git(managed_tools), pinned_fake_gh({str(fake)!r}):\n"
                     f"    raise SystemExit(cli.main({list(map(str, prefix))!r} + sys.argv[1:]))\n")


def recorded_calls(log, fields=()):
    items = iter(Path(log).read_bytes().split(b"\0")[:-1] if Path(log).exists() else [])
    calls = []
    for count in items:
        extra = {field: next(items).decode() or None for field in fields}
        args = [next(items).decode() for _ in range(int(count))]
        calls.append({"args": args, **extra} if fields else args)
    return calls


def minimal_workspace(root, *files):
    for name in ("AGENTS.md", "README.md", "epics/.keep", *files):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text("# fixture\n")
    return root


def copy_agent_scripts(workspace, names):
    scripts = workspace / "scripts/agent"
    scripts.mkdir(parents=True, exist_ok=True)
    for name in names:
        shutil.copy2(AGENT / f"{name}.py", scripts / f"{name}.py")


def write_workspace_skeleton(ws, epic_slug=EPIC):
    workspace_markers(ws)
    write_raw(ws / ".gitignore", ".pivan-state-log/\n")
    copy_agent_scripts(ws, STUB_SCRIPTS)
    if epic_slug is not None:
        build_epic(ws, epic_slug, kind="ongoing", status="🟡 In progress")


def init_repository(root, *, name=None, email=None, bare=False, synchronous=False):
    if (root / ".git").exists():
        return root
    fixture = sys.modules.get("fixture_git")
    if not bare:
        root.mkdir(parents=True, exist_ok=True)
    if fixture and fixture.copy_repository_seed(root, name=name, email=email, bare=bare, synchronous=synchronous):
        return root
    if bare:
        git(root.parent, "init", "--bare", str(root))
    else:
        git(root, "init", "-b", "main")
    if name is not None:
        for key, value in (("user.name", name), ("user.email", email), ("commit.gpgsign", "false")):
            git(root, "config", key, value)
    if synchronous:
        for key in (("receive.autogc",) if bare else ("gc.autoDetach", "maintenance.autoDetach")):
            git(root, "config", key, "false")
    return root


def seeded_remote_checkout(root, name, prepare):
    def build(destination):
        checkout = init_repository(destination / name, name="Fixture", email="fixture@example.invalid", synchronous=True)
        remote = init_repository(destination / "remote.git", bare=True, synchronous=True)
        prepare(checkout)
        git(checkout, "add", ".")
        git(checkout, "commit", "-m", "seed")
        git(checkout, "remote", "add", "origin", str(remote))
        git(checkout, "push", "-u", "origin", "main")
        git(remote, "symbolic-ref", "HEAD", "refs/heads/main")

    checkout, remote = root / name, root / "remote.git"
    root.mkdir(parents=True, exist_ok=True)
    fixture = sys.modules.get("fixture_git")
    if fixture and fixture.copy_repository_layout(root, key=("remote-checkout", name, prepare), build=build):
        git(checkout, "remote", "set-url", "origin", str(remote))
    else:
        build(root)
    return checkout, remote


def init_repo_with_remote(tmp, epic_slug=EPIC, *, prepare=None, _seeded=True):
    remote = tmp / "remote.git"
    fixture = sys.modules.get("fixture_git")
    if _seeded and fixture and fixture.copy_repository_layout(
            tmp, key=("publication", epic_slug, prepare),
            build=lambda seed: init_repo_with_remote(seed, epic_slug, prepare=prepare, _seeded=False)):
        ws = tmp / "ws"
        git(ws, "remote", "set-url", "origin", str(remote))
        return ws, remote
    init_repository(remote, bare=True, synchronous=True)
    ws = tmp / "ws"
    write_workspace_skeleton(ws, epic_slug)
    if prepare is not None:
        prepare(ws)
    init_repository(ws, name="Test User", email="test@example.com", synchronous=True)
    git(ws, "add", ".")
    git(ws, "commit", "-m", "initial")
    git(ws, "remote", "add", "origin", str(remote))
    git(ws, "push", "-u", "origin", "main")
    run(["git", "--git-dir", str(remote), "symbolic-ref", "HEAD", "refs/heads/main"], check=True)
    return ws, remote


class StubWorkspace:
    def __init__(self, root):
        self.root = root
        self.ws, self.remote = init_repo_with_remote(root)
        from task_stub_publication import TaskStubPublication
        self.stub = TaskStubPublication(self.ws, AGENT.parent)
        self.real_run = self.stub.run

    def push_from_clone(self, files, message="remote advancement"):
        other = self.root / "other"
        git(self.root, "clone", str(self.remote), str(other))
        for key, value in (("user.name", "Other"), ("user.email", "other@example.com")):
            git(other, "config", key, value)
        for name, text in files.items():
            (other / name).parent.mkdir(parents=True, exist_ok=True)
            (other / name).write_text(text)
        git(other, "add", ".")
        git(other, "commit", "-m", message)
        git(other, "push", "origin", "main")
        return head(other)


def create_stub(ws, *extra, env=None, epic=EPIC, slug="new-task", title="New Task", json_output=True):
    return cli("scripts/agent/rh-create-task-stub.py", f"epics/{epic}", slug, *CLASSIFICATION, "--title", title,
               *(["--json"] if json_output else []), *extra, cwd=ws, env=env)


def tool_env(root, ws, outbox=None, **extra):
    return {**os.environ, "PATH": f"{root / 'bin'}{os.pathsep}{os.environ['PATH']}", "REAL_GIT": shutil.which("git"),
            "PIVAN_WORKSPACE_ROOT": str(ws), **({"PIVAN_TASK_CREATED_CHANNEL": str(outbox)} if outbox else {}), **extra}


def channel(root, ws, origin, name="channel"):
    path = root / name
    path.mkdir()
    (path / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": origin,
                                                   "workspaceRoot": str(ws.resolve())}))
    return path


def ready_capability(channel, *, enabled=True):
    return write_raw(channel / "ready-capability.json", json.dumps({"taskReady": 1, "enabled": enabled}))


def pending_capability(channel):
    return write_raw(channel / "pending-capability.json", json.dumps({"schemaVersion": 1, "pendingPublication": 1}))


def handoff_requests(channel):
    return [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]


def start_outcome(channel, publication_id):
    outcome = {"status": "started", "message": "fixture transport acknowledgment only"}
    write_raw(channel / f"outcome-{publication_id}.json", json.dumps(outcome))
    return outcome


def finalize_stub_checklist(task):
    path = task / "checklist.md"
    text = path.read_text()
    marker = "**Task creation state:** creating"
    assert marker in text
    return write_raw(path, text.replace(marker, "**Task creation state:** finalized", 1))


def publication_cli(workspace, env, *args):
    return cli(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py", HARNESS_ROOT, "--workspace", workspace,
               *args, cwd=workspace, env=env)


def receipts(path):
    return [json.loads(p.read_text()) for p in sorted(Path(path).glob("receipt-*.json"))]


SITE_INJECTION = '''\
import os
from pathlib import Path
import subprocess
import sys
original_run = subprocess.run
def owned(kwargs):
    return (os.environ["RACE_MODE"] != "ordinary"
            and Path(kwargs.get("cwd", ".")).resolve() == (Path(os.environ["RACE_ROOT"]) / "ws").resolve())
def run(args, *positional, **kwargs):
    if isinstance(args, list) and len(args) > 1 and args[0] == "git" and args[1] in RACE_COMMANDS and owned(kwargs):
        args = [sys.executable, os.environ["RACE_FIXTURE"], *args[1:]]
    return original_run(args, *positional, **kwargs)
subprocess.run = run
original_popen = subprocess.Popen
def popen(args, *positional, **kwargs):
    if (isinstance(args, list) and len(args) > 11 and args[5] == "executor" and args[10] == "git"
            and args[11] in RACE_COMMANDS and owned(kwargs)):
        args = [*args[:10], sys.executable, os.environ["RACE_FIXTURE"], *args[11:]]
    return original_popen(args, *positional, **kwargs)
subprocess.Popen = popen
'''


def publication_race_environment(root, ws, mode="tip", *, source_cli=False):
    wrapper = root / "bin/git"
    wrapper.parent.mkdir()
    with (ws / ".git/info/exclude").open("a") as exclude:
        exclude.write("\n/scratch.noindex/\n")
    fixture = HARNESS_ROOT / "tests/fixtures/task_publication_race.py"
    wrapper.write_text(f'#!/bin/sh\ncase "$1" in {"|".join(PUBLICATION_RACE_COMMANDS)}) ;;\n'
                       '  *) exec "$REAL_GIT" "$@" ;;\nesac\n'
                       f'exec {shlex.quote(sys.executable)} {shlex.quote(str(fixture))} "$@"\n')
    wrapper.chmod(0o755)
    channel(root, ws, "publication-race")
    env = {**os.environ, "PATH": str(wrapper.parent) + os.pathsep + os.environ["PATH"],
           "PYTHONDONTWRITEBYTECODE": "1", "REAL_GIT": shutil.which("git"), "RACE_ROOT": str(root),
           "RACE_MODE": mode, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(root / "channel")}
    if source_cli:
        injection = root / "injection"
        injection.mkdir()
        (injection / "sitecustomize.py").write_text(f"RACE_COMMANDS = {PUBLICATION_RACE_COMMANDS!r}\n"
                                                    + textwrap.dedent(SITE_INJECTION))
        env.update({"PYTHONPATH": str(injection), "RACE_FIXTURE": str(fixture)})
    return env
