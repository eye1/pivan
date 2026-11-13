#!/usr/bin/env python3
"""Actual source/copied CLI with fixture Git selected once per invocation.

Persistence/ownership/protocol scenarios need real Git, not repeated Python
managed-tool selection on every Git command. Tool-selection/interpreter/adapter
boundary suites invoke the normal CLI and do not use this test transport.
The gh adapter and all CLI/runtime/child Git operations remain unchanged.
"""
from contextlib import contextmanager
from pathlib import Path
import sys


@contextmanager
def once_selected_git(tools):
    original = tools.write_adapters

    def fixture_adapters(directory, module, python, root=tools.MANAGED_ROOT):
        # Select before publishing adapters; original trust/minimum/failure checks
        # stay real, and this private context cannot select its own wrapper.
        selected = tools.select("git", root=root)["path"]
        original(directory, module, python, root=root)
        adapter = directory / "git"
        adapter.unlink()
        adapter.symlink_to(selected)

    tools.write_adapters = fixture_adapters
    try:
        yield
    finally:
        tools.write_adapters = original


def main():
    package = Path(sys.argv[1]).resolve(strict=True)
    sys.path.insert(0, str(package))
    import cli
    import managed_tools
    # Retired public commands whose internal scripts these fixtures still exercise.
    cli.COMMANDS.setdefault("kanban-terminal-state", "agent/rh-kanban-terminal-state.py")
    with once_selected_git(managed_tools):
        return cli.main(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
