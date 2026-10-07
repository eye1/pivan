"""Native/public CLI smoke fixture; only GitHub is substituted, never live task state."""
import json
import os
from pathlib import Path
import subprocess
import sys

HARNESS = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(HARNESS / "runtime/agent"))
sys.path.insert(0, str(HARNESS / "tests/agent"))
from test_async_remote_ci_lifecycle import fixture  # noqa: E402


def setup(root):
    if (root / "pr.json").exists():
        return
    fixture(root, failed_scheduler=True)
    (root / ".agents/skills").mkdir(parents=True)
    provider = root / ".test-bin/gh"
    provider.parent.mkdir(exist_ok=True)
    provider.write_text('''#!/usr/bin/env python3
import json, pathlib, sys
args = sys.argv[1:]
green = pathlib.Path('provider-green').exists()
if args == ['--version']:
    print('gh version 2.98.0')
    sys.exit(0)
if args[:2] == ['run', 'list']:
    branch = args[args.index('--branch') + 1]
    sha = 'abc123' if branch == 'feature' else 'merge123'
    first = 100 if branch == 'feature' else 200
    runs = [dict(databaseId=first, url=f'https://github.com/example-org/repohub-gui/actions/runs/{first}',
                 headSha=sha, headBranch=branch, workflowName='CI', status='completed', conclusion='failure',
                 createdAt='2026-10-06T12:00:00Z')]
    if green and branch == 'main':
        runs.append(dict(databaseId=first+1, url=f'https://github.com/example-org/repohub-gui/actions/runs/{first+1}',
                         headSha='correction123', headBranch=branch, workflowName='CI', status='completed', conclusion='success',
                         createdAt='2026-10-06T12:05:00Z'))
    print(json.dumps(runs))
elif args[:2] == ['run', 'view']:
    print(json.dumps(dict(jobs=[dict(name='CI', status='completed', conclusion='success' if int(args[2]) % 2 else 'failure', url=None)])))
elif args[:2] == ['pr', 'view']:
    print(pathlib.Path('pr.json').read_text())
elif args[:1] == ['api'] and '/compare/' in args[1]:
    print(json.dumps(dict(status='ahead')))
else:
    print('Unexpected GitHub operation', file=sys.stderr)
    sys.exit(2)
''')
    provider.chmod(0o755)


def environment(root):
    # Fixture routing replaces inherited session channels without copying credentials.
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_") and key not in ("BASH_ENV", "ENV")}
    env["PIVAN_HARNESS_RUNTIME_ROOT"] = str(HARNESS / "runtime")
    env["PATH"] = str(root / ".test-bin") + os.pathsep + env["PATH"]
    return env


def main():
    mode, *args = sys.argv[1:]
    if mode == "--cli":
        # Substitute the external tool-selection root only. Production CLI, app
        # protocol, adapter creation and version checks remain real; never select
        # the operator's managed GitHub record for a synthetic provider fixture.
        sys.path.insert(0, str(HARNESS))
        import cli
        import managed_tools
        original = managed_tools.write_adapters
        managed_tools.write_adapters = lambda directory, module, python: original(
            directory, module, python, root=Path.cwd() / ".fixture-managed-tools")
        return cli.main(args)
    if mode == "app":
        request = sys.stdin.read()
        root = Path(json.loads(request)["workspace"])
        setup(root)
        process = subprocess.run([sys.executable, str(Path(__file__)), "--cli", "app"],
            input=request, cwd=root, env=environment(root), capture_output=True, text=True, timeout=30)
    elif mode in {"finalize", "verify", "verify-no-provider"}:
        root = Path(args[0]).resolve(strict=True)
        task = root / "epics/E9999-fixture/T0999-fixture"
        command = [sys.executable, str(Path(__file__)), "--cli", "task-finalize" if mode == "finalize" else "kanban-terminal-state", str(task)]
        if mode != "verify-no-provider":
            command.extend(["--pr-json", str(root / "pr.json")])
        command.append("--close-authorized" if mode == "finalize" else "--soft-exit")
        process = subprocess.run(command, cwd=root, env=environment(root), capture_output=True, text=True, timeout=30)
    else:
        raise ValueError("unknown fixture operation")
    sys.stdout.write(process.stdout)
    sys.stderr.write(process.stderr)
    return process.returncode


if __name__ == "__main__":
    sys.exit(main())
