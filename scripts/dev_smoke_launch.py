"""Opt-in disposable dev launch. The supervisor, not a stored PID, owns cleanup."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

# The public wrapper runs Python -I; load only this physical checkout's helper.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cargo_worktree import FD, acquire, lease

REPO = Path(__file__).resolve().parent.parent
SCHEMA = "pivan.disposable-dev.v1"
# T1896 demo mode: the marked fictional workspace and the committed base mock.
DEMO_MARKER = "# Disposable Pivan demo workspace\n"
DEMO_BASE_MOCK = REPO / "demo/mocks/base.ts"


def write_receipt(run: Path, receipt: dict) -> None:
    pending = run / "receipt.pending"
    pending.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    pending.replace(run / "receipt.json")
    if receipt.get("evidenceDir"):
        evidence = Path(receipt["evidenceDir"])
        pending = evidence / "receipt.pending"
        pending.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        pending.replace(evidence / "receipt.json")


def read_receipt(run: Path) -> dict:
    receipt = json.loads((run / "receipt.json").read_text(encoding="utf-8"))
    if receipt.get("schema") != SCHEMA or receipt.get("runDir") != str(run):
        raise ValueError("not a disposable dev run receipt")
    return receipt


def inside(path: Path, parent: Path) -> bool:
    return path != parent and parent in path.parents


def validate_paths(workspace: str, scratch: str, instance: str) -> tuple[Path, Path]:
    root = Path(scratch).resolve(strict=True)
    fixture = Path(workspace).resolve(strict=True)
    home = Path.home().resolve()
    protected = [home / name for name in ("Library", ".config", ".pi", ".cargo", ".rustup", ".ssh")]
    if (not root.is_dir() or root == home or root in home.parents
            or any(root == path or inside(root, path) for path in protected)):
        raise ValueError("scratch must be a dedicated task directory, not HOME, its ancestors or operator state")
    if not inside(fixture, root):
        raise ValueError("workspace must be a disposable fixture strictly inside scratch")
    for name in ("README.md", "AGENTS.md"):
        if not (fixture / name).is_file():
            raise ValueError(f"incompatible fixture: missing {name}")
    for name in ("epics", ".agents/skills"):
        if not (fixture / name).is_dir():
            raise ValueError(f"incompatible fixture: missing {name}")
    if (fixture / ".git").is_file():
        raise ValueError("fixture must not redirect Git state to an external worktree")
    # A fixture is not a live workspace alias; never follow its symlinked state.
    for directory, dirs, files in os.walk(fixture, followlinks=False):
        for name in dirs + files:
            path = Path(directory) / name
            if path.is_symlink():
                raise ValueError(f"fixture symlinks are not supported: {path}")
    if not re.fullmatch(r"[A-Za-z0-9]{1,48}", instance):
        raise ValueError("instance must contain 1-48 ASCII letters/digits")
    run = root / instance
    if run.exists() or run.is_symlink() or inside(fixture, run) or inside(run, fixture):
        raise ValueError("instance directory must be fresh and separate from the fixture")
    return fixture, run


def check_ports(ports: list[int]) -> None:
    if len(set(ports)) != 3 or any(port < 1024 or port > 65535 for port in ports):
        raise ValueError("three distinct unprivileged ports (1024-65535) are required")
    for port in ports:
        # Check IPv4 and IPv6 localhost; Vite must not silently select another port.
        for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                if family == socket.AF_INET6:
                    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                try:
                    sock.bind((address, port))
                except OSError as error:
                    raise ValueError(f"endpoint unavailable: {address}:{port}: {error}") from error


def child_environment(fixture: Path, run: Path, instance: str, ports: list[int]) -> dict[str, str]:
    # Do not forward provider credentials, shell hooks, TAURI_CONFIG, GUI channels,
    # PIVAN_SOURCE_*, task routing, npm config or user Python startup configuration.
    env = {key: os.environ[key] for key in ("PATH", "LANG", "LC_ALL", "DEVELOPER_DIR", "SDKROOT", "VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "VITE_PIVAN_MANUAL_DIAGNOSTIC", "VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP") if key in os.environ}
    home = Path.home()
    for key, default in (("CARGO_HOME", home / ".cargo"), ("RUSTUP_HOME", home / ".rustup")):
        path = Path(os.environ.get(key, str(default))).resolve()
        if path.is_dir():
            env[key] = str(path)
    cargo_bin = Path(env.get("CARGO_HOME", str(home / ".cargo"))) / "bin"
    env["PATH"] = os.pathsep.join((env.get("PATH", os.defpath), str(cargo_bin)))
    for tool in ("node", "npm", "npx", "cargo", "rustc"):
        if not shutil.which(tool, path=env["PATH"]):
            raise ValueError(f"missing build prerequisite: {tool}; prepare the checkout/toolchain before smoke")
    # Preserve the selected interpreter via a python3-only adapter. Do not pass
    # PIVAN_HARNESS_PYTHON for an ordinary contributor Python of another minor.
    env.update({
        "HOME": str(run / "home"),
        "TMPDIR": str(run / "tmp"),
        "XDG_CONFIG_HOME": str(run / "home/.config"),
        "XDG_CACHE_HOME": str(run / "home/.cache"),
        "XDG_DATA_HOME": str(run / "home/.local/share"),
        "PIVAN_WORKSPACE_ROOT": str(fixture),
        "PIVAN_PRIMARY_REPO_PATH": str(REPO),
        "PIVAN_REPOSITORIES_ROOT": str(run / "repositories"),
        "PIVAN_WORKTREE_ROOT": str(run / "worktrees"),
        "PIVAN_DEV_INSTANCE_ID": instance,
        "PIVAN_DEV_PORT": str(ports[0]),
        "PIVAN_DEV_HMR_PORT": str(ports[1]),
        "PIVAN_DEV_BRIDGE_PORT": str(ports[2]),
        "PIVAN_STATE_LOG_DIR": str(run / "state-log"),
        "PIVAN_DEV_BRIDGE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    return env


def source_harness_probe(env: dict[str, str]) -> dict:
    """Check this checkout, not a same-version helper found through PATH."""
    checkout = REPO.resolve(strict=True)
    package = checkout / "tools/pivan-harness"
    for name in ("cli.py", "managed_tools.py", "runtime_context.py", "app_interface.py", "git_index_lock.py", "runtime"):
        path = (package / name).resolve()
        valid_kind = path.is_dir() if name == "runtime" else path.is_file()
        if not inside(path, checkout) or not valid_kind:
            raise ValueError(f"source harness package invalid: {package / name}; repair this checkout, no fallback")
    cli = (package / "cli.py").resolve(strict=True)
    python = Path(sys.executable).resolve(strict=True)

    def probe(args: list[str], request: str = "") -> str:
        # Bound accepted output in memory; child output never enters diagnostics.
        with tempfile.TemporaryFile() as output:
            try:
                result = subprocess.run([str(python), "-E", "-s", "-B", str(cli), *args],
                                        input=request.encode(), stdout=output, stderr=output,
                                        env=env, cwd=checkout, timeout=10)
            except (OSError, subprocess.TimeoutExpired) as error:
                raise ValueError(f"source harness probe unavailable/timed out: {cli}; repair source/Python, no fallback") from error
            output.seek(0)
            raw = output.read(16385)
        if result.returncode or len(raw) > 16384:
            raise ValueError(f"source harness probe failed (exit {result.returncode}, output limit 16384): {cli}; no fallback")
        return raw.decode("utf-8")

    version = probe(["--version"]).strip()
    if not re.fullmatch(r"pivan-harness [0-9][A-Za-z0-9.+-]{0,80}", version):
        raise ValueError(f"source harness returned invalid version: {cli}; no fallback")
    request = {"version": 1, "id": "disposable-source-probe", "operation": "capabilities", "workspace": None, "payload": {}}
    response = json.loads(probe(["app"], json.dumps(request)))
    if (not isinstance(response, dict) or response.get("ok") is not True
            or response.get("version") != 1 or response.get("id") != request["id"]
            or response.get("operation") != "capabilities" or response.get("effects") != []
            or not isinstance(response.get("result"), dict)
            or not isinstance(response["result"].get("operations"), list)
            or "source-worktree.inspect" not in response["result"].get("operations", [])):
        raise ValueError(f"source harness app capabilities invalid: {cli}; no fallback")
    return {"mode": "source", "checkout": str(checkout), "cli": str(cli), "python": str(python),
            "probe": {"status": "passed", "version": version, "appCapabilities": True}}


def install_source_harness(run: Path, selection: dict, env: dict[str, str], *, repair_fixture=False, branch_health_fixture=False) -> None:
    adapter = run / "bin/pivan-harness"
    dispatch = run / "bin/source-harness.py"
    marker = run / "harness-invocation.json"
    selection.update(adapter=str(adapter), invocationMarker=str(marker))
    entry = selection["cli"]
    if repair_fixture or branch_health_fixture:
        filename = "protected_branch_native.py" if branch_health_fixture else "remote_ci_repair_app.py"
        provider = REPO / "tools/pivan-harness/tests/fixtures" / filename
        if not provider.is_file() or not inside(provider.resolve(), REPO.resolve()):
            raise ValueError("source provider fixture missing or redirected; no live fallback")
        entry = str(provider)
        selection["providerFixture"] = entry
    # Fixed-size last-dispatch evidence, not an argv/payload audit. exec preserves
    # stdin, output, signals and exit status, including the native parent stream.
    dispatch.write_text(
        "import json, os, pathlib, sys\n"
        f"python = {selection['python']!r}\ncli = {selection['cli']!r}\nentry = {entry!r}\nmarker = pathlib.Path({str(marker)!r})\n"
        "record = dict(cli=cli, python=python, pid=os.getpid(), parentPid=os.getppid(), "
        "kind='app' if sys.argv[1:2] == ['app'] else 'cli', event='dispatch')\n"
        "pending = marker.with_suffix('.' + str(os.getpid()) + '.pending')\n"
        "pending.write_text(json.dumps(record) + '\\n', encoding='utf-8')\n"
        "pending.replace(marker)\n"
        "os.execv(python, [python, '-E', '-s', '-B', entry if sys.argv[1:2] == ['app'] else cli, *sys.argv[1:]])\n", encoding="utf-8")
    adapter.write_text(f"#!/bin/sh\nexec {shlex.quote(selection['python'])} -I -B {shlex.quote(str(dispatch))} \"$@\"\n", encoding="utf-8")
    adapter.chmod(0o700)
    env["PIVAN_APP_OPERATIONS_CLI"] = str(adapter)
    # Native capability readers and Pi child helpers must use the same selected
    # source package as app operations, never the operator's installed runtime.
    env["PIVAN_HARNESS_RUNTIME_ROOT"] = str(Path(selection["checkout"]) / "tools/pivan-harness/runtime")


def group_members() -> list[int]:
    result = subprocess.run(["/bin/ps", "-axo", "pid=,pgid=,stat="], check=True, text=True, capture_output=True)
    group = os.getpid()
    members = []
    for line in result.stdout.splitlines():
        pid, pgid, state = line.split()
        if int(pgid) == group and int(pid) != group and not state.startswith("Z"):
            members.append(int(pid))
    return members


def cleanup(child: subprocess.Popen | None, receipt: dict) -> None:
    # The live supervisor is the session/group leader, so this group cannot be
    # recycled. Stored receipt PIDs are never accepted as kill authority.
    if os.getpgrp() != os.getpid():
        raise RuntimeError("cleanup refused: supervisor does not own its process group")
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    os.killpg(os.getpid(), signal.SIGTERM)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if child:
            child.poll()
        # ps itself joins our group; exclude it by having it exec and exit before
        # inspecting liveness below.
        remaining = []
        for pid in group_members():
            try:
                os.kill(pid, 0)
                remaining.append(pid)
            except ProcessLookupError:
                pass
        if not remaining:
            listening = []
            for port in receipt["ports"]:
                for address in ("127.0.0.1", "::1"):
                    try:
                        with socket.create_connection((address, port), timeout=0.2):
                            listening.append(f"{address}:{port}")
                    except OSError:
                        pass
            if listening:
                receipt["remainingEndpoints"] = listening
                raise RuntimeError(f"owned group stopped but endpoints still listen: {listening}; no foreign process was killed")
            receipt["cleanup"] = "owned process group stopped; endpoints closed; evidence retained"
            return
        time.sleep(0.1)
    receipt["remainingPids"] = remaining
    raise RuntimeError(f"cleanup incomplete; remaining owned PIDs: {remaining}")


def checked_about(payload: dict, receipt: dict) -> dict:
    result = payload.get("result", {})
    about = result.get("about", {})
    expected = {
        "workspaceRoot": receipt["workspace"],
        "devInstanceId": receipt["instance"],
        "devPort": str(receipt["ports"][0]),
        "devBridgePort": str(receipt["ports"][2]),
        "buildMode": "development",
    }
    if payload.get("ok") is not True or result.get("ok") is not True:
        raise ValueError("bridge identity command did not succeed")
    for key, value in expected.items():
        if about.get(key) != value:
            raise ValueError(f"bridge identity mismatch for {key}: expected {value!r}, got {about.get(key)!r}")
    pid = about.get("pid")
    if type(pid) is not int or pid <= 0 or os.getpgid(pid) != os.getpid():
        raise ValueError("ready app PID is not owned by this supervisor")
    return about


def supervise(run: Path, timeout: float, build_fd: int) -> int:
    # This is a fresh isolated process: only stdio and this passed lease survive.
    if build_fd != FD:
        os.dup2(build_fd, FD)
        os.close(build_fd)
    acquire(REPO.resolve(strict=True))
    receipt = read_receipt(run)
    env = dict(os.environ)
    child = None
    stopped = False

    def request_stop(_signum, _frame):
        nonlocal stopped
        stopped = True

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    receipt["supervisorPid"] = os.getpid()
    write_receipt(run, receipt)
    evidence = Path(receipt.get("evidenceDir", run))
    try:
        verify_build_binding(receipt)
        with (evidence / "launch.log").open("w") as launch_log, (evidence / "readiness.log").open("w") as health_log:
            child = subprocess.Popen(["/bin/bash", str(REPO / "launch-dev.sh"), "--foreground"], cwd=REPO, env=env, stdout=launch_log, stderr=subprocess.STDOUT, pass_fds=(FD,))
            receipt["launchPid"] = child.pid
            write_receipt(run, receipt)
            bridge = ["/bin/bash", str(REPO / "scripts/dev_bridge.sh")]
            health = subprocess.Popen(bridge + ["wait-health", str(int(timeout * 1000))], env=env, stdout=health_log, stderr=subprocess.STDOUT)
            deadline = time.monotonic() + timeout + 5
            while health.poll() is None:
                if stopped or (run / "stop").exists():
                    raise RuntimeError("stop requested before readiness")
                if child.poll() is not None:
                    receipt["launchExitCode"] = child.returncode
                    raise RuntimeError(f"launch exited before readiness: {child.returncode}; see launch.log")
                if time.monotonic() > deadline:
                    raise RuntimeError("readiness deadline exceeded; see readiness.log")
                time.sleep(0.1)
            if health.returncode:
                raise RuntimeError("bridge/frontend readiness failed; see readiness.log")
            identity = subprocess.run(bridge + ["get-about-info"], env=env, capture_output=True, text=True, timeout=15, check=True)
            payload = json.loads(identity.stdout)
            (evidence / "about.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            receipt["appPid"] = checked_about(payload, receipt)["pid"]
            verify_build_binding(receipt)
            receipt["status"] = "ready"
            write_receipt(run, receipt)
            while not stopped and not (run / "stop").exists():
                if child.poll() is not None:
                    raise RuntimeError(f"launch exited after readiness: {child.returncode}; see launch.log")
                time.sleep(0.2)
        receipt["status"] = "stopped"
    except Exception as error:
        receipt.update(status="failed", error=str(error))
    finally:
        try:
            cleanup(child, receipt)
            # Stop callers may launch again as soon as the terminal receipt is
            # visible. Settle the lease first, not later at interpreter exit.
            os.close(FD)
        except Exception as error:
            receipt.update(status="failed", cleanup=str(error))
        write_receipt(run, receipt)
    return 0 if receipt["status"] == "stopped" else 1


def managed_paths(args):
    """Explicit task mode; standalone --scratch never infers a task from ambient env."""
    task = getattr(args, "task_path", None)
    if not task:
        return None
    sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
    from task_scratch import task_scratch_path
    root = task_scratch_path(task)
    if Path(args.scratch) != root:
        raise ValueError("managed --scratch must be the canonical task root")
    disposable = task_scratch_path(task, category="disposable", create=True)
    evidence = task_scratch_path(task, category="evidence", create=True)
    args.scratch = str(disposable)
    return evidence


def build_binding(target: Path) -> dict:
    from task_scratch import path_identity
    source = REPO.resolve(strict=True)
    return dict(source=path_identity(source), native=path_identity(target.parent),
                target=path_identity(target) if target.exists() else None)


def verify_build_binding(receipt: dict) -> None:
    if not receipt.get("buildBinding"):
        return  # Standalone and saved v1 receipts retain their original contract.
    target = managed_target(receipt["taskPath"])
    if str(target) != receipt["buildDir"]:
        raise ValueError("managed Cargo target changed")
    expected, current = receipt["buildBinding"], build_binding(target)
    if (expected["source"] != current["source"] or expected["native"] != current["native"]
            or expected["target"] is not None and expected["target"] != current["target"]):
        raise ValueError("managed Cargo source/target identity replaced during launch")
    # An absent target may be created only by this admitted build. Bind the actual
    # result before certifying readiness; future checks must see that same inode.
    receipt["buildBinding"] = current


def managed_target(task: str) -> Path:
    """Read existing task/Git ownership; never adopt a checkout by its basename."""
    sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
    from task_scratch import no_symlink_components, path_identity, task_scratch_path, task_workspace
    from task_worktree_owner import git, owner
    task_path = Path(os.path.abspath(task))
    workspace = task_workspace(task_path)
    source = REPO.resolve(strict=True)
    receipt = owner(source)  # physical linked registration; primary is refused
    expected = dict(workspace=str(workspace), task=str(task_path.relative_to(workspace)),
                    workspaceIdentity=path_identity(workspace), taskIdentity=path_identity(task_path), exclusive=True)
    if any(receipt.get(key) != value for key, value in expected.items()):
        raise ValueError("managed source worktree is not exclusively owned by this task")
    if Path(git(source, "rev-parse", "--show-toplevel")).resolve() != source:
        raise ValueError("managed source is not the Git checkout root")
    metadata = json.loads((task_path / "kanban.json").read_text())
    branch = git(source, "branch", "--show-current")
    records = [item for item in metadata.get("repositories", [])
               if item.get("featureBranch") == branch and item.get("name") == "pivan"
               and item.get("baseBranch") in ("main", "origin/main")]
    alias = task_scratch_path(task_path) / "source-worktrees/pivan"
    if len(records) != 1 or not alias.is_symlink() or alias.resolve(strict=True) != source:
        raise ValueError("managed source does not match the current task repository/alias")
    target = source / "src-tauri/target"
    no_symlink_components(target, source)
    if target.exists() and not target.is_dir():
        raise ValueError("managed Cargo target must be a physical directory")
    override = os.environ.get("CARGO_TARGET_DIR")
    if override is not None and Path(override) != target:
        raise ValueError("managed smoke refuses a foreign CARGO_TARGET_DIR override")
    return target


def start(args) -> int:
    # Admit before allocating scratch; transfer the same descriptor to the live
    # supervisor and Tauri shell so readiness and runtime share one writer lease.
    target = managed_target(args.task_path) if getattr(args, "task_path", None) else None
    with lease(REPO.resolve(strict=True)) as build_fd:
        return start_admitted(args, target, build_fd)


def install_comparison_provider(run: Path, fixture: Path, env: dict[str, str]) -> None:
    """Only explicit marked disposable smoke may replace provider effects."""
    provider = fixture / ".comparison-provider.json"
    if provider.is_symlink() or not provider.is_file():
        raise ValueError("Git comparison provider fixture missing or redirected")
    adapter = run / "bin/gh"
    adapter.write_text(
        f"#!{sys.executable}\nimport json,pathlib,sys,subprocess\n"
        "if sys.argv[1:] == ['--version']:\n print('gh version 2.98.0 (synthetic comparison fixture)'); sys.exit(0)\n"
        "if sys.argv[1:3] != ['api','graphql']:\n sys.exit('Unsupported fixture provider command')\n"
        f"data=json.loads(pathlib.Path({str(provider)!r}).read_text())\n"
        "fields=dict(arg.split('=',1) for arg in sys.argv if '=' in arg)\n"
        "key=fields.get('owner','')+'/'+fields.get('name','')\n"
        "data=data.get('repositories',{}).get(key,data)\n"
        "if 'error' in data:\n sys.exit(data['error'])\n"
        f"head=data.get('oid') or subprocess.check_output(['git','-C',{str(fixture)!r},'rev-parse','HEAD'],text=True).strip()\n"
        "if '--jq' in sys.argv:\n print(json.dumps({'oid':head,'hasNextPage':data.get('hasNextPage',False),'pulls':data['pulls']})); sys.exit(0)\n"
        "if 'response' in data:\n print(json.dumps(data['response'])); sys.exit(0)\n"
        "nodes=[]\n"
        "for p in data.get('pulls',[]):\n"
        " nodes.append({'number':p['number'],'state':'OPEN',**{prefix+name:p[prefix][field] for prefix in ['head','base'] for name,field in [('RefName','ref'),('RefOid','sha')]},**{prefix+'Repository':({'nameWithOwner':p[prefix]['repo']['full_name']} if p[prefix].get('repo') else None) for prefix in ['head','base']}})\n"
        "ref=None if data.get('unpublished') else {'target':{'oid':head,'associatedPullRequests':{'pageInfo':{'hasNextPage':data.get('hasNextPage',False)},'nodes':nodes}}}\n"
        "print(json.dumps({'data':{'repository':{'ref':ref}}}))\n"
    )
    adapter.chmod(0o700)
    # Debug native selection already supports an explicit tool root. Never alter
    # installed tools or inherit this from the caller; the empty root makes this
    # marked fixture's PATH provider the selected fallback, not real GitHub.
    env["PIVAN_MANAGED_GIT_TOOLS_ROOT"] = str(run / "fixture-git-tools")


def compose_demo_mock(scratch: Path, overlays: list[str], env: dict[str, str]) -> dict:
    """Validate base + overlays with the frontend's own format module before any run exists."""
    handle, pending = tempfile.mkstemp(prefix=".demo-mock-", suffix=".json", dir=scratch)
    os.close(handle)
    pending_path = Path(pending)
    command = ["node", str(REPO / "scripts/demo_mock_compose.mjs"), "--base", str(DEMO_BASE_MOCK)]
    for overlay in overlays:
        command += ["--overlay", str(Path(overlay).absolute())]
    command += ["--out", str(pending_path)]
    result = subprocess.run(command, cwd=REPO, env=env, capture_output=True, text=True, timeout=60)
    if result.returncode:
        pending_path.unlink(missing_ok=True)
        raise ValueError("demo mock refused: " + (result.stderr.strip() or result.stdout.strip())[-2000:])
    identity = json.loads(result.stdout.strip().splitlines()[-1])
    return {"path": pending_path, "base": identity["base"], "overlays": identity["overlays"]}


def free_ports(count: int) -> list[int]:
    sockets = []
    try:
        for _ in range(count):
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.bind(("127.0.0.1", 0))
            sockets.append(sock)
        return [sock.getsockname()[1] for sock in sockets]
    finally:
        for sock in sockets:
            sock.close()


def demo_open(args) -> int:
    """Create the marked fictional demo workspace, then start an isolated demo run."""
    scratch = Path(args.scratch).resolve(strict=True)
    parent = scratch
    if args.task_path:
        sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
        from task_scratch import task_scratch_path
        parent = task_scratch_path(args.task_path, category="disposable", create=True)
    if not re.fullmatch(r"[A-Za-z0-9]{1,40}", args.instance):
        raise ValueError("instance must contain 1-40 ASCII letters/digits")
    fixture = parent / f"{args.instance}workspace"
    if fixture.exists() or fixture.is_symlink():
        raise ValueError(f"demo workspace already exists; choose another --instance: {fixture}")
    for name in ("epics", ".agents/skills"):
        (fixture / name).mkdir(parents=True)
    (fixture / "README.md").write_text("# Demo workspace\n\nAll content shown in demo mode is fictional.\n")
    (fixture / "AGENTS.md").write_text(DEMO_MARKER)
    # Its own repository, so native Git never discovers an enclosing live one.
    subprocess.run(["git", "init", "-q", str(fixture)], check=True)
    ports = [args.port, args.hmr_port, args.bridge_port]
    if not all(ports):
        ports = free_ports(3)
    launch = argparse.Namespace(
        workspace=str(fixture), scratch=str(scratch), instance=args.instance, task_path=args.task_path,
        source_harness=False, git_comparison_fixture=False, branch_health_fixture=False, rpc_fixture=None,
        present_window=args.present_window, port=ports[0], hmr_port=ports[1], bridge_port=ports[2],
        timeout=args.timeout, demo=True, overlay=args.overlay or [])
    status = start(launch)
    if status == 0:
        run = (parent if args.task_path else scratch) / args.instance
        print(f"Demo ready. Bridge: PIVAN_DEV_BRIDGE_PORT={ports[2]} scripts/dev_bridge.sh demo-status", flush=True)
        print(f"Stop: env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir {shlex.quote(str(run))}", flush=True)
    return status


def start_admitted(args, target: Path | None, build_fd: int) -> int:
    evidence_root = managed_paths(args)
    fixture, run = validate_paths(args.workspace, args.scratch, args.instance)
    ports = [args.port, args.hmr_port or args.port + 1, args.bridge_port]
    check_ports(ports)
    env = child_environment(fixture, run, args.instance, ports)
    if args.present_window:
        env["PIVAN_DEV_PRESENT_WINDOW"] = "1"
    rpc_driver = None
    fixture_name = getattr(args, "rpc_fixture", None)
    branch_fixture = getattr(args, "branch_health_fixture", False)
    comparison_fixture = getattr(args, "git_comparison_fixture", False)
    if comparison_fixture and (branch_fixture or fixture_name is not None or
            (fixture / "AGENTS.md").read_text() != "# Disposable Git comparison fixture\n"):
        raise ValueError("git-comparison requires its marked disposable workspace, without other provider fixtures")
    if branch_fixture and (not args.source_harness or fixture_name is not None
            or (fixture / "AGENTS.md").read_text() != "# Disposable protected-branch fixture\n"):
        raise ValueError("branch-health requires its disposable fixture and --source-harness, without a Pi fixture")
    if branch_fixture:
        provider = REPO / "tools/pivan-harness/tests/fixtures/protected_branch_native.py"
        if not provider.is_file() or not inside(provider.resolve(), REPO.resolve()):
            raise ValueError("source provider fixture missing or redirected; no live fallback")
    if fixture_name is not None:
        drivers = {
            "pi-fidelity": ("pi_fidelity_rpc_driver.py", "# Disposable Pi fidelity smoke\n"),
            "pi-measurement": ("pi_error_rpc_driver.py", "# Disposable Pi error smoke workspace\n"),
            "simple-kanban": ("simple_kanban_rpc_driver.py", "# Disposable simple Kanban rollback smoke\n"),
            "operator-messages": ("operator_messages_rpc_driver.py", "# Disposable operator-message count smoke\n"),
            "guided-prompt-capture": ("guided_prompt_capture_rpc_driver.py", "# Disposable guided-prompt capture workspace\n"),
            "task-created": ("task_created_rpc_driver.py", "# Disposable task-created smoke workspace\n"),
            "task-ready": ("task_ready_rpc_driver.py", "# Disposable task-created smoke workspace\n"),
            "task-start-selection": ("task_successor_rpc_driver.py", "# Disposable task-created smoke workspace\n"),
            "remote-ci-repair": ("task_ready_rpc_driver.py", "# Disposable task-created smoke workspace\n"),
            "task-create-session": ("task_create_session_rpc_driver.py", "# Disposable task-created smoke workspace\n"),
        }
        driver, marker = drivers[fixture_name]
        driver_root = "src-tauri/test-fixtures" if fixture_name == "pi-measurement" else "tools/pivan-harness/tests/fixtures"
        rpc_driver = REPO / driver_root / driver
        if (not args.source_harness or not rpc_driver.is_file()
                or not inside(rpc_driver.resolve(), REPO.resolve())
                or (fixture / "AGENTS.md").read_text() != marker):
            raise ValueError(f"{fixture_name} requires its disposable fixture and --source-harness")
        env["PIVAN_PI_RPC_SOURCE"] = "system"
    demo = getattr(args, "demo", False)
    overlays = getattr(args, "overlay", None) or []
    if overlays and not demo:
        raise ValueError("--overlay requires --demo")
    if demo and (fixture_name is not None or branch_fixture or comparison_fixture):
        raise ValueError("--demo is exclusive with --rpc-fixture, --branch-health-fixture and --git-comparison-fixture")
    if demo and (fixture / "AGENTS.md").read_text() != DEMO_MARKER:
        raise ValueError("--demo requires its marked disposable demo workspace")
    composed = compose_demo_mock(Path(args.scratch), overlays, env) if demo else None
    harness = source_harness_probe(env) if args.source_harness else None
    evidence = evidence_root / args.instance if evidence_root else run
    if evidence_root:
        evidence.mkdir(mode=0o700)  # Fresh exclusive evidence namespace; never adopt.
        # Cargo/Tauri always validate current inputs. This is compiler-state
        # reuse, never an existence-only runnable-artifact fast path.
        if managed_target(args.task_path) != target:
            raise ValueError("managed source ownership changed before launch")
        env["CARGO_TARGET_DIR"] = str(target)
        env["PIVAN_STATE_LOG_DIR"] = str(evidence / "state-log")
    run.mkdir(mode=0o700)
    for name in ("home", "tmp", "bin", "repositories", "worktrees"):
        (run / name).mkdir()
    if composed is not None:
        mock_file = run / "demo-mock.json"
        composed["path"].replace(mock_file)
        env["VITE_PIVAN_DEMO"] = "1"
        env["PIVAN_DEMO_MOCK_FILE"] = str(mock_file)
    (run / "bin/python3").symlink_to(sys.executable)
    env["PATH"] = str(run / "bin") + os.pathsep + env["PATH"]
    if comparison_fixture:
        install_comparison_provider(run, fixture, env)
    if harness is not None:
        install_source_harness(run, harness, env, repair_fixture=fixture_name == "remote-ci-repair", branch_health_fixture=branch_fixture)
    if fixture_name == "remote-ci-repair":
        subprocess.run([str(Path(sys.executable).resolve()), "-B", str(REPO / "tools/pivan-harness/tests/fixtures/remote_ci_repair_app.py"),
                        "--environment", str(run), str(fixture)], check=True, env=env, cwd=REPO)
    if rpc_driver is not None:
        adapter = run / "bin/pi"
        adapter.write_text(f"#!/bin/sh\nexec {shlex.quote(str(Path(sys.executable).resolve()))} -B {shlex.quote(str(rpc_driver.resolve()))} \"$@\"\n")
        adapter.chmod(0o700)
    selection = run / "home/Library/Application Support/com.pivan.app/workspace.json"
    selection.parent.mkdir(parents=True)
    selection.write_text(json.dumps({"workspaceRoot": str(fixture)}) + "\n", encoding="utf-8")
    receipt = {"schema": SCHEMA, "status": "starting", "workspace": str(fixture), "runDir": str(run), "home": env["HOME"], "instance": args.instance, "ports": ports, "launchLog": str(evidence / "launch.log")}
    receipt["presentWindow"] = args.present_window
    receipt["syntheticGitComparisonProvider"] = comparison_fixture
    if composed is not None:
        receipt["demo"] = {"mock": env["PIVAN_DEMO_MOCK_FILE"], "base": composed["base"], "overlays": composed["overlays"]}
    if evidence_root:
        receipt.update(evidenceDir=str(evidence), disposableDir=str(run), buildDir=env["CARGO_TARGET_DIR"], taskPath=str(args.task_path),
                       buildBinding=build_binding(target),
                       buildOwnership="exclusive source worktree; not run-owned disposable scratch",
                       buildValidation="Tauri/Cargo validates current inputs on every launch; no skip-build reuse",
                       resourcePolicy="compact evidence seven days; registered runtime and source-worktree Cargo output separately six hours after canonical closure; no run cleanup of build output; npm/Pi dependencies remain checkout-local")
    if harness is not None:
        receipt["harness"] = harness
        print(f"Source harness probe passed: {harness['cli']} (Python {harness['python']}); native invocation not yet proven", flush=True)
    write_receipt(run, receipt)
    with (evidence / "supervisor.log").open("w") as log:
        supervisor = subprocess.Popen([sys.executable, "-I", "-B", str(Path(__file__).resolve()), "_supervise", str(run), str(args.timeout), str(build_fd)], env=env, cwd=REPO, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(build_fd,))
    print(f"Launch initiated; receipt: {run / 'receipt.json'}", flush=True)
    deadline = time.monotonic() + args.timeout + 35
    try:
        while time.monotonic() < deadline:
            receipt = read_receipt(run)
            if receipt["status"] == "ready":
                print(json.dumps(receipt, indent=2), flush=True)
                return 0
            if receipt["status"] == "failed" or supervisor.poll() is not None:
                print(json.dumps(receipt, indent=2), file=sys.stderr)
                return receipt.get("launchExitCode") or 1
            time.sleep(0.1)
        raise RuntimeError(f"supervisor did not report readiness; inspect {run}")
    except BaseException:
        (run / "stop").touch()
        raise


def stop(run_dir: str) -> int:
    run = Path(run_dir).resolve(strict=True)
    receipt = read_receipt(run)
    if receipt["status"] not in ("stopped", "failed"):
        (run / "stop").touch(exist_ok=True)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            receipt = read_receipt(run)
            if receipt["status"] in ("stopped", "failed"):
                break
            time.sleep(0.1)
    print(json.dumps(receipt, indent=2))
    return 0 if receipt["status"] == "stopped" else 1


def main() -> int:
    if len(sys.argv) == 5 and sys.argv[1] == "_supervise":
        return supervise(Path(sys.argv[2]), float(sys.argv[3]), int(sys.argv[4]))
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    launch = commands.add_parser("start", help="launch and return only after matching app readiness")
    for name in ("workspace", "scratch", "instance"):
        launch.add_argument("--" + name, required=True)
    launch.add_argument("--task-path", help="explicit managed task identity; resolve evidence/disposable with source tooling")
    launch.add_argument("--source-harness", action="store_true", help="use and probe only this checkout's source harness (no installed fallback)")
    launch.add_argument("--git-comparison-fixture", action="store_true", help="explicit disposable-only synthetic GitHub PR facts; no credentials/network or Pi worker")
    launch.add_argument("--branch-health-fixture", action="store_true", help="explicit protected-branch provider fixture; requires marked workspace/source harness and starts no Pi worker")
    launch.add_argument("--present-window", action="store_true", help="opt in to visible/focused dev startup without always-on-top; readiness is not a live-smoke pass")
    launch.add_argument("--rpc-fixture", choices=("pi-fidelity", "pi-measurement", "simple-kanban", "operator-messages", "guided-prompt-capture", "task-created", "task-ready", "task-create-session", "remote-ci-repair", "task-start-selection"), help="explicit disposable provider-free fixture; never inherited")
    launch.add_argument("--demo", action="store_true", help="demo mode: fictional mocks instead of native data; requires the marked demo workspace")
    launch.add_argument("--overlay", action="append", help="with --demo: demo overlay JSON applied in order (repeatable)")
    launch.add_argument("--port", type=int, required=True)
    launch.add_argument("--hmr-port", type=int)
    launch.add_argument("--bridge-port", type=int, required=True)
    launch.add_argument("--timeout", type=float, default=180, help="readiness seconds (default 180)")
    demo = commands.add_parser("demo-open", help="create a marked fictional demo workspace and start demo mode")
    demo.add_argument("--scratch", required=True, help="dedicated scratch root (canonical task root with --task-path)")
    demo.add_argument("--task-path", help="explicit managed task identity")
    demo.add_argument("--instance", default="demo", help="fresh run name (default: demo)")
    demo.add_argument("--overlay", action="append", help="demo overlay JSON applied in order (repeatable)")
    demo.add_argument("--present-window", action="store_true", help="explicitly authorized visible/focused window")
    for name in ("--port", "--hmr-port", "--bridge-port"):
        demo.add_argument(name, type=int, help="fixed port (default: three free ports)")
    demo.add_argument("--timeout", type=float, default=180, help="readiness seconds (default 180)")
    shutdown = commands.add_parser("stop", help="request owned cleanup; retain all evidence")
    shutdown.add_argument("--run-dir", required=True)
    args = parser.parse_args()
    if args.command == "stop":
        return stop(args.run_dir)
    if not 0 < args.timeout <= 1800:
        parser.error("timeout must be > 0 and <= 1800 seconds")
    if args.command == "demo-open":
        return demo_open(args)
    return start(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
