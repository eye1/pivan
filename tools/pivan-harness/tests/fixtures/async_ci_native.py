import json
import os
import shlex
from pathlib import Path
import subprocess
import sys

HARNESS = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(HARNESS), str(HARNESS / "runtime/agent"), str(HARNESS / "tests/agent"), str(HARNESS / "tests")]
from fixtures.async_ci_workspace import fixture
from harness_kit import executable, isolated_env, write_raw
from remote_ci_receipt_compat import deterministic_request_id, history_from_observation


def setup(root, *, matrix=False):
    if (root / "pr.json").exists():
        return
    matrix = matrix or (root / "provider-matrix").exists()
    stranded_marker = root / "provider-stranded"
    if stranded_marker.exists():
        from fixtures.stranded_ci_workspace import stranded
        task, metadata, pr, _ = stranded(root, stranded_marker.read_text().strip())
    else:
        task, metadata, pr = fixture(root, failed_scheduler=True)
    if matrix:
        from incremental_ci_jobs import CHECKS, FRONTEND, RUST, CONDITIONAL, job
        original = [job(name, "failure" if name in RUST[:3] else "success") for name in CHECKS]
        repair = [job(name) for name in CHECKS if name not in {*FRONTEND, *CONDITIONAL}]
        repair += [job(name, "skipped") for name in CONDITIONAL]
        feature = metadata["remoteCi"]["activeRequests"][0]
        feature["requiredChecks"] = sorted(CHECKS)
        feature["requestId"] = deterministic_request_id(feature)
        feature["lastObservation"]["checks"] = original
        metadata["remoteCi"]["runHistory"] = [history_from_observation(feature, feature["lastObservation"])]
        pr["statusCheckRollup"] = [{**check, "status": "COMPLETED", "conclusion": check["conclusion"].upper(),
            "workflowName": "CI", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}
            for check in original]
        write_raw(task / "kanban.json", json.dumps(metadata))
        write_raw(root / "pr.json", json.dumps(pr))
        write_raw(root / "jobs.json", json.dumps({"100": original, "200": original, "201": repair}))
    (root / ".agents/skills").mkdir(parents=True)
    provider = root / ".test-bin/gh"
    script = provider.with_name("fixture-gh.py")
    write_raw(script, '''
import json, pathlib, sys
args = sys.argv[1:]
with pathlib.Path('queries.jsonl').open('a') as log:
    log.write(json.dumps(args) + '\\n')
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
    source = 'later-runs.json' if pathlib.Path('provider-later').exists() else 'runs.json'
    if pathlib.Path(source).exists():
        runs = json.loads(pathlib.Path(source).read_text()).get(branch, [])
    print(json.dumps(runs))
elif args[:2] == ['run', 'view']:
    jobs = json.loads(pathlib.Path('jobs.json').read_text())[args[2]] if pathlib.Path('jobs.json').exists() else [dict(name='CI', status='completed', conclusion='success' if int(args[2]) % 2 else 'failure', url=None)]
    print(json.dumps(dict(jobs=jobs)))
elif args[:2] == ['pr', 'view']:
    if pathlib.Path('prs.json').exists():
        catalog = json.loads(pathlib.Path('prs.json').read_text())
        entries = list(catalog.values()) if isinstance(catalog, dict) else catalog
        matches = [item for item in entries if isinstance(item, dict) and str(item.get('number')) == args[2]] if isinstance(entries, list) else []
        if len(matches) != 1 or (isinstance(catalog, dict) and catalog.get(args[2]) != matches[0]):
            print('Fixture PR lookup refused: expected exactly one matching PR', file=sys.stderr)
            sys.exit(2)
        print(json.dumps(matches[0]))
    else:
        print(pathlib.Path('pr.json').read_text())
elif args[:1] == ['api'] and '/compare/' in args[1]:
    before, after = args[1].split('/compare/')[1].split('...')
    if pathlib.Path('comparisons.json').exists():
        status = json.loads(pathlib.Path('comparisons.json').read_text()).get(before + '...' + after, 'diverged')
    else:
        status = 'behind' if before == 'correction123' and after != before else 'ahead'
    print(json.dumps(dict(status=status)))
else:
    print('Unexpected GitHub operation', file=sys.stderr)
    sys.exit(2)
''')
    executable(provider,
        "if [ \"$#\" -eq 1 ] && [ \"$1\" = --version ]; then\n"
        "  printf '%s\\n' '[\"--version\"]' >> queries.jsonl\n"
        "  printf '%s\\n' 'gh version 2.98.0'\n  exit 0\nfi\n"
        'exec ' + shlex.join([sys.executable, '-I', '-S', '-B', str(script)]) + ' "$@"\n')


def environment(root):
    env = isolated_env({
        "PYTHONPATH": os.pathsep.join(str(HARNESS / path) for path in (".", "tests/agent", "tests", "runtime/agent")),
        "PIVAN_HARNESS_RUNTIME_ROOT": str(HARNESS / "runtime"),
    }, workspace=root, bin_dir=root / ".test-bin")
    for key in ("GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_CONFIG_DIR"):
        env.pop(key, None)
    return env


def main():
    mode, *args = sys.argv[1:]
    if mode == "setup":
        setup(Path(args[0]).resolve(strict=True))
        return 0
    if mode in {"--cli", "--provider-cli"}:
        import cli
        import managed_tools
        cli.COMMANDS.setdefault("kanban-remote-ci", "agent/rh-kanban-remote-ci.py")
        cli.COMMANDS.setdefault("kanban-terminal-state", "agent/rh-kanban-terminal-state.py")
        if mode == "--provider-cli":
            from fixtures.pinned_fake_gh import pinned_fake_gh
            with pinned_fake_gh(Path.cwd() / ".test-bin/gh"):
                return cli.main(args)
        os.environ['PIVAN_FIXTURE_GH'] = str(Path.cwd() / '.test-bin/gh')
        original = managed_tools.write_adapters
        managed_tools.write_adapters = lambda directory, module, python: original(
            directory, Path(__file__).with_name('fixture_managed_tools.py'), python,
            root=Path.cwd() / ".fixture-managed-tools")
        return cli.main(args)
    if mode == "app":
        request = sys.stdin.read()
        root = Path(json.loads(request)["workspace"])
        setup(root)
        process = subprocess.run([sys.executable, str(Path(__file__)), "--cli", "app"],
            input=request, cwd=root, env=environment(root), capture_output=True, text=True, timeout=30)
    elif mode in {"finalize", "verify", "verify-no-provider", "register-base", "register-feature"}:
        root = Path(args[0]).resolve(strict=True)
        task = root / "epics/E9999-fixture/T0999-fixture"
        if mode == "register-base":
            command = [sys.executable, str(Path(__file__)), "--cli", "kanban-remote-ci", "register-pr-json",
                       "--task", str(task), "--kind", "base", "--pr-json", str(root / "pr.json")]
        elif mode == "register-feature":
            feature = json.loads((root / "enrolled-feature.json").read_text())
            command = [sys.executable, str(Path(__file__)), "--cli", "kanban-remote-ci", "register", "--task", str(task),
                       "--repository", "example-org/repohub-gui", "--kind", "feature", "--workflow-name", "CI",
                       "--target-branch", "feature", "--target-ref", "refs/heads/feature", "--required-sha", feature["requiredSha"],
                       "--pr-number", "12", "--pr-url", feature["pullRequest"]["url"], "--registered-at", feature["registeredAt"]]
            for name in feature["requiredChecks"]:
                command.extend(["--required-check", name])
        else:
            command = [sys.executable, str(Path(__file__)), "--cli", "task-finalize" if mode == "finalize" else "kanban-terminal-state", str(task)]
        if mode not in {"verify-no-provider", "register-base", "register-feature"}:
            command.extend(["--pr-json", str(root / "pr.json")])
        if mode not in {"register-base", "register-feature"}:
            command.append("--close-authorized" if mode == "finalize" else "--soft-exit")
        process = subprocess.run(command, cwd=root, env=environment(root), capture_output=True, text=True, timeout=30)
    else:
        raise ValueError("unknown fixture operation")
    sys.stdout.write(process.stdout)
    sys.stderr.write(process.stderr)
    return process.returncode


if __name__ == "__main__":
    sys.exit(main())
