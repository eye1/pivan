"""Native/public CLI smoke fixture; only GitHub is substituted, never live task state."""
import json
import os
import shlex
from pathlib import Path
import subprocess
import sys

HARNESS = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(HARNESS / "runtime/agent"))
sys.path.insert(0, str(HARNESS / "tests"))
sys.path.insert(0, str(HARNESS / "tests/agent"))
from fixtures.async_ci_workspace import fixture  # noqa: E402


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
        from test_rh_kanban_remote_ci import mod
        original = [job(name, "failure" if name in RUST[:3] else "success") for name in CHECKS]
        repair = [job(name) for name in CHECKS if name not in {*FRONTEND, *CONDITIONAL}]
        repair += [job(name, "skipped") for name in CONDITIONAL]
        feature = metadata["remoteCi"]["activeRequests"][0]
        feature["requiredChecks"] = sorted(CHECKS)
        feature["requestId"] = mod.deterministic_request_id(feature)
        feature["lastObservation"]["checks"] = original
        metadata["remoteCi"]["runHistory"] = [mod.history_from_observation(feature, feature["lastObservation"])]
        pr["statusCheckRollup"] = [{**check, "status": "COMPLETED", "conclusion": check["conclusion"].upper(),
            "workflowName": "CI", "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/100/job/1"}
            for check in original]
        (task / "kanban.json").write_text(json.dumps(metadata))
        (root / "pr.json").write_text(json.dumps(pr))
        (root / "jobs.json").write_text(json.dumps({"100": original, "200": original, "201": repair}))
        from incremental_ci_coverage import SUPPORTED_INPUTS
        trees = {}
        for revision in ("abc123", "merge123", "correction123"):
            files = {**SUPPORTED_INPUTS, "src/App.tsx": "unchanged", "src-tauri/src/measurement_storage.rs": revision,
                     "release-notes/unreleased/T1238.md": revision}
            trees[revision] = {"truncated": False, "tree": [{"path": path, "type": "blob", "sha": sha}
                               for path, sha in files.items()]}
        (root / "trees.json").write_text(json.dumps(trees))
    (root / ".agents/skills").mkdir(parents=True)
    provider = root / ".test-bin/gh"
    provider.parent.mkdir(exist_ok=True)
    script = provider.with_name("fixture-gh.py")
    script.write_text('''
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
elif args[:1] == ['api'] and '/git/trees/' in args[1]:
    revision = args[1].split('/git/trees/')[1].split('?')[0]
    print(json.dumps(json.loads(pathlib.Path('trees.json').read_text())[revision]))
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
    # Version probes need no Python startup; provider execution also retains
    # isolated stdlib startup, never an inherited PATH adapter or site package.
    provider.write_text("#!/bin/sh\n"
        "if [ \"$#\" -eq 1 ] && [ \"$1\" = --version ]; then\n"
        "  printf '%s\\n' '[\"--version\"]' >> queries.jsonl\n"
        "  printf '%s\\n' 'gh version 2.98.0'\n  exit 0\nfi\n"
        'exec ' + shlex.join([sys.executable, '-I', '-S', '-B', str(script)]) + ' "$@"\n')
    provider.chmod(0o755)


def environment(root):
    # Fixture routing replaces inherited session channels without copying credentials.
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_") and key not in (
        "BASH_ENV", "ENV", "GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_CONFIG_DIR")}
    env["PIVAN_HARNESS_RUNTIME_ROOT"] = str(HARNESS / "runtime")
    # The CLI never searches the current directory; name the fixture workspace.
    env["PIVAN_WORKSPACE_ROOT"] = str(root)
    env["PATH"] = str(root / ".test-bin") + os.pathsep + env["PATH"]
    return env


def main():
    mode, *args = sys.argv[1:]
    if mode == "setup":
        setup(Path(args[0]).resolve(strict=True))
        return 0
    if mode in {"--cli", "--provider-cli"}:
        # Both paths exercise the actual CLI/app protocol with an owned fake gh,
        # never the operator's managed GitHub record. Normal --cli preserves tool
        # selection/version adapters; provider-domain stories opt into direct
        # fixture tools because repeated tool-policy probes are not their subject.
        sys.path.insert(0, str(HARNESS))
        import cli
        import managed_tools
        # The public command is retired (T1743); fixtures still drive the internal
        # registration script through the real dispatcher/admission path.
        cli.COMMANDS.setdefault("kanban-remote-ci", "agent/rh-kanban-remote-ci.py")
        cli.COMMANDS.setdefault("kanban-terminal-state", "agent/rh-kanban-terminal-state.py")
        original = managed_tools.write_adapters
        os.environ['PIVAN_FIXTURE_GH'] = str(Path.cwd() / '.test-bin/gh')
        if mode == "--provider-cli":
            # Frozen-provider decision/restart stories do not test managed tool
            # selection for every query. Keep actual CLI/protocol/provider argv,
            # but select real Git once and bind only this fixture's fake gh.
            # Normal --cli/app/native consumers retain the real adapters below.
            selected_git = managed_tools.select("git")["path"]
            provider = Path.cwd() / ".test-bin/gh"
            if provider.is_symlink() or not provider.is_file() or not os.access(provider, os.X_OK):
                raise ValueError("missing owned fixture provider; no ambient gh fallback")
            def direct_adapters(directory, module, python):
                (directory / "git").symlink_to(selected_git)
                (directory / "gh").symlink_to(provider)
            managed_tools.write_adapters = direct_adapters
        else:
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
