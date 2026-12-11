import os
import shlex

from harness_kit import HARNESS_ROOT, cli, executable, minimal_workspace


def test_read_only_audit_dispatch_reports_a_group(tmp_path):
    workspace = minimal_workspace(tmp_path / "workspace", "epics/E0001-test/T0123-example/checklist.md")
    (workspace / "epics/E0001-test/T0123-example/checklist.md").write_text("## Status: ✅ Done\n")
    cwd = workspace / "repos/_worktrees/app/T0123-example"
    cwd.mkdir(parents=True)
    bin_dir = tmp_path / "bin"
    executable(bin_dir / "ps", "printf '%s\\n' '102 1 80001 S 01:23 0.1 2048 npm run dev -- --host 127.0.0.1'\n")
    cwd_record = shlex.quote(f"n{cwd}")
    executable(bin_dir / "lsof", f"if [ \"$2\" = -Fn ]; then printf '%s\\n' p102 {cwd_record}; else printf '%s\\n' p102 n127.0.0.1:5173; fi\n")
    env = dict(os.environ, PATH=f"{bin_dir}{os.pathsep}{os.environ['PATH']}", PIVAN_WORKTREE_ROOT=str(tmp_path / "app"))
    result = cli(HARNESS_ROOT / "cli.py", "--workspace", workspace, "dev-process-audit", "--json", cwd=workspace, env=env)
    assert result.returncode == 0, result.stderr
    assert result.json["errors"] == []
    [group] = result.json["groups"]
    assert group["pids"] == [102]
    assert group["task_refs"] == [{"task_id": "T0123", "path": "epics/E0001-test/T0123-example", "status": "✅ Done", "locked": False}]
    assert group["processes"][0]["etime"] == "01:23"
    assert group["processes"][0]["pcpu"] == "0.1"
    assert cwd.is_dir()
