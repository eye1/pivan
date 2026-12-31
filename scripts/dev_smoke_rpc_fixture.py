import json
from pathlib import Path
import subprocess
import sys
import time

TASK_MARKER = "# Disposable task-created smoke workspace\n"
RPC_FIXTURES = {
    "pi-fidelity": ("pi_fidelity_rpc_driver.py", "# Disposable Pi fidelity smoke\n"),
    "pi-measurement": ("pi_error_rpc_driver.py", "# Disposable Pi error smoke workspace\n"),
    "simple-kanban": ("simple_kanban_rpc_driver.py", "# Disposable simple Kanban rollback smoke\n"),
    "operator-messages": ("operator_messages_rpc_driver.py", "# Disposable operator-message count smoke\n"),
    "guided-prompt-capture": ("guided_prompt_capture_rpc_driver.py", "# Disposable guided-prompt capture workspace\n"),
    "task-created": ("task_created_rpc_driver.py", TASK_MARKER),
    "guided-creator": ("task_ready_rpc_driver.py", TASK_MARKER),
    "task-create-session": ("task_create_session_rpc_driver.py", TASK_MARKER),
    "remote-ci-repair": ("task_ready_rpc_driver.py", TASK_MARKER),
    "duty-failed-ci": ("duty_session_rpc_driver.py", TASK_MARKER),
    "task-start-selection": ("task_successor_rpc_driver.py", TASK_MARKER),
    "questionnaire-link": ("questionnaire_link_rpc_driver.py", "# Disposable questionnaire-link smoke\n"),
    "duty-session": ("duty_session_rpc_driver.py", "# Disposable duty-session smoke\n"),
}
REPAIR_PROVIDER_FIXTURES = {"remote-ci-repair": (), "duty-failed-ci": ("--live",)}
GIT_PUBLISHING_RPC_FIXTURES = frozenset({"task-created", "guided-creator", "task-create-session"}) | set(REPAIR_PROVIDER_FIXTURES)
TASK_FINISHING_RPC_FIXTURES = frozenset({"simple-kanban", "task-created", "task-start-selection"})
DUTY_NEVER_DUE_MS = 4_102_444_800_000
GIT_ADAPTER_WAIT = 5
GIT_VERSION_TIMEOUT = 10
GIT_PREFLIGHT_BUDGET = GIT_ADAPTER_WAIT + GIT_VERSION_TIMEOUT


def seed_repair_workspace(repo: Path, run: Path, fixture: Path, name: str, env: dict) -> None:
    provider = repo / "tools/pivan-harness/tests/fixtures/remote_ci_repair_app.py"
    subprocess.run([str(Path(sys.executable).resolve()), "-B", str(provider), "--environment", str(run), str(fixture),
                    *REPAIR_PROVIDER_FIXTURES[name]], check=True, env=env, cwd=repo)


def quiet_duty(app_support: Path, name: str | None, workspace: Path) -> None:
    if name in TASK_FINISHING_RPC_FIXTURES:
        cutoffs = {"schemaVersion": 1, "since": {str(workspace): DUTY_NEVER_DUE_MS}}
        (app_support / "duty.json").write_text(json.dumps(cutoffs))


def rpc_fixture_driver(repo: Path, fixture: Path, name: str, source_harness: bool) -> Path:
    if name not in RPC_FIXTURES:
        raise ValueError(f"unknown saved RPC fixture: {name}")
    driver, marker = RPC_FIXTURES[name]
    driver_root = "src-tauri/test-fixtures" if name == "pi-measurement" else "tools/pivan-harness/tests/fixtures"
    path = repo / driver_root / driver
    if (not source_harness or not path.is_file() or not path.resolve().is_relative_to(repo.resolve())
            or (fixture / "AGENTS.md").read_text() != marker):
        raise ValueError(f"{name} requires its disposable fixture and --source-harness")
    return path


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
