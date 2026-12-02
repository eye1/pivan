from collections import defaultdict

import pytest


def pytest_configure(config):
    if config.option.durations is None:
        config.option.durations = 30


def pytest_terminal_summary(terminalreporter):
    families = defaultdict(lambda: [0.0, 0])
    for reports in terminalreporter.stats.values():
        for report in reports:
            if type(report) is not pytest.TestReport:
                continue
            family = report.nodeid.split("::", 1)[0]
            families[family][0] += report.duration
            families[family][1] += report.when == "call"
    if families:
        terminalreporter.write_sep("=", "harness family phase sums (parallel, not elapsed)")
        for family, (seconds, calls) in sorted(families.items(), key=lambda item: -item[1][0])[:15]:
            terminalreporter.write_line(f"{seconds:8.2f}s {calls:4} calls {family}")
