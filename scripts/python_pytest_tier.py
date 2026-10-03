"""Explicit portable Python scheduling; bare pytest remains exhaustive."""
import json
import pytest

from scripts.python_unittest_tier import QUALIFICATION_ATTRIBUTE, TIERS


def pytest_addoption(parser):
    # Pytest 9 reads this ini setting, rather than the historical option field.
    parser.addini("strict_markers", "Refuse unregistered Python test markers", type="bool", default=True)
    parser.addoption("--pivan-python-tier", choices=TIERS, default="exhaustive",
                     help="routine excludes explicit qualification; bare pytest is exhaustive")


def pytest_configure(config):
    config.addinivalue_line("markers", "qualification: expensive retained exhaustive Python qualification")
    config.option.strict_markers = True


def pytest_collection_modifyitems(config, items):
    if config.getoption("--pivan-python-tier") != "routine":
        return
    selected, qualification = [], []
    for item in items:
        nightly = item.get_closest_marker("qualification") is not None or bool(
            getattr(item.obj, QUALIFICATION_ATTRIBUTE, False))
        (qualification if nightly else selected).append(item)
    items[:] = selected
    config.hook.pytest_deselected(items=qualification)


def pytest_report_header(config):
    return "Pivan Python tier: " + config.getoption("--pivan-python-tier")


def pytest_collection_finish(session):
    session.config._pivan_selected_count = len(session.items)


@pytest.hookimpl(optionalhook=True)
def pytest_xdist_node_collection_finished(node, ids):
    node.config._pivan_selected_count = len(ids)


def pytest_terminal_summary(terminalreporter, config):
    stats = terminalreporter.stats
    deselected = "worker-local" if getattr(config.option, "numprocesses", 0) else len(stats.get("deselected", []))
    terminalreporter.write_line(
        "Pivan Python selection: tier=" + config.getoption("--pivan-python-tier")
        + f" selected={getattr(config, '_pivan_selected_count', 'unknown')} deselected={deselected} "
        + " ".join(f"{key}={len(stats.get(key, []))}" for key in
                   ("passed", "failed", "error", "skipped")))
    children = [json.loads(value) for key in ("passed", "failed") for report in stats.get(key, [])
                for name, value in report.user_properties if name == "python_child_summary"]
    if children:
        terminalreporter.write_line("Pivan Python children: " + " ".join(
            f"{key}={sum(child[key] for child in children)}" for key in
            ("total", "selected", "ran", "skipped", "failure_events", "error_events")))
