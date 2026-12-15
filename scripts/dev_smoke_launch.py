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
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cargo_worktree import FD, acquire, lease

REPO = Path(__file__).resolve().parent.parent
SCHEMA = "pivan.disposable-dev.v1"
DEMO_MARKER = "# Disposable Pivan demo workspace\n"
DEMO_BASE_MOCK = REPO / "demo/mocks/base.ts"
CLEANUP_CONFIRMED = "owned process group stopped; endpoints closed; evidence retained"
TERMINAL = ("stopped", "exited", "failed")
EXPECTED_EXIT_WAIT = 30
ORIGIN_RELAUNCH_WAIT = 10
GIT_PUBLISHING_RPC_FIXTURES = frozenset({"task-created", "task-ready", "remote-ci-repair", "task-create-session"})
GIT_ADAPTER_WAIT = 5
GIT_VERSION_TIMEOUT = 10
LOOPBACK = ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1"))
LAUNCH_OPTIONS = {"sourceHarness": "source_harness", "rpcFixture": "rpc_fixture",
                  "gitComparisonFixture": "git_comparison_fixture", "branchHealthFixture": "branch_health_fixture"}


def write_receipt(run: Path, receipt: dict) -> None:
    locations = (Path(receipt["evidenceDir"]), run) if receipt.get("evidenceDir") else (run,)
    content = json.dumps(receipt, indent=2) + "\n"
    for location in locations:
        pending = location / "receipt.pending"
        pending.write_text(content, encoding="utf-8")
        pending.replace(location / "receipt.json")


def read_receipt(run: Path) -> dict:
    receipt = json.loads((run / "receipt.json").read_text(encoding="utf-8"))
    if receipt.get("schema") != SCHEMA or receipt.get("runDir") != str(run):
        raise ValueError("not a disposable dev run receipt")
    return receipt


def inside(path: Path, parent: Path) -> bool:
    return path != parent and parent in path.parents


def scratch_root(scratch: str) -> Path:
    root = Path(scratch).resolve(strict=True)
    home = Path.home().resolve()
    protected = [home / name for name in ("Library", ".config", ".pi", ".cargo", ".rustup", ".ssh")]
    if (not root.is_dir() or root == home or root in home.parents
            or any(root == path or inside(root, path) for path in protected)):
        raise ValueError("scratch must be a dedicated task directory, not HOME, its ancestors or operator state")
    return root


def instance_path(root: Path, instance: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9]{1,48}", instance):
        raise ValueError("instance must contain 1-48 ASCII letters/digits")
    return root / instance


def validate_fixture(fixture: Path, root: Path) -> None:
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
    for directory, dirs, files in os.walk(fixture, followlinks=False):
        for name in dirs + files:
            path = Path(directory) / name
            if path.is_symlink():
                raise ValueError(f"fixture symlinks are not supported: {path}")


def validate_paths(workspace: str, scratch: str, instance: str) -> tuple[Path, Path]:
    root = scratch_root(scratch)
    fixture = Path(workspace).resolve(strict=True)
    validate_fixture(fixture, root)
    run = instance_path(root, instance)
    if run.exists() or run.is_symlink() or inside(fixture, run) or inside(run, fixture):
        raise ValueError("instance directory must be fresh and separate from the fixture")
    return fixture, run


def validate_port_numbers(ports: list[int]) -> None:
    if (not isinstance(ports, list) or len(ports) != 3
            or any(type(port) is not int or port < 1024 or port > 65535 for port in ports)
            or len(set(ports)) != 3):
        raise ValueError("three distinct unprivileged ports (1024-65535) are required")


def check_ports(ports: list[int]) -> None:
    validate_port_numbers(ports)
    for port in ports:
        if obstruction := port_obstruction(port):
            raise ValueError(f"endpoint unavailable: port {port}: {obstruction}")


def child_environment(fixture: Path, run: Path, instance: str, ports: list[int]) -> dict[str, str]:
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
        "PIVAN_DEV_NO_WATCH": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    return env


def source_harness_probe(env: dict[str, str]) -> dict:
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


def source_provider_fixture(filename: str) -> Path:
    provider = REPO / "tools/pivan-harness/tests/fixtures" / filename
    if not provider.is_file() or not inside(provider.resolve(), REPO.resolve()):
        raise ValueError("source provider fixture missing or redirected; no live fallback")
    return provider


def install_source_harness(run: Path, selection: dict, env: dict[str, str], *, repair_fixture=False, branch_health_fixture=False) -> None:
    adapter = run / "bin/pivan-harness"
    dispatch = run / "bin/source-harness.py"
    marker = run / "harness-invocation.json"
    selection.update(adapter=str(adapter), invocationMarker=str(marker))
    entry = selection["cli"]
    if repair_fixture or branch_health_fixture:
        filename = "protected_branch_native.py" if branch_health_fixture else "remote_ci_repair_app.py"
        entry = str(source_provider_fixture(filename))
        selection["providerFixture"] = entry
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
    env["PIVAN_HARNESS_RUNTIME_ROOT"] = str(Path(selection["checkout"]) / "tools/pivan-harness/runtime")


def group_members(group: int | None = None) -> list[int]:
    leader = os.getpid() if group is None else group
    result = subprocess.run(["/bin/ps", "-axo", "pid=,pgid=,stat="], check=True, text=True, capture_output=True)
    members = []
    for line in result.stdout.splitlines():
        pid, pgid, state = line.split()
        if int(pgid) == leader and (group is not None or int(pid) != leader) and not state.startswith("Z"):
            members.append(int(pid))
    return members


def lsof_listeners(output: str, endpoints: set[str]) -> set[tuple[int, str]]:
    listeners = set()
    pid, command = None, ""
    for line in output.splitlines():
        field, value = line[:1], line[1:]
        if field == "p":
            pid, command = (int(value) if re.fullmatch(r"[1-9][0-9]*", value) else None), ""
        elif field == "c":
            command = value
        elif field == "n" and value in endpoints and pid is not None and command:
            listeners.add((pid, command))
    return listeners


def ss_listeners(output: str, endpoints: set[str]) -> set[tuple[int, str]]:
    listeners = set()
    for line in output.splitlines():
        fields = line.split(maxsplit=5)
        if len(fields) == 6 and fields[3] in endpoints:
            listeners.update((int(pid), command) for command, pid in
                             re.findall(r'\("([^"]+)",pid=([1-9][0-9]*),fd=\d+\)', fields[5]))
    return listeners


def listener_owner(family: int, address: str, port: int) -> dict:
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    ipv4 = family == socket.AF_INET
    endpoints = {f"{address}:{port}", f"*:{port}"}
    endpoints.update({f"0.0.0.0:{port}"} if ipv4 else {f"[{address}]:{port}", f"[::]:{port}"})
    if sys.platform == "darwin":
        tool = "lsof"
        args = ["-nP", "-a", f"-i{'4' if ipv4 else '6'}TCP:{port}", "-sTCP:LISTEN", "-Fpcn"]
        parse = lsof_listeners
    elif sys.platform.startswith("linux"):
        tool = "ss"
        args = ["-H", "-ltnp", "-4" if ipv4 else "-6", f"sport = :{port}"]
        parse = ss_listeners
    else:
        return unavailable(f"listener lookup not supported on {sys.platform}")
    try:
        result = subprocess.run([tool, *args], capture_output=True, text=True, errors="replace", timeout=1)
    except FileNotFoundError:
        return unavailable(f"{tool} not found")
    except subprocess.TimeoutExpired:
        return unavailable(f"{tool} timed out")
    except OSError as error:
        return unavailable(f"{tool} could not run: {error.strerror or type(error).__name__}")
    if result.returncode:
        return unavailable(f"{tool} returned {result.returncode} (lookup failed or no visible listener)")
    listeners = parse(result.stdout, endpoints)
    if not listeners:
        return unavailable(f"{tool} found no visible PID and command for this endpoint")
    if len(listeners) != 1:
        return unavailable(f"{tool} found multiple possible owners")
    pid, command = listeners.pop()
    try:
        owned = os.getpgid(pid) == os.getpid()
    except OSError as error:
        return unavailable(f"process group for PID {pid} could not be read: {error.strerror or type(error).__name__}")
    return {"pid": pid, "command": command, "ownedGroup": owned}


def cleanup(child: subprocess.Popen | None, receipt: dict) -> None:
    if os.getpgrp() != os.getpid():
        raise RuntimeError("cleanup refused: supervisor does not own its process group")
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    os.killpg(os.getpid(), signal.SIGTERM)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if child:
            child.poll()
        remaining = []
        for pid in group_members():
            try:
                os.kill(pid, 0)
                remaining.append(pid)
            except ProcessLookupError:
                pass
        if not remaining:
            listening = []
            for role, port in zip(("dev", "hmr", "bridge"), receipt["ports"]):
                for family, address in LOOPBACK:
                    try:
                        with socket.create_connection((address, port), timeout=0.2):
                            listening.append((role, family, address, port))
                    except OSError:
                        pass
            if listening:
                endpoints, summary = [], []
                for role, family, address, port in listening:
                    owner = listener_owner(family, address, port)
                    endpoints.append(dict(role=role, address=address, port=port, owner=owner))
                    detail = (f"PID {owner['pid']} {owner['command']!r}, ownedGroup={owner['ownedGroup']}"
                              if "pid" in owner else f"unavailable: {owner['reason']}")
                    summary.append(f"{role} [{address}]:{port} ({detail})")
                receipt["remainingEndpoints"] = endpoints
                raise RuntimeError(f"owned group stopped but endpoints still listen: {'; '.join(summary)}; no foreign process was killed")
            receipt["cleanup"] = CLEANUP_CONFIRMED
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


def wait_for_git_adapter(home: Path) -> Path:
    root = home / "Library/Application Support/com.pivan.app/runtime/git-tools"
    deadline = time.monotonic() + GIT_ADAPTER_WAIT
    while True:
        if root.resolve() != root:
            raise ValueError(f"redirected adapter storage: {root}")
        if root.exists():
            keys = sorted(entry for entry in root.iterdir() if entry.is_dir())
            if len(keys) > 1:
                raise ValueError(f"ambiguous adapter storage: {len(keys)} key directories in {root}")
            if keys:
                adapter = keys[0] / "git"
                if keys[0].is_symlink() or adapter.is_symlink():
                    raise ValueError(f"redirected Git adapter: {adapter}")
                if adapter.is_file():
                    return adapter
        if time.monotonic() >= deadline:
            raise ValueError(f"Git adapter missing after {GIT_ADAPTER_WAIT}s in {root}")
        time.sleep(0.1)


def first_line(output: str) -> str:
    return output.strip().partition("\n")[0][:400]


def git_preflight(home: Path) -> dict:
    result = dict(status="failed", path=None, exitCode=None, version=None)
    try:
        adapter = wait_for_git_adapter(home)
        result["path"] = str(adapter)
        check = subprocess.run([str(adapter), "--version"], cwd=home,
                               env={"HOME": str(home), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"},
                               stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8",
                               errors="replace", timeout=GIT_VERSION_TIMEOUT)
        result["exitCode"] = check.returncode
        if check.returncode:
            detail = first_line(check.stderr) or first_line(check.stdout)
            result["error"] = f"git --version exited {check.returncode}" + (f": {detail}" if detail else "")
        elif version := first_line(check.stdout):
            result.update(status="passed", version=version)
        else:
            result["error"] = "git --version returned no version output"
    except subprocess.TimeoutExpired:
        result["error"] = f"git --version timed out after {GIT_VERSION_TIMEOUT}s"
    except (OSError, ValueError, RuntimeError) as error:
        result["error"] = str(error)
    return result


def supervise(run: Path, timeout: float, build_fd: int) -> int:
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
                    receipt.update(launchExitCode=child.returncode, exitPhase="before-readiness")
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
            if receipt.get("rpcFixture") in GIT_PUBLISHING_RPC_FIXTURES:
                if stopped or (run / "stop").exists():
                    raise RuntimeError("stop requested before Git preflight")
                preflight = receipt["gitPreflight"] = git_preflight(run / "home")
                print(f"Git preflight: {json.dumps(preflight)}", flush=True)
                if preflight["status"] != "passed":
                    raise RuntimeError(f"Git preflight failed: {preflight['error']}")
                if stopped or (run / "stop").exists():
                    raise RuntimeError("stop requested before readiness")
                if child.poll() is not None:
                    receipt.update(launchExitCode=child.returncode, exitPhase="before-readiness")
                    raise RuntimeError(f"launch exited before readiness: {child.returncode}; see launch.log")
            verify_build_binding(receipt)
            receipt["status"] = "ready"
            write_receipt(run, receipt)
            while not stopped and not (run / "stop").exists():
                if child.poll() is not None:
                    receipt.update(launchExitCode=child.returncode, exitPhase="after-readiness")
                    raise RuntimeError(f"launch exited after readiness: {child.returncode}; see launch.log")
                time.sleep(0.2)
        receipt["status"] = "stopped"
    except Exception as error:
        receipt.update(status="failed", error=str(error))
    finally:
        try:
            cleanup(child, receipt)
            os.close(FD)
        except Exception as error:
            receipt.update(status="failed", cleanup=str(error))
        write_receipt(run, receipt)
    return 0 if receipt["status"] == "stopped" else 1


def managed_paths(args, *, create=True):
    task = getattr(args, "task_path", None)
    if not task:
        return None
    sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
    from task_scratch import task_scratch_path
    root = task_scratch_path(task)
    if Path(args.scratch) != root:
        raise ValueError("managed --scratch must be the canonical task root")
    disposable = task_scratch_path(task, category="disposable", create=create)
    evidence = task_scratch_path(task, category="evidence", create=create)
    args.scratch = str(disposable)
    return evidence


def build_binding(target: Path) -> dict:
    from task_scratch import path_identity
    source = REPO.resolve(strict=True)
    return dict(source=path_identity(source), native=path_identity(target.parent),
                target=path_identity(target) if target.exists() else None)


def verify_build_binding(receipt: dict) -> None:
    if not receipt.get("buildBinding"):
        return
    target = managed_target(receipt["taskPath"])
    if str(target) != receipt["buildDir"]:
        raise ValueError("managed Cargo target changed")
    expected, current = receipt["buildBinding"], build_binding(target)
    if (expected["source"] != current["source"] or expected["native"] != current["native"]
            or expected["target"] is not None and expected["target"] != current["target"]):
        raise ValueError("managed Cargo source/target identity replaced during launch")
    receipt["buildBinding"] = current


def alias_matches_source(alias: Path, source: Path) -> bool:
    try:
        return alias.is_symlink() and alias.resolve(strict=True) == source
    except (OSError, RuntimeError):
        return False


def managed_source_matches_alias(scratch: Path, branch: str, source: Path) -> bool:
    from task_scratch import no_symlink_components
    from task_source_identity import source_alias_segment
    from worktree_paths import normalize_segment

    segment = source_alias_segment("pivan")
    try:
        secondary = scratch / "source-allocations" / segment / normalize_segment(branch)
        no_symlink_components(secondary.parent, scratch)
    except (OSError, ValueError):
        pass
    else:
        if alias_matches_source(secondary, source):
            return True
    return alias_matches_source(scratch / "source-worktrees" / segment, source)


def managed_target(task: str) -> Path:
    sys.path.insert(0, str(REPO / "tools/pivan-harness/runtime/agent"))
    from task_scratch import no_symlink_components, path_identity, task_scratch_path, task_workspace
    from task_worktree_owner import git, owner
    task_path = Path(os.path.abspath(task))
    workspace = task_workspace(task_path)
    source = REPO.resolve(strict=True)
    receipt = owner(source)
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
    scratch = task_scratch_path(task_path)
    if len(records) != 1 or not managed_source_matches_alias(scratch, branch, source):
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
    target = managed_target(args.task_path) if getattr(args, "task_path", None) else None
    with lease(REPO.resolve(strict=True)) as build_fd:
        return start_admitted(args, target, build_fd)


def write_interpreter_launcher(path: Path, interpreter: str, body: Path) -> None:
    path.write_text(f"#!/bin/sh\nexec {shlex.quote(interpreter)} {shlex.quote(str(body))} \"$@\"\n", encoding="utf-8")
    path.chmod(0o700)


def install_comparison_provider(run: Path, fixture: Path, env: dict[str, str]) -> None:
    provider = fixture / ".comparison-provider.json"
    if provider.is_symlink() or not provider.is_file():
        raise ValueError("Git comparison provider fixture missing or redirected")
    body = run / "gh-comparison.py"
    body.write_text(
        "import json,pathlib,sys,subprocess\n"
        "if sys.argv[1:] == ['--version']:\n print('gh version 2.98.0 (synthetic comparison fixture)'); sys.exit(0)\n"
        f"data=json.loads(pathlib.Path({str(provider)!r}).read_text())\n"
        "if len(sys.argv)==6 and sys.argv[1:3]==['pr','view'] and sys.argv[4:]==['--json','number,url,state']:\n"
        " ref=sys.argv[3]\n"
        " with pathlib.Path(__file__).with_name('gh-pr-view.jsonl').open('a') as log:\n  log.write(json.dumps(ref)+'\\n')\n"
        " pr=data.get('prViews',{}).get(ref)\n"
        " if pr is None: sys.exit('No fixture PR view for '+ref)\n"
        " if 'error' in pr: sys.exit(pr['error'])\n"
        " print(json.dumps(pr)); sys.exit(0)\n"
        "if sys.argv[1:3] != ['api','graphql']:\n sys.exit('Unsupported fixture provider command')\n"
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
    write_interpreter_launcher(run / "bin/gh", sys.executable, body)
    env["PIVAN_MANAGED_GIT_TOOLS_ROOT"] = str(run / "fixture-git-tools")


def compose_demo_mock(scratch: Path, overlays: list[str], env: dict[str, str]) -> dict:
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


def validate_launch_options(args, fixture: Path) -> Path | None:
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
        source_provider_fixture("protected_branch_native.py")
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
            "questionnaire-link": ("questionnaire_link_rpc_driver.py", "# Disposable questionnaire-link smoke\n"),
        }
        if fixture_name not in drivers:
            raise ValueError(f"unknown saved RPC fixture: {fixture_name}")
        driver, marker = drivers[fixture_name]
        driver_root = "src-tauri/test-fixtures" if fixture_name == "pi-measurement" else "tools/pivan-harness/tests/fixtures"
        rpc_driver = REPO / driver_root / driver
        if (not args.source_harness or not rpc_driver.is_file()
                or not inside(rpc_driver.resolve(), REPO.resolve())
                or (fixture / "AGENTS.md").read_text() != marker):
            raise ValueError(f"{fixture_name} requires its disposable fixture and --source-harness")
    demo = getattr(args, "demo", False)
    overlays = getattr(args, "overlay", None) or []
    if overlays and not demo:
        raise ValueError("--overlay requires --demo")
    if demo and (fixture_name is not None or branch_fixture or comparison_fixture):
        raise ValueError("--demo is exclusive with --rpc-fixture, --branch-health-fixture and --git-comparison-fixture")
    if demo and (fixture / "AGENTS.md").read_text() != DEMO_MARKER:
        raise ValueError("--demo requires its marked disposable demo workspace")
    return rpc_driver


def prepare_environment(args, fixture: Path, run: Path, ports: list[int]) -> tuple[dict, Path | None]:
    env = child_environment(fixture, run, args.instance, ports)
    if args.present_window:
        env["PIVAN_DEV_PRESENT_WINDOW"] = "1"
    rpc_driver = validate_launch_options(args, fixture)
    if rpc_driver is not None:
        env["PIVAN_PI_RPC_SOURCE"] = "system"
    return env, rpc_driver


def configure_build(args, target: Path | None, evidence: Path, env: dict) -> None:
    if target is not None:
        if managed_target(args.task_path) != target:
            raise ValueError("managed source ownership changed before launch")
        env["CARGO_TARGET_DIR"] = str(target)
        env["PIVAN_STATE_LOG_DIR"] = str(evidence / "state-log")


def workspace_selection(run: Path) -> Path:
    return run / "home/Library/Application Support/com.pivan.app/workspace.json"


def start_admitted(args, target: Path | None, build_fd: int) -> int:
    evidence_root = managed_paths(args)
    fixture, run = validate_paths(args.workspace, args.scratch, args.instance)
    ports = [args.port, args.hmr_port or args.port + 1, args.bridge_port]
    check_ports(ports)
    env, rpc_driver = prepare_environment(args, fixture, run, ports)
    composed = (compose_demo_mock(Path(args.scratch), getattr(args, "overlay", None) or [], env)
                if getattr(args, "demo", False) else None)
    harness = source_harness_probe(env) if args.source_harness else None
    evidence = evidence_root / args.instance if evidence_root else run
    if evidence_root:
        evidence.mkdir(mode=0o700)
    configure_build(args, target, evidence, env)
    run.mkdir(mode=0o700)
    for name in ("home", "tmp", "bin", "repositories", "worktrees"):
        (run / name).mkdir()
    demo = None
    if composed is not None:
        mock_file = run / "demo-mock.json"
        composed["path"].replace(mock_file)
        demo = dict(mock=str(mock_file), base=composed["base"], overlays=composed["overlays"])
    receipt = starting_receipt(args, fixture, run, ports, evidence, target, harness, demo)
    return launch_prepared(args, build_fd, env, receipt, rpc_driver)


def starting_receipt(args, fixture, run, ports, evidence, target, harness, demo) -> dict:
    receipt = {"schema": SCHEMA, "status": "starting", "workspace": str(fixture), "runDir": str(run), "home": str(run / "home"), "instance": args.instance, "ports": ports, "launchLog": str(evidence / "launch.log")}
    receipt.update(generation=1, presentWindow=args.present_window)
    receipt.update({key: getattr(args, attr, None if key == "rpcFixture" else False)
                    for key, attr in LAUNCH_OPTIONS.items()})
    receipt["syntheticGitComparisonProvider"] = receipt["gitComparisonFixture"]
    if demo is not None:
        receipt["demo"] = demo
    if target is not None:
        receipt.update(evidenceDir=str(evidence), disposableDir=str(run), buildDir=str(target), taskPath=str(args.task_path),
                       buildBinding=build_binding(target),
                       buildOwnership="exclusive source worktree; not run-owned disposable scratch",
                       buildValidation="Tauri/Cargo validates current inputs on every launch; no skip-build reuse",
                       resourcePolicy="compact evidence seven days; registered runtime and source-worktree Cargo output separately six hours after canonical closure; no run cleanup of build output; npm/Pi dependencies remain checkout-local")
    if harness is not None:
        receipt["harness"] = harness
    return receipt


def install_launch_adapters(run: Path, env: dict, receipt: dict, rpc_driver: Path | None) -> None:
    fixture = Path(receipt["workspace"])
    fresh = receipt["generation"] == 1
    if "demo" in receipt:
        env["VITE_PIVAN_DEMO"] = "1"
        env["PIVAN_DEMO_MOCK_FILE"] = receipt["demo"]["mock"]
    interpreter = run / "bin/python3"
    if fresh:
        interpreter.symlink_to(sys.executable)
    else:
        pending = interpreter.with_suffix(".pending")
        pending.symlink_to(sys.executable)
        pending.replace(interpreter)
    env["PATH"] = str(run / "bin") + os.pathsep + env["PATH"]
    if receipt["gitComparisonFixture"]:
        install_comparison_provider(run, fixture, env)
    harness = receipt.get("harness")
    repair_fixture = receipt["rpcFixture"] == "remote-ci-repair"
    if harness is not None:
        install_source_harness(run, harness, env, repair_fixture=repair_fixture, branch_health_fixture=receipt["branchHealthFixture"])
    if fresh and repair_fixture:
        subprocess.run([str(Path(sys.executable).resolve()), "-B", str(REPO / "tools/pivan-harness/tests/fixtures/remote_ci_repair_app.py"),
                        "--environment", str(run), str(fixture)], check=True, env=env, cwd=REPO)
    if rpc_driver is not None:
        adapter = run / "bin/pi"
        adapter.write_text(f"#!/bin/sh\nexec {shlex.quote(str(Path(sys.executable).resolve()))} -B {shlex.quote(str(rpc_driver.resolve()))} \"$@\"\n")
        adapter.chmod(0o700)
    if fresh:
        env["VITE_PIVAN_DISPOSABLE_DEV_START"] = uuid.uuid4().hex
        selection = workspace_selection(run)
        selection.parent.mkdir(parents=True)
        selection.write_text(json.dumps({"workspaceRoot": str(fixture)}) + "\n", encoding="utf-8")


def launch_prepared(args, build_fd: int, env: dict, receipt: dict, rpc_driver: Path | None) -> int:
    run = Path(receipt["runDir"])
    evidence = Path(receipt.get("evidenceDir", run))
    try:
        install_launch_adapters(run, env, receipt, rpc_driver)
        harness = receipt.get("harness")
        if harness is not None:
            print(f"Source harness probe passed: {harness['cli']} (Python {harness['python']}); native invocation not yet proven", flush=True)
        write_receipt(run, receipt)
        with (evidence / "supervisor.log").open("w") as log:
            supervisor = subprocess.Popen([sys.executable, "-I", "-B", str(Path(__file__).resolve()), "_supervise", str(run), str(args.timeout), str(build_fd)], env=env, cwd=REPO, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(build_fd,))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        if receipt["generation"] > 1:
            receipt.update(status="failed", error=str(error))
            (evidence / "supervisor.log").write_text(f"ERROR: {error}\n", encoding="utf-8")
            write_receipt(run, receipt)
        raise
    print(f"Launch initiated; receipt: {run / 'receipt.json'}", flush=True)
    preflight_budget = GIT_ADAPTER_WAIT + GIT_VERSION_TIMEOUT if receipt.get("rpcFixture") in GIT_PUBLISHING_RPC_FIXTURES else 0
    deadline = time.monotonic() + args.timeout + 35 + preflight_budget
    try:
        while time.monotonic() < deadline:
            receipt = read_receipt(run)
            if receipt["status"] == "ready":
                print(json.dumps(receipt, indent=2), flush=True)
                return 0
            if receipt["status"] == "failed" or supervisor.poll() is not None:
                if receipt["generation"] > 1 and receipt["status"] == "starting":
                    receipt.update(status="failed", error=f"supervisor exited before publishing readiness ({supervisor.returncode}); see supervisor.log")
                    write_receipt(run, receipt)
                print(json.dumps(receipt, indent=2), file=sys.stderr)
                return receipt.get("launchExitCode") or 1
            time.sleep(0.1)
        raise RuntimeError(f"supervisor did not report readiness; inspect {run}")
    except BaseException:
        (run / "stop").touch()
        raise


def port_obstruction(port: int) -> str | None:
    for family, address in LOOPBACK:
        with socket.socket(family, socket.SOCK_STREAM) as listener:
            listener.settimeout(0.2)
            try:
                listener.connect((address, port))
            except OSError:
                continue
            return f"listener accepting connections on {address}"
    for family, address in LOOPBACK:
        with socket.socket(family, socket.SOCK_STREAM) as probe:
            if family == socket.AF_INET6:
                probe.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind((address, port))
            except OSError as error:
                return f"no loopback listener accepted a connection; bind to {address} failed: {error}"
    return None


def relaunch_ports(previous: list[int]) -> list[int]:
    validate_port_numbers(previous)
    origin = previous[0]
    deadline = time.monotonic() + ORIGIN_RELAUNCH_WAIT
    while obstruction := port_obstruction(origin):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError(f"origin port {origin} still unavailable: {obstruction}")
        time.sleep(min(0.2, remaining))
    ports = [origin]
    for port in previous[1:]:
        if port_obstruction(port) is not None:
            for _ in range(32):
                candidate, = free_ports(1)
                if candidate not in previous and candidate not in ports and port_obstruction(candidate) is None:
                    port = candidate
                    break
            else:
                raise ValueError(f"no free replacement for port {port}")
        ports.append(port)
    return ports


def require_saved_path(path: Path, *, directory=False) -> None:
    exists = path.is_dir() if directory else path.is_file()
    if not exists or path.resolve(strict=True) != path:
        raise ValueError(f"saved {'directory' if directory else 'file'} missing or redirected: {path}")


def eligible_receipt(args, run: Path) -> dict:
    require_saved_path(run, directory=True)
    require_saved_path(run / "receipt.json")
    try:
        previous = read_receipt(run)
    except (ValueError, AttributeError) as error:
        raise ValueError(f"invalid run receipt: {error}") from error
    generation = previous.get("generation")
    if type(generation) is not int or generation < 1 or not LAUNCH_OPTIONS.keys() <= previous.keys():
        raise ValueError("run receipt lacks saved launch options or generation; start a fresh instance")
    if (previous.get("taskPath") != args.task_path or ("taskPath" in previous) != bool(args.task_path)
            or previous.get("instance") != args.instance or previous.get("home") != str(run / "home")):
        raise ValueError("run identity does not match the requested instance or --task-path (managed and standalone must not mix)")
    if previous.get("status") not in TERMINAL:
        if (run / "stop").exists():
            raise ValueError("stop is still pending; the prior run has not ended")
        raise ValueError(f"prior run has not ended: status {previous.get('status')!r}")
    if previous.get("cleanup") != CLEANUP_CONFIRMED:
        raise ValueError("prior run has no confirmed cleanup")
    supervisor = previous.get("supervisorPid")
    if type(supervisor) is not int or supervisor <= 1:
        raise ValueError("run receipt lacks a valid supervisor PID")
    if group_members(supervisor):
        raise ValueError(f"prior supervisor process group {supervisor} still has live members")
    return previous


def claim_generation(run: Path, generation: int, evidence: Path) -> Path:
    history = run / "history"
    history.mkdir(mode=0o700, exist_ok=True)
    require_saved_path(history, directory=True)
    archive = history / str(generation)
    try:
        archive.mkdir(mode=0o700)
    except FileExistsError as error:
        raise ValueError(f"generation {generation} already claimed for relaunch: {archive}") from error
    names = ["stop"]
    if evidence == run:
        names.extend(("launch.log", "readiness.log", "supervisor.log", "about.json"))
    else:
        evidence.mkdir(mode=0o700)
    for name in names:
        path = run / name
        if path.exists() or path.is_symlink():
            path.rename(archive / name)
    previous_receipt = archive / "receipt.json"
    (run / "receipt.json").rename(previous_receipt)
    return previous_receipt


def relaunch(args) -> int:
    evidence_root = managed_paths(args, create=False)
    root = scratch_root(args.scratch)
    run = instance_path(root, args.instance)
    previous = eligible_receipt(args, run)
    if evidence_root is not None:
        require_saved_path(evidence_root, directory=True)
    target = managed_target(args.task_path) if args.task_path else None
    with lease(REPO.resolve(strict=True)) as build_fd:
        return relaunch_admitted(args, root, run, previous, evidence_root, target, build_fd)


def relaunch_admitted(args, root: Path, run: Path, previous: dict, evidence_root, target, build_fd: int) -> int:
    saved_fixture = previous.get("workspace")
    if not isinstance(saved_fixture, str):
        raise ValueError("run receipt lacks a saved fixture workspace")
    fixture = Path(saved_fixture).resolve(strict=True)
    if str(fixture) != saved_fixture or inside(fixture, run) or inside(run, fixture):
        raise ValueError("saved fixture workspace is redirected or overlaps the run")
    validate_fixture(fixture, root)
    for name in ("home", "tmp", "bin", "repositories", "worktrees"):
        require_saved_path(run / name, directory=True)
    require_saved_path(workspace_selection(run))
    for name in ("receipt.pending", "bin/pivan-harness", "bin/source-harness.py", "bin/pi", "bin/gh", "gh-comparison.py"):
        if (run / name).is_symlink():
            raise ValueError(f"run output is redirected: {name}")
    for key, attr in LAUNCH_OPTIONS.items():
        value = previous[key]
        valid = (value is None or isinstance(value, str)) if key == "rpcFixture" else type(value) is bool
        if not valid:
            raise ValueError(f"invalid saved launch option: {key}")
        setattr(args, attr, value)
    args.demo = "demo" in previous
    demo = previous.get("demo")
    if args.demo:
        mock_file = run / "demo-mock.json"
        if not isinstance(demo, dict) or demo.get("mock") != str(mock_file):
            raise ValueError("invalid saved demo mock identity")
        require_saved_path(mock_file)
    if args.git_comparison_fixture:
        require_saved_path(fixture / ".comparison-provider.json")
    if args.rpc_fixture == "remote-ci-repair":
        source_provider_fixture("remote_ci_repair_app.py")
        try:
            require_saved_path(run / "core/package.json")
            require_saved_path(fixture.parent.parent / "provider.json")
        except ValueError as error:
            raise ValueError(f"remote-ci-repair cannot relaunch without its original fixture seed: {error}") from error
    ports = relaunch_ports(previous.get("ports"))
    env, rpc_driver = prepare_environment(args, fixture, run, ports)
    harness = source_harness_probe(env) if args.source_harness else None
    generation = previous["generation"] + 1
    evidence = evidence_root / f"{args.instance}-g{generation}" if evidence_root else run
    configure_build(args, target, evidence, env)
    receipt = starting_receipt(args, fixture, run, ports, evidence, target, harness, demo)
    archived = claim_generation(run, generation - 1, evidence)
    receipt.update(generation=generation, previousReceipt=str(archived))
    result = launch_prepared(args, build_fd, env, receipt, rpc_driver)
    if result == 0:
        print(f"Stop: env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir {shlex.quote(str(run))}", flush=True)
    return result


def wait_terminal(run: Path, seconds: float) -> dict:
    deadline = time.monotonic() + seconds
    receipt = read_receipt(run)
    while receipt["status"] not in TERMINAL and time.monotonic() < deadline:
        time.sleep(0.1)
        receipt = read_receipt(run)
    return receipt


def planned_clean_exit(receipt: dict) -> bool:
    return (receipt["status"] == "failed" and receipt.get("exitPhase") == "after-readiness"
            and receipt.get("launchExitCode") == 0 and receipt.get("cleanup") == CLEANUP_CONFIRMED)


def stop(run_dir: str, expect_exit: bool = False) -> int:
    run = Path(run_dir).resolve(strict=True)
    receipt = read_receipt(run)
    if expect_exit and receipt["status"] not in TERMINAL:
        receipt = wait_terminal(run, EXPECTED_EXIT_WAIT)
    if receipt["status"] not in TERMINAL:
        (run / "stop").touch(exist_ok=True)
        receipt = wait_terminal(run, 30)
    if expect_exit and planned_clean_exit(receipt):
        receipt.update(status="exited", exitObservation=receipt.pop("error"),
                       expectedExit="declared by stop --expect-exit; clean exit after readiness")
        write_receipt(run, receipt)
    print(json.dumps(receipt, indent=2))
    if expect_exit and receipt["status"] != "exited":
        print("ERROR: expected a clean app exit after readiness with confirmed cleanup; see receipt", file=sys.stderr)
        return 1
    return 0 if receipt["status"] in ("stopped", "exited") else 1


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
    launch.add_argument("--rpc-fixture", choices=("pi-fidelity", "pi-measurement", "simple-kanban", "operator-messages", "guided-prompt-capture", "task-created", "task-ready", "task-create-session", "remote-ci-repair", "task-start-selection", "questionnaire-link"), help="explicit disposable provider-free fixture; never inherited")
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
    restart = commands.add_parser("relaunch", help="restart a settled instance with its saved profile and origin")
    restart.add_argument("--scratch", required=True, help="same scratch root used by start")
    restart.add_argument("--instance", required=True, help="existing run name")
    restart.add_argument("--task-path", help="same explicit managed task identity used by start")
    restart.add_argument("--present-window", action="store_true", help="explicitly authorized visible/focused window")
    restart.add_argument("--timeout", type=float, default=180, help="readiness seconds (default 180)")
    shutdown = commands.add_parser("stop", help="request owned cleanup; retain all evidence")
    shutdown.add_argument("--run-dir", required=True)
    shutdown.add_argument("--expect-exit", action="store_true", help="the scenario quits the app itself: wait for that exit and succeed only for exit 0 after readiness with confirmed cleanup")
    args = parser.parse_args()
    if args.command == "stop":
        return stop(args.run_dir, args.expect_exit)
    if not 0 < args.timeout <= 1800:
        parser.error("timeout must be > 0 and <= 1800 seconds")
    if args.command == "demo-open":
        return demo_open(args)
    if args.command == "relaunch":
        return relaunch(args)
    return start(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
