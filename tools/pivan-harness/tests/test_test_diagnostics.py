"""Routine timing visibility must not override explicit pytest diagnostic options."""
from types import SimpleNamespace

import pytest

from conftest import pytest_configure, pytest_terminal_summary


@pytest.mark.parametrize("selected,expected", [(None, 30), (0, 0), (7, 7)])
def test_default_duration_summary_preserves_explicit_options(selected, expected):
    config = SimpleNamespace(option=SimpleNamespace(durations=selected))
    pytest_configure(config)
    assert config.option.durations == expected


def test_family_summary_counts_parent_phases_not_subtest_duplicates():
    def report(kind, duration, cls=pytest.TestReport):
        return cls(nodeid="agent/test_example.py::test_one", location=("agent/test_example.py", 0, "test_one"),
                   keywords={}, outcome="passed", longrepr=None, when=kind, duration=duration)
    class SubtestReport(pytest.TestReport):
        pass
    lines = []
    terminal = SimpleNamespace(
        stats={"passed": [report("call", 2.0)], "": [report("setup", 0.25)],
               "subtests": [report("call", 100.0, SubtestReport)], "warnings": [object()]},
        write_sep=lambda separator, title: lines.append(title), write_line=lines.append)
    pytest_terminal_summary(terminal)
    assert "parallel, not elapsed" in lines[0]
    assert len(lines) == 2
    assert "2.25s" in lines[1] and "1 calls agent/test_example.py" in lines[1]
