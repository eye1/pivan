#!/usr/bin/env python3
from contextlib import contextmanager
from pathlib import Path
import sys


@contextmanager
def once_selected_git(tools):
    original = tools.write_adapters

    def fixture_adapters(directory, module, python, root=tools.MANAGED_ROOT):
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
    cli.COMMANDS.setdefault("kanban-terminal-state", "agent/rh-kanban-terminal-state.py")
    with once_selected_git(managed_tools):
        return cli.main(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
