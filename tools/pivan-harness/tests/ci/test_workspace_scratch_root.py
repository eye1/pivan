from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[4]


def test_workspace_scratch_has_no_old_root_in_production_paths():
    groups = (
        ("tools/pivan-harness/runtime/agent", "*.py"),
        ("src-tauri/src", "*.rs"),
        ("src", "*.ts"),
    )
    old_root = re.compile(
        r'''(?:\.join\(["']tmp["'/]|/ ["']tmp["'/]|c"tmp"|["'`]tmp/(?:E\d|<epic|\.pivan-maintenance)|\$\{(?:root|location\.root)\}/tmp(?:[/`]|$))'''
    )
    exceptions = {
        ("task_scratch.py", 'legacy = task / "tmp"'),
        ("task_scratch.py", 'legacy = Path(task) / "tmp"'),
    }
    violations = []
    for directory, pattern in groups:
        for path in (ROOT / directory).rglob(pattern):
            relative = path.relative_to(ROOT)
            if "__tests__" in relative.parts or any("tests" in part for part in relative.parts):
                continue
            for number, line in enumerate(path.read_text().splitlines(), 1):
                if old_root.search(line) and (path.name, line.strip()) not in exceptions:
                    violations.append(f"{relative}:{number}: {line.strip()}")
    assert not violations, "Use the canonical workspace scratch root:\n" + "\n".join(violations)
